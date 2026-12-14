#!/usr/bin/env node
/*
 * measure-audit.cjs - before/after benchmark for the performance audit.
 *
 * Serves tests/benchmark.html (real-world scenarios: scenery hero, navbar
 * glass over moving scene, 12 glass cards over a moving background) and
 * measures, per browser/mode/scenario:
 *   - rAF frame intervals in the page (avgFps, p50/p95/p99/max, >25ms)
 *   - Chromium CDP trace: compositor DrawFrame/s, Paint/s, UpdateLayoutTree/s
 *     and main-thread TaskDuration/ScriptDuration per second.
 *
 * Modes:
 *   chromium-nvidia  headed Chromium on the discrete GPU (default adapter)
 *   chromium-amd     headed Chromium forced onto the low-power/integrated GPU
 *   chromium-sw      headless Chromium (SwiftShader software rendering)
 *   firefox-nvidia   headed Firefox (WebRender)
 *
 * Usage:
 *   node scripts/measure-audit.cjs --label before --runs 2
 *   node scripts/measure-audit.cjs --ab scratch/audit-before --label ab
 *   node scripts/measure-audit.cjs --modes chromium-amd --scenarios scenery,scenery-nav
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium, firefox } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'scratch');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  if (i === -1) return def;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};

const label = opt('label', 'run');
const runs = Number(opt('runs', 2));
const seconds = Number(opt('seconds', 4));
const settle = Number(opt('settle', 2));
const scenarios = String(opt('scenarios', 'empty,scenery,scenery-static,scenery-nav,glass-grid,glass-grid-solid')).split(',');
const modes = String(opt('modes', 'chromium-nvidia,chromium-amd,chromium-sw,firefox-nvidia')).split(',');
const [vw, vh] = String(opt('viewport', '1600x900')).split('x').map(Number);

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

function startServer() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () =>
    resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

const median = (xs) => {
  const s = xs.filter((x) => typeof x === 'number' && !Number.isNaN(x)).sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : +((s[m - 1] + s[m]) / 2).toFixed(2);
};

async function measureChromium(page, ms) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const events = [];
  cdp.on('Tracing.dataCollected', (e) => events.push(...e.value));
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const pageResult = page.evaluate(() => new Promise((resolve) => {
    window.__bench.start();
    setTimeout(() => resolve(window.__bench.stop()), 4000);
  }));
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame',
    transferMode: 'ReportEvents',
  });
  const m0 = await metrics();
  const t0 = Date.now();
  const raf = await pageResult;
  const m1 = await metrics();
  const elapsed = (Date.now() - t0) / 1000;
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
  await cdp.send('Tracing.end');
  await done;
  await cdp.detach();
  const count = (name) => events.filter((e) => e.name === name && e.ph !== 'E').length;
  const per = (n) => +(n / elapsed).toFixed(1);
  return {
    ...raf,
    drawFramesPerSec: per(count('DrawFrame')),
    paintsPerSec: per(count('Paint')),
    styleRecalcsPerSec: per(count('UpdateLayoutTree')),
    layoutsPerSec: per(m1.LayoutCount - m0.LayoutCount),
    recalcStyleCountPerSec: per(m1.RecalcStyleCount - m0.RecalcStyleCount),
    mainThreadMsPerSec: +(((m1.TaskDuration - m0.TaskDuration) * 1000) / elapsed).toFixed(1),
    scriptMsPerSec: +(((m1.ScriptDuration - m0.ScriptDuration) * 1000) / elapsed).toFixed(1),
  };
}

async function measureFirefox(page, ms) {
  // Use the same in-page rAF sampler so numbers are directly comparable.
  const raf = await page.evaluate(() => new Promise((resolve) => {
    window.__bench.start();
    setTimeout(() => resolve(window.__bench.stop()), 4000);
  }));
  return raf;
}

async function launchMode(mode) {
  if (mode === 'chromium-nvidia') {
    return chromium.launch({
      headless: false,
      args: ['--force-device-scale-factor=1', '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
    });
  }
  if (mode === 'chromium-amd') {
    return chromium.launch({
      headless: false,
      args: ['--force-device-scale-factor=1', '--force_low_power_gpu', '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
    });
  }
  if (mode === 'chromium-sw') {
    return chromium.launch({
      headless: true,
      args: ['--force-device-scale-factor=1', '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
    });
  }
  if (mode === 'firefox-nvidia') {
    return firefox.launch({
      headless: false,
      firefoxUserPrefs: { 'layout.frame_rate': 0 },
    });
  }
  if (mode === 'firefox-sw') {
    return firefox.launch({ headless: true });
  }
  throw new Error('unknown mode ' + mode);
}

async function openPage(browser, base, scenario, abDir, mode) {
  const context = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
  if (abDir) {
    for (const f of ['vitra.min.css', 'vitra.min.js']) {
      await context.route('**/dist/' + f, (r) => r.fulfill({ path: path.resolve(ROOT, abDir, f) }));
    }
  }
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  if (mode.startsWith('chromium')) {
    // This Windows host has "Transparency effects" off, which Chromium
    // reports as prefers-reduced-transparency: reduce. Measure the default
    // (blur enabled) path by asking for no-preference explicitly.
    const em = await context.newCDPSession(page);
    await em.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-transparency', value: 'no-preference' },
        { name: 'prefers-reduced-motion', value: 'no-preference' },
        { name: 'prefers-contrast', value: 'no-preference' },
      ],
    });
  }
  await page.goto(`${base}/tests/benchmark.html?scenario=${encodeURIComponent(scenario)}`);
  await page.waitForFunction(() => typeof window.__bench !== 'undefined' && document.readyState === 'complete');
  await page.waitForTimeout(settle * 1000);
  return { context, page };
}

