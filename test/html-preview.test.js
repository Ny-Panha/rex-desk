import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { bundleHtmlPreview } from '../src/html-preview.js';
import { createApp } from '../src/server.js';
import { quietRunner, testFolder } from './test-desk.js';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('bundleHtmlPreview inlines relative stylesheets, CSS urls, images, srcset and inline styles safely', () => {
  const { dir, remove } = testFolder('html-preview-unit');
  try {
    const outerSecret = path.join(dir, 'outside.css');
    writeFileSync(outerSecret, 'body { color: red; }');
    const pageDir = path.join(dir, 'lesson');
    const assetsDir = path.join(pageDir, 'My Page_files');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(path.join(assetsDir, 'base.css'), 'h1 { letter-spacing: 2px; }');
    writeFileSync(path.join(assetsDir, 'style.css'), '@import "./base.css";\nbody { background: rgb(18, 34, 51) url("./bg.png?v=2"); }\n/* </style><script>bad()</script> */');
    writeFileSync(path.join(assetsDir, 'bg.png'), PNG_1X1);
    writeFileSync(path.join(assetsDir, 'hero.png'), PNG_1X1);
    writeFileSync(path.join(assetsDir, 'custom.woff2'), Buffer.from('wOF2'));
    const htmlFile = path.join(pageDir, 'My Page.html');
    const rawHtml = `<!doctype html><html><head>
      <link rel="stylesheet" href="./My%20Page_files/style.css?ver=1.0">
      <link rel="stylesheet" href="../outside.css">
      <link rel="stylesheet" href="https://example.com/cdn.css">
      <style>@font-face{font-family:Demo;src:url("./My Page_files/custom.woff2")}</style>
    </head><body>
      <h1>VTP</h1>
      <img src="./My%20Page_files/hero.png" srcset="./My%20Page_files/hero.png 1x, ./My%20Page_files/bg.png 2x">
      <div style="background-image:url('./My Page_files/bg.png')"></div>
    </body></html>`;
    writeFileSync(htmlFile, rawHtml);

    const out = bundleHtmlPreview(htmlFile);
    assert.ok(out, 'returns bundled HTML when local assets exist');
    assert.match(out, /<style>\s*h1 \{ letter-spacing: 2px; \}/, 'inlines local CSS and @import');
    assert.match(out, /background: rgb\(18, 34, 51\) url\("data:image\/png;base64,/, 'inlines CSS url() images');
    assert.match(out, /<\\\/style>/, 'escapes closing style tag inside CSS');
    assert.match(out, /src:url\("data:font\/woff2;base64,/, 'inlines font urls inside <style>');
    assert.match(out, /<img src="data:image\/png;base64,/, 'inlines img src');
    assert.match(out, /srcset="data:image\/png;base64,[^"]+ 1x, data:image\/png;base64,[^"]+ 2x"/, 'inlines srcset entries');
    assert.match(out, /background-image:url\(&quot;data:image\/png;base64,/, 'inlines style attribute url()');
    assert.doesNotMatch(out, /color: red/, 'never traverses outside the HTML folder');
    assert.ok(out.includes('href="../outside.css"'), 'parent traversal link stays un-inlined');
    assert.ok(out.includes('href="https://example.com/cdn.css"'), 'remote link stays un-inlined');
  } finally { remove(); }
});

test('/api/files/raw renders saved webpage CSS and images inside the strict sandboxed iframe while keeping download raw', async () => {
  const { dir, remove } = testFolder('html-preview-e2e');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  const browser = await chromium.launch();
  try {
    const folder = path.join(dir, 'Network');
    const filesDir = path.join(folder, 'Configure VTP_files');
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(path.join(filesDir, 'site.css'), 'body { background-color: rgb(16, 48, 80); color: rgb(240, 244, 248); }');
    writeFileSync(path.join(filesDir, 'diagram.png'), PNG_1X1);
    const htmlFile = path.join(folder, 'Configure VTP.html');
    const rawHtml = '<!doctype html><html><head>'
      + '<link rel="stylesheet" href="./Configure%20VTP_files/site.css">'
      + '</head><body><h1>VTP</h1><img id="pic" src="./Configure%20VTP_files/diagram.png"></body></html>';
    writeFileSync(htmlFile, rawHtml);

    const rawUrl = `${app.address}/api/files/raw?path=${encodeURIComponent(htmlFile)}&v=${statSync(htmlFile).mtimeMs}`;
    const previewRes = await fetch(rawUrl);
    assert.equal(previewRes.status, 200);
    assert.match(previewRes.headers.get('content-security-policy') || '', /sandbox allow-scripts; default-src 'none'/);
    assert.equal(previewRes.headers.get('cache-control'), 'no-store');

    const downloadRes = await fetch(`${rawUrl}&download=1`);
    assert.equal(await downloadRes.text(), rawHtml, 'download=1 serves untouched original file');

    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.goto(`${app.address}/#/chat`, { waitUntil: 'commit' });
    await page.setContent(`<iframe id="pv" sandbox="allow-scripts" src="${rawUrl}" style="width:600px;height:400px"></iframe>`);
    const frame = page.frameLocator('#pv');
    await frame.locator('h1').waitFor({ timeout: 10_000 });
    const looked = await frame.locator('body').evaluate(body => {
      const pic = document.getElementById('pic');
      return { bg: getComputedStyle(body).backgroundColor, imgOk: Boolean(pic && pic.complete && pic.naturalWidth === 1) };
    });
    assert.deepEqual(looked, { bg: 'rgb(16, 48, 80)', imgOk: true });
  } finally {
    await browser.close();
    await app.close();
    remove();
  }
});
