import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const MAX_DOCX_BYTES = 25 * 1024 * 1024;
const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
};

function decodeXml(text) {
  return String(text || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&amp;/g, '&');
}

function encodeXml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function findClosingTag(xml, tagName, openRe, from, endAt) {
  const closeStr = `</${tagName}>`;
  let depth = 1, cursor = from;
  while (depth > 0 && cursor < endAt) {
    openRe.lastIndex = cursor;
    const nextOpen = openRe.exec(xml);
    const nextClose = xml.indexOf(closeStr, cursor);
    if (nextClose < 0 || nextClose >= endAt) return endAt;
    if (nextOpen && nextOpen.index < nextClose && nextOpen.index < endAt) {
      const ngt = xml.indexOf('>', nextOpen.index);
      if (ngt >= 0 && xml[ngt - 1] !== '/') depth += 1;
      cursor = ngt >= 0 ? ngt + 1 : nextOpen.index + tagName.length + 1;
    } else {
      depth -= 1;
      cursor = nextClose + closeStr.length;
    }
  }
  return cursor;
}

// Finds balanced <tag ...>...</tag> blocks inside xml starting after offset, handling nested tags of the same name.
function scanTags(xml, tagName, startAt = 0, endAt = xml.length) {
  const openRe = new RegExp(`<${tagName}(?=[\\s/>])`, 'g');
  const results = [];
  let pos = startAt;
  while (pos < endAt) {
    openRe.lastIndex = pos;
    const hit = openRe.exec(xml);
    if (!hit || hit.index >= endAt) break;
    const start = hit.index;
    const gt = xml.indexOf('>', start);
    if (gt < 0 || gt >= endAt) break;
    const end = xml[gt - 1] === '/'
      ? gt + 1
      : findClosingTag(xml, tagName, openRe, gt + 1, endAt);
    results.push({ start, end, xml: xml.slice(start, end) });
    pos = end;
  }
  return results;
}

function paragraphText(pXml) {
  const runs = scanTags(pXml, 'w:r');
  let out = '';
  for (const run of runs) {
    for (const part of run.xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br(?:\s[^>]*)?\/>|<w:tab(?:\s[^>]*)?\/>|<w:cr(?:\s[^>]*)?\/>/g)) {
      if (part[1] !== undefined) out += decodeXml(part[1]);
      else if (part[0].startsWith('<w:tab')) out += '\t';
      else out += '\n';
    }
  }
  return out;
}

function headingLevel(pXml, szHalfPt) {
  const style = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(pXml)?.[1] || '';
  const match = /^(?:Heading|Title)(\d)?$/i.exec(style);
  if (match) return /^Title$/i.test(style) ? 'h1' : `h${Math.min(4, Number(match[1] || 1))}`;
  if (szHalfPt >= 34) return 'h1';
  if (szHalfPt >= 28) return 'h2';
  return 'p';
}

function paragraphMeta(pXml, relImages) {
  const pPr = scanTags(pXml, 'w:pPr')[0]?.xml || '';
  const align = /<w:jc\b[^>]*w:val="(center|right|both)"/i.exec(pPr)?.[1] || 'left';
  const list = /<w:numPr\b/.test(pPr);
  const runs = scanTags(pXml, 'w:r');
  const firstTextRun = runs.find(run => /<w:t\b/.test(run.xml));
  const rPr = firstTextRun ? (scanTags(firstTextRun.xml, 'w:rPr')[0]?.xml || '') : '';
  const bold = /<w:b(?:\s*\/>|\s+w:val="(?:1|true)")/i.test(rPr);
  const italic = /<w:i(?:\s*\/>|\s+w:val="(?:1|true)")/i.test(rPr);
  const sz = Number(/<w:sz\b[^>]*w:val="(\d+)"/i.exec(rPr)?.[1] || 0);
  const font = /<w:rFonts\b[^>]*w:ascii="([^"]+)"/i.exec(rPr)?.[1] || '';
  const mono = /mono|consolas|courier|fira|jetbrains|code/i.test(font);
  const images = [];
  for (const hit of pXml.matchAll(/r:embed="([^"]+)"/g)) {
    const src = relImages.get(hit[1]);
    if (src) images.push({ id: `${hit[1]}-${images.length}`, src });
  }
  return { style: headingLevel(pXml, sz), align, list, bold, italic, mono, images };
}