(async () => {
  const abDir = opt('ab', null);
  const sides = abDir ? ['before', 'after'] : [label];
  const { server, base } = await startServer();
  const result = { label, date: new Date().toISOString(), viewport: [vw, vh], seconds, runs, interleaved: !!abDir };
  for (const side of sides) result[side] = {};
  try {
    for (const mode of modes) {
      const browser = await launchMode(mode);
      const isFirefox = mode.startsWith('firefox');
      const gpu = await (async () => {
        const c = await browser.newContext();
        const p = await c.newPage();
        await p.goto('about:blank');
        const r = await p.evaluate(() => {
          const cv = document.createElement('canvas');
          const gl = cv.getContext('webgl');
          if (!gl) return 'no-webgl';
          const e = gl.getExtension('WEBGL_debug_renderer_info');
          return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        });
        await c.close();
        return r;
      })();
      if (abDir) {
        result.before[mode] = { gpu, scenarios: {} };
        result.after[mode] = { gpu, scenarios: {} };
      } else {
        result[label][mode] = { gpu, scenarios: {} };
      }
      console.log(`\n${mode} - ${gpu}`);
      for (const scenario of scenarios) {
        const samples = Object.fromEntries(sides.map((s) => [s, []]));
        for (let i = 0; i < runs; i++) {
          for (const s of sides) {
            const { context, page } = await openPage(browser, base, scenario, abDir, mode);
            const m = isFirefox ? await measureFirefox(page, seconds * 1000) : await measureChromium(page, seconds * 1000);
            await context.close();
            samples[s].push(m);
          }
        }
        for (const s of sides) {
          const keys = Object.keys(samples[s][0]);
          const row = Object.fromEntries(keys.map((k) => [k, median(samples[s].map((x) => x[k]))]));
          if (abDir) result[s][mode].scenarios[scenario] = row;
          else result[label][mode].scenarios[scenario] = row;
          console.log(`${s.padEnd(7)} ${scenario.padEnd(17)} fps=${row.avgFps ?? '-'} p95=${row.p95 ?? '-'}ms ` +
            `draw/s=${row.drawFramesPerSec ?? '-'} paint/s=${row.paintsPerSec ?? '-'} ` +
            `style/s=${row.styleRecalcsPerSec ?? '-'} main=${row.mainThreadMsPerSec ?? '-'}ms/s script=${row.scriptMsPerSec ?? '-'}ms/s`);
        }
      }
      await browser.close();
    }
  } finally {
    server.close();
  }
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `audit-${label}.json`);
  fs.writeFileSync(file, JSON.stringify(abDir ? result : { ...result, ...result[label] }, null, 2));
  console.log('\n->', path.relative(ROOT, file));
})().catch((e) => { console.error(e); process.exit(1); });

