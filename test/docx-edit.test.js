import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { chromium } from 'playwright';
import { readDocx, saveDocx } from '../src/docx-edit.js';
import { activityDesk, openActivity } from './activity-desk.js';
import { testFolder } from './test-desk.js';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function makeSampleDocx(file) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="png" ContentType="image/png"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '</Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '</Relationships>');
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/pic.png"/>'
    + '</Relationships>');
  zip.file('word/media/pic.png', PNG_1X1);
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    + ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>'
    + '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
    + '<w:r><w:rPr><w:rFonts w:ascii="Khmer OS Muol Light"/><w:b/><w:sz w:val="36"/></w:rPr><w:t>សាកលវិទ្យាល័យ</w:t></w:r>'
    + '<w:r><w:rPr><w:rFonts w:ascii="Khmer OS Siemreap"/><w:sz w:val="24"/></w:rPr><w:br/><w:t>BBU Battambang</w:t></w:r></w:p>'
    + '<w:p><w:r><w:rPr><w:rFonts w:ascii="Consolas"/></w:rPr><w:t>crypto isakmp key cisco123 address 200.2.2.2</w:t></w:r></w:p>'
    + '<w:p><w:r><w:drawing><a:blip r:embed="rIdImg1"/></w:drawing></w:r></w:p>'
    + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Router A</w:t></w:r></w:p></w:tc>'
    + '<w:tc><w:p><w:r><w:t>192.168.10.1</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
    + '<w:sectPr/></w:body></w:document>');
  writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }));
}

test('readDocx and saveDocx edit paragraphs, table cells and inserts while preserving Khmer fonts and media', async () => {
  const { dir, remove } = testFolder('docx-edit-unit');
  try {
    const file = path.join(dir, 'lesson.docx');
    await makeSampleDocx(file);
    const loaded = await readDocx(file);
    assert.equal(loaded.blocks.length, 4);
    assert.equal(loaded.blocks[0].text, 'សាកលវិទ្យាល័យ\nBBU Battambang');
    assert.equal(loaded.blocks[0].style, 'h1');
    assert.equal(loaded.blocks[0].align, 'center');
    assert.equal(loaded.blocks[1].mono, true);
    assert.equal(loaded.blocks[2].images.length, 1);
    assert.ok(loaded.blocks[2].images[0].src.startsWith('data:image/png;base64,'));
    assert.equal(loaded.blocks[3].kind, 'tbl');
    assert.equal(loaded.blocks[3].rows[0].cells[1].paragraphs[0].text, '192.168.10.1');

    const saved = await saveDocx(file, {
      mtime: loaded.mtime,
      edits: {
        '0': 'សាកលវិទ្យាល័យ បៀលប្រាយ\nBBU Campus',
        '1': 'crypto isakmp key strong999 address 200.2.2.9',
        '4': '10.0.0.1',
      },
      inserts: [{ after: 1, text: 'no shutdown' }],
    });
    assert.equal(saved.saved, true);

    const html = (await mammoth.convertToHtml({ path: file })).value;
    assert.match(html, /សាកលវិទ្យាល័យ បៀលប្រាយ/);
    assert.match(html, /strong999/);
    assert.match(html, /no shutdown/);
    assert.match(html, /10\.0\.0\.1/);

    const zip = await JSZip.loadAsync(await import('node:fs').then(fs => fs.readFileSync(file)));
    assert.ok(zip.file('word/media/pic.png'), 'preserves embedded media file');
    const xml = await zip.file('word/document.xml').async('string');
    assert.match(xml, /Khmer OS Muol Light/, 'preserves original Khmer font');
    assert.match(xml, /Khmer OS Siemreap/, 'preserves second line font');
    assert.match(xml, /rIdImg1/, 'preserves drawing image reference');

    await assert.rejects(
      () => saveDocx(file, { mtime: loaded.mtime, edits: { '1': 'stale' } }),
      error => error.status === 409,
    );
  } finally { remove(); }
});

test('FileWindow edits and saves a .docx file in place and shows changes in Preview', async () => {
  const { dir, remove } = testFolder('docx-edit-e2e');
  const project = path.join(dir, 'Network');
  const app = await activityDesk();
  const browser = await chromium.launch();
  try {
    mkdirSync(project, { recursive: true });
    const file = path.join(project, 'VPN.docx');
    await makeSampleDocx(file);
    app.store.saveConfig({ ...app.store.config(), repositories: [{ id: 'r1', name: 'Network', path: project }] });

    const { page, errors } = await openActivity(browser, app, { tab: 'files' });
    await page.locator('.wk-every').click();
    await page.locator('.fl-row', { hasText: 'VPN.docx' }).waitFor({ timeout: 15_000 });
    await page.locator('.fl-row', { hasText: 'VPN.docx' }).click();
    await page.locator('.fw-doc-sheet').waitFor({ timeout: 15_000 });

    const codeField = page.locator('[data-doc-p="1"] textarea');
    await codeField.fill('crypto isakmp key updated777 address 200.2.2.8');
    await page.locator('.fw-bar button', { hasText: 'Save' }).click();
    await page.locator('.fw-bar button', { hasText: 'Saved' }).waitFor({ timeout: 10_000 });

    await page.locator('.fw-views button', { hasText: 'Preview' }).click();
    const frame = page.frameLocator('.fw-frame');
    await frame.getByText('updated777').waitFor({ timeout: 10_000 });

    const zip = await JSZip.loadAsync(readFileSync(file));
    assert.ok(zip.file('word/media/pic.png'), 'UI save preserves embedded media');
    const xml = await zip.file('word/document.xml').async('string');
    assert.match(xml, /Khmer OS Muol Light/, 'UI save preserves Khmer fonts');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await app.close();
    remove();
  }
});