async function loadRelImages(zip) {
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const map = new Map();
  if (!relsFile) return map;
  const xml = await relsFile.async('string');
  for (const hit of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(hit[0])?.[1] || '';
    const target = /\bTarget="([^"]+)"/.exec(hit[0])?.[1] || '';
    if (!id || !target || /^https?:/i.test(target)) continue;
    const clean = target.replace(/^\/+/, '').replace(/^word\//i, '');
    const entry = zip.file(`word/${clean}`) || zip.file(clean);
    if (!entry) continue;
    const mime = IMAGE_MIME[path.extname(clean).toLowerCase()];
    if (!mime) continue;
    const bytes = await entry.async('nodebuffer');
    if (bytes.length > 4 * 1024 * 1024) continue;
    map.set(id, `data:${mime};base64,${bytes.toString('base64')}`);
  }
  return map;
}

function bodyBounds(xml) {
  const open = xml.indexOf('<w:body');
  if (open < 0) return null;
  const start = xml.indexOf('>', open) + 1;
  const end = xml.lastIndexOf('</w:body>');
  if (start <= 0 || end < start) return null;
  return { start, end };
}

function extractTable(xml, found, tblIndex, registerP) {
  const rows = scanTags(xml, 'w:tr', found.start, found.end).map((row, rIndex) => ({
    id: `row-${tblIndex}-${rIndex}`,
    cells: scanTags(xml, 'w:tc', row.start, row.end).map((cell, cIndex) => ({
      id: `cell-${tblIndex}-${rIndex}-${cIndex}`,
      paragraphs: scanTags(xml, 'w:p', cell.start, cell.end).map(p => registerP(p, true)),
    })),
  }));
  return { kind: 'tbl', id: `tbl-${tblIndex}`, rows };
}

// Walks direct children of <w:body> (paragraphs and tables), giving every editable <w:p> a stable sequential id.
function extractBodyBlocks(xml, relImages) {
  const bounds = bodyBounds(xml);
  if (!bounds) return { blocks: [], paragraphs: [] };
  const paragraphs = [];
  const registerP = (span, inCell) => {
    const id = paragraphs.length;
    paragraphs.push({ ...span, id, inCell });
    return { kind: 'p', id, text: paragraphText(span.xml), ...paragraphMeta(span.xml, relImages) };
  };
  const blocks = [];
  let cursor = bounds.start, tblIndex = 0;
  while (cursor < bounds.end) {
    const next = /<w:(p|tbl)(?=[\s/>])/g;
    next.lastIndex = cursor;
    const hit = next.exec(xml);
    if (!hit || hit.index >= bounds.end) break;
    const found = scanTags(xml, `w:${hit[1]}`, hit.index, bounds.end)[0];
    if (!found) break;
    if (hit[1] === 'p') blocks.push(registerP(found, false));
    else blocks.push(extractTable(xml, found, tblIndex++, registerP));
    cursor = found.end;
  }
  return { blocks, paragraphs };
}

function buildTextRun(rPr, lineText, leadBreak = false) {
  const parts = [];
  if (leadBreak) parts.push('<w:br/>');
  const tabParts = lineText.split('\t');
  tabParts.forEach((segment, idx) => {
    if (idx > 0) parts.push('<w:tab/>');
    if (segment.length > 0 || tabParts.length === 1) {
      const needsSpace = /^\s|\s$|\s{2,}/.test(segment);
      parts.push(`<w:t${needsSpace ? ' xml:space="preserve"' : ''}>${encodeXml(segment)}</w:t>`);
    }
  });
  return `<w:r>${rPr}${parts.join('')}</w:r>`;
}

// Rebuilds a <w:p> keeping its <w:pPr>, non-text runs (drawings/images/bookmarks), and per-line <w:rPr> styles.
function rewriteParagraph(pXml, newText) {
  const openEnd = pXml.indexOf('>');
  if (openEnd < 0) return pXml;
  const openTag = pXml.slice(0, openEnd + 1);
  if (openTag.endsWith('/>')) return newText ? `<w:p>${buildTextRun('', newText)}</w:p>` : pXml;
  const inner = pXml.slice(openEnd + 1, pXml.lastIndexOf('</w:p>'));
  const pPr = scanTags(inner, 'w:pPr')[0]?.xml || '';
  const runs = scanTags(inner, 'w:r');
  const lineRprs = [];
  const keepRuns = [];
  let currentRpr = '';
  for (const run of runs) {
    const rPr = scanTags(run.xml, 'w:rPr')[0]?.xml || '';
    const hasVisual = /<w:(?:drawing|pict|object|fldChar|instrText)\b/.test(run.xml);
    const hasText = /<w:(?:t|br|tab|cr)\b/.test(run.xml);
    if (hasVisual && !hasText) { keepRuns.push(run.xml); continue; }
    if (!currentRpr && rPr) currentRpr = rPr;
    if (/<w:br\b/.test(run.xml)) {
      lineRprs.push(currentRpr || rPr);
      currentRpr = rPr || currentRpr;
    }
  }
  lineRprs.push(currentRpr);
  const lines = String(newText).replace(/\r\n?/g, '\n').split('\n');
  const rebuilt = lines.map((line, idx) => {
    const rPr = lineRprs[Math.min(idx, lineRprs.length - 1)] || '';
    return buildTextRun(rPr, line, idx > 0);
  }).join('');
  return `${openTag}${pPr}${keepRuns.join('')}${rebuilt}</w:p>`;
}

