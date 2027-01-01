import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_ASSET_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const MAX_IMPORT_DEPTH = 3;

const ASSET_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
};

const EXTERNAL_REF = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i;

function inside(target, root) {
  const rel = path.relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function safeDecode(text) {
  try { return decodeURIComponent(text); } catch { return text; }
}

function readAttr(tag, name) {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
  const match = pattern.exec(tag);
  if (!match) return '';
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? '');
}

function safeReal(target) {
  try { return realpathSync.native(target); } catch { return ''; }
}

function makeResolver(baseReal, check) {
  const cache = new Map();
  let left = MAX_TOTAL_BYTES;
  const resolveFile = (rawRef, fromDir) => {
    const cleaned = decodeEntities(rawRef).trim();
    if (!cleaned || EXTERNAL_REF.test(cleaned)) return '';
    const withoutSuffix = cleaned.split(/[?#]/)[0].trim();
    if (!withoutSuffix) return '';
    const candidate = path.resolve(fromDir, safeDecode(withoutSuffix));
    if (!existsSync(candidate)) return '';
    const real = safeReal(candidate);
    if (!real || !inside(real, baseReal)) return '';
    try { check(real); } catch { return ''; }
    try {
      const stat = statSync(real);
      if (!stat.isFile() || stat.size > MAX_ASSET_BYTES) return '';
      return real;
    } catch { return ''; }
  };
  const readBytes = real => {
    const stat = statSync(real);
    if (stat.size > left) return null;
    left -= stat.size;
    return readFileSync(real);
  };
  const asDataUri = (rawRef, fromDir) => {
    const real = resolveFile(rawRef, fromDir);
    if (!real) return '';
    const mime = ASSET_MIME[path.extname(real).toLowerCase()];
    if (!mime) return '';
    if (cache.has(real)) return cache.get(real);
    const bytes = readBytes(real);
    if (!bytes) return '';
    const uri = `data:${mime};base64,${bytes.toString('base64')}`;
    cache.set(real, uri);
    return uri;
  };
  const readCss = (rawRef, fromDir) => {
    const real = resolveFile(rawRef, fromDir);
    if (!real) return null;
    const ext = path.extname(real).toLowerCase();
    if (ext && ext !== '.css' && ext !== '.style' && ext !== '.download') return null;
    const bytes = readBytes(real);
    if (!bytes || bytes.includes(0)) return null;
    return { real, text: bytes.toString('utf8') };
  };
  return { asDataUri, readCss };
}

function inlineCss(cssText, fromDir, resolver, depth = 0) {
  let out = cssText;
  if (depth < MAX_IMPORT_DEPTH) {
    out = out.replace(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^)\s;]+))\s*\)?([^;]*);/gi, (full, a, b, c, media) => {
      const ref = a ?? b ?? c ?? '';
      const loaded = resolver.readCss(ref, fromDir);
      if (!loaded) return full;
      const body = inlineCss(loaded.text, path.dirname(loaded.real), resolver, depth + 1);
      const query = String(media || '').trim();
      return query ? `@media ${query} {\n${body}\n}` : body;
    });
  }
  return out.replace(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)/gi, (full, a, b, c) => {
    const ref = a ?? b ?? c ?? '';
    const uri = resolver.asDataUri(ref, fromDir);
    return uri ? `url("${uri}")` : full;
  });
}

function rewriteSrcset(value, baseDir, resolver) {
  let changed = false;
  const parts = decodeEntities(value).split(',').map(entry => {
    const trimmed = entry.trim();
    if (!trimmed) return entry;
    const split = trimmed.match(/^(\S+)([\s\S]*)$/);
    if (!split) return entry;
    const uri = resolver.asDataUri(split[1], baseDir);
    if (!uri) return entry;
    changed = true;
    return `${uri}${split[2]}`;
  });
  return changed ? parts.join(', ') : '';
}

function rewriteMediaAttrs(tag, baseDir, resolver) {
  let next = tag.replace(/\b(src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (full, attr, dq, sq) => {
    const uri = resolver.asDataUri(dq ?? sq ?? '', baseDir);
    return uri ? `${attr}="${uri}"` : full;
  });
  next = next.replace(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (full, dq, sq) => {
    const replaced = rewriteSrcset(dq ?? sq ?? '', baseDir, resolver);
    return replaced ? `srcset="${replaced}"` : full;
  });
  return next;
}

/**
 * Inlines local relative stylesheets, images and fonts from the HTML file's own folder
 * so sandboxed previews (`sandbox="allow-scripts"`, opaque origin) render saved web pages
 * with their styling intact while keeping Rex Desk's strict CSP untouched.
 */
export function bundleHtmlPreview(file, check = target => target) {
  let stat;
  try { stat = statSync(file); } catch { return null; }
  if (!stat.isFile() || stat.size > MAX_HTML_BYTES) return null;
  const baseDir = path.dirname(file), baseReal = safeReal(baseDir);
  if (!baseReal) return null;
  const resolver = makeResolver(baseReal, check);
  const original = readFileSync(file, 'utf8');
  let html = original;

  // 1. Inline local <link rel="stylesheet" href="..."> tags as <style> blocks.
  html = html.replace(/<link\b[^>]*>/gi, tag => {
    const rel = readAttr(tag, 'rel').toLowerCase();
    if (!rel.split(/\s+/).includes('stylesheet')) return tag;
    const href = readAttr(tag, 'href');
    const loaded = resolver.readCss(href, baseDir);
    if (!loaded) return tag;
    const css = inlineCss(loaded.text, path.dirname(loaded.real), resolver).replace(/<\/style/gi, '<\\/style');
    const media = readAttr(tag, 'media').replace(/"/g, '&quot;');
    const open = media ? `<style media="${media}">` : '<style>';
    return `${open}\n${css}\n</style>`;
  });

  // 2. Inline relative url(...) images/fonts inside existing <style> blocks.
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, open, body, close) => {
    const updated = inlineCss(body, baseDir, resolver).replace(/<\/style/gi, '<\\/style');
    return `${open}${updated}${close}`;
  });

  // 3. Inline relative src/poster/srcset on media elements.
  html = html.replace(/<(?:img|source|video)\b[^>]*>/gi, tag => rewriteMediaAttrs(tag, baseDir, resolver));

  // 4. Inline relative url(...) inside inline style="..." attributes.
  html = html.replace(/\bstyle\s*=\s*(?:"([^"]*url\([^"]*)"|'([^']*url\([^']*)')/gi, (full, dq, sq) => {
    const quote = dq !== undefined ? '"' : '\'';
    const raw = decodeEntities(dq ?? sq ?? '');
    const updated = inlineCss(raw, baseDir, resolver);
    if (updated === raw) return full;
    return `style=${quote}${updated.replaceAll(quote, quote === '"' ? '&quot;' : '&#39;')}${quote}`;
  });

  return html === original ? null : html;
}
