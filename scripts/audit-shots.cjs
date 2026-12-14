#!/usr/bin/env node
/*
 * audit-shots.cjs - before/after screenshots for the 2026-12 audit.
 * Serves the repo, swaps dist/vitra.min.{css,js} for scratch/audit-before on
 * the "before" side, captures deterministic frames and reports pixel diffs.
 *
 *   node scripts/audit-shots.cjs --compare
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'assets', 'audit-2026-12');
const OLD = path.join(ROOT, 'scratch', 'audit-before');
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.map': 'application/json' };

function startServer() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    let file = path.join(ROOT, p);
    if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () =>
    resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

const CASES = [
  { name: 'scenery-dark', scenario: 'scenery', theme: 'dark', neutral: true },
  { name: 'scenery-light', scenario: 'scenery', theme: 'light', neutral: true },
  { name: 'scenery-nav-dark', scenario: 'scenery-nav', theme: 'dark' },
  { name: 'glass-grid-dark', scenario: 'glass-grid', theme: 'dark' },
  { name: 'glass-grid-light', scenario: 'glass-grid', theme: 'light' },
  { name: 'host-mobile', scenario: 'scenery-host', theme: 'dark', viewport: { width: 360, height: 300 }, hostLong: true },
];

async function capture(browser, base, side, c, extra) {
  const ctx = await browser.newContext({ viewport: c.viewport || { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  if (side === 'before') {
    for (const f of ['vitra.min.css', 'vitra.min.js']) {
      await ctx.route('**/dist/' + f, (r) => r.fulfill({ path: path.join(OLD, f) }));
    }
  }
  const page = await ctx.newPage();
  const em = await ctx.newCDPSession(page);
  await em.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-transparency', value: 'no-preference' },
      { name: 'prefers-reduced-motion', value: 'no-preference' },
      { name: 'prefers-contrast', value: 'no-preference' },
    ],
  });
  await page.goto(`${base}/tests/benchmark?scenario=${c.scenario}&theme=${c.theme || 'dark'}${extra || ''}`);
  await page.waitForFunction(() => typeof window.Vitra !== 'undefined' && document.readyState === 'complete');
  if (c.hostLong) {
    await page.evaluate(() => {
      const p = document.createElement('p');
      p.textContent = 'Long copy in a short viewport must stay readable and must not be clipped by the landscape. '.repeat(5);
      document.getElementById('hero').appendChild(p);
    });
  }
  if (c.neutral) {
    await page.evaluate(() => {
      if (window.Vitra) window.Vitra.scenery.init({ drift: 'off' });
      const root = document.getElementById('scene');
      for (const el of root.querySelectorAll('[class^="vitra-scenery-"]')) {
        el.style.animation = 'none';
        el.style.transform = 'none';
        el.style.translate = 'none';
      }
      root.style.animation = 'none';
      for (const a of document.getAnimations()) { a.pause(); a.currentTime = 0; }
    });
  } else {
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        if (a.timeline === document.timeline && a.effect.getComputedTiming().iterations === Infinity) {
          a.pause(); a.currentTime = 0;
        }
      }
    });
  }
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const file = path.join(OUT, side, `${c.name}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, caret: 'hide' });
  await ctx.close();
}

async function diff(a, b) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const [x0, y0] = [a, b].map((f) => fs.readFileSync(f).toString('base64'));
  const out = await page.evaluate(async ([x, y]) => {
    const load = async (s) => {
      const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d');
      g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, bmp.width, bmp.height);
    };
    const [p, q] = [await load(x), await load(y)];
    if (p.width !== q.width || p.height !== q.height) return { sizeMismatch: true };
    let diffPx = 0, over8 = 0, max = 0;
    for (let i = 0; i < p.data.length; i += 4) {
      let d = 0;
      for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(p.data[i + k] - q.data[i + k]));
      if (d) diffPx++;
      if (d > 8) over8++;
      if (d > max) max = d;
    }
    return { identical: diffPx === 0, totalPx: p.width * p.height, diffPx, over8, maxChannelDiff: max };
  }, [x0, y0]);
  await browser.close();
  return out;
}

(async () => {
  const { server, base } = await startServer();
  const browser = await chromium.launch();
  try {
    for (const side of ['before', 'after']) {
      for (const c of CASES) await capture(browser, base, side, c);
    }
  } finally {
    await browser.close();
    server.close();
  }
  const report = {};
  for (const c of CASES) {
    report[c.name] = await diff(
      path.join(OUT, 'before', `${c.name}.png`),
      path.join(OUT, 'after', `${c.name}.png`)
    );
    console.log(c.name.padEnd(20), JSON.stringify(report[c.name]));
  }
  fs.writeFileSync(path.join(OUT, 'compare.json'), JSON.stringify(report, null, 2));
  console.log('->', path.relative(ROOT, OUT));
})().catch((e) => { console.error(e); process.exit(1); });