function makeInsertedParagraph(afterXml, text) {
  const pPr = scanTags(afterXml, 'w:pPr')[0]?.xml || '';
  const firstRun = scanTags(afterXml, 'w:r').find(run => /<w:t\b/.test(run.xml));
  const rPr = firstRun ? (scanTags(firstRun.xml, 'w:rPr')[0]?.xml || '') : '';
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const runs = lines.map((line, idx) => buildTextRun(rPr, line, idx > 0)).join('');
  return `<w:p>${pPr}${runs}</w:p>`;
}

export async function readDocx(file) {
  if (!existsSync(file)) throw new Error(`${file} does not exist.`);
  const stat = statSync(file);
  if (stat.size > MAX_DOCX_BYTES) throw new Error('This Word document is too big to edit here.');
  const zip = await JSZip.loadAsync(readFileSync(file));
  const entry = zip.file('word/document.xml');
  if (!entry) throw new Error('This file is not a valid Word document.');
  const xml = await entry.async('string');
  const relImages = await loadRelImages(zip);
  const { blocks } = extractBodyBlocks(xml, relImages);
  return { mtime: stat.mtimeMs, size: stat.size, blocks };
}

function groupInserts(inserts, count) {
  const map = new Map();
  for (const item of Array.isArray(inserts) ? inserts : []) {
    const after = Number(item?.after);
    if (!Number.isInteger(after) || after < 0 || after >= count) continue;
    const list = map.get(after) || [];
    list.push(String(item?.text ?? ''));
    map.set(after, list);
  }
  return map;
}

function applyParagraphOps(xml, paragraphs, edits, deletes, inserts) {
  const deleteSet = new Set((Array.isArray(deletes) ? deletes : []).map(Number));
  const insertByAfter = groupInserts(inserts, paragraphs.length);
  let updated = xml;
  for (let i = paragraphs.length - 1; i >= 0; i--) {
    const p = paragraphs[i];
    const key = String(p.id);
    const hasEdit = Object.prototype.hasOwnProperty.call(edits, key);
    const isDeleted = deleteSet.has(p.id);
    const added = insertByAfter.get(p.id) || [];
    if (!hasEdit && !isDeleted && !added.length) continue;
    let replacement = p.xml;
    // Never delete the only paragraph inside a table cell (Word requires >= 1 <w:p> per <w:tc>).
    if (isDeleted) replacement = p.inCell ? rewriteParagraph(p.xml, '') : '';
    else if (hasEdit) replacement = rewriteParagraph(p.xml, String(edits[key] ?? ''));
    const extra = added.map(text => makeInsertedParagraph(p.xml, text)).join('');
    updated = updated.slice(0, p.start) + replacement + extra + updated.slice(p.end);
  }
  return updated;
}

export async function saveDocx(file, { mtime, force = false, edits = {}, inserts = [], deletes = [] } = {}) {
  if (!existsSync(file)) throw new Error(`${file} does not exist.`);
  const stat = statSync(file);
  if (stat.size > MAX_DOCX_BYTES) throw new Error('This Word document is too big to save from here.');
  if (!force && mtime && Math.abs(stat.mtimeMs - Number(mtime)) > 1) {
    const error = new Error('Someone else changed this file after you opened it. Reload it, or save anyway.');
    error.status = 409;
    throw error;
  }
  const zip = await JSZip.loadAsync(readFileSync(file));
  const entry = zip.file('word/document.xml');
  if (!entry) throw new Error('This file is not a valid Word document.');
  const xml = await entry.async('string');
  const { paragraphs } = extractBodyBlocks(xml, new Map());
  zip.file('word/document.xml', applyParagraphOps(xml, paragraphs, edits, deletes, inserts));
  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  writeFileSync(file, out);
  const after = statSync(file);
  return { saved: true, mtime: after.mtimeMs, size: after.size };
}
