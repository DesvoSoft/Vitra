#!/usr/bin/env node
/*
 * measure-gpu.cjs - GPU Engine utilization per benchmark scenario, via
 * Windows performance counters (`\GPU Engine(*)\Utilization Percentage`),
 * filtered to the browser process tree. Complements measure-audit.cjs:
 * frame rate saturates at the 239 Hz desktop even when GPU load differs.
 *
 *   node scripts/measure-gpu.cjs --ab scratch/audit-before
 *   node scripts/measure-gpu.cjs --modes chromium-amd --scenarios scenery,scenery-nav
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
// launchServer() exposes the browser process pid (Browser.process() was
// removed from Playwright's public Browser API); connect() gives the same
// Browser for contexts/pages.

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'scratch');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  if (i === -1) return def;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const abDir = opt('ab', null);
const label = opt('label', 'gpu');
const runs = Number(opt('runs', 1));
const seconds = Number(opt('seconds', 4));
const settle = Number(opt('settle', 2));
const scenarios = String(opt('scenarios', 'scenery,scenery-nav,glass-grid,glass-grid-solid')).split(',');
const modes = String(opt('modes', 'chromium-amd,chromium-nvidia')).split(',');
const [vw, vh] = String(opt('viewport', '1920x1000')).split('x').map(Number);

function startServer() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404); res.end(); return; }
      const ext = path.extname(file);
      const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      res.end(body);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

function sampleGpu() {
  // Playwright's Chromium process is chrome.exe; the counter's instance
  // name only carries the pid, so map every live chrome.exe pid. (Edge,
  // the user's browser here, is msedge.exe and is excluded.)
  const ps = `
$ErrorActionPreference='SilentlyContinue'
$pids = @(Get-Process chrome | Select-Object -ExpandProperty Id)
$re = 'pid_(' + ($pids -join '|') + ')_'
$samples = Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -SampleInterval 1 -MaxSamples ${seconds}
foreach ($s in $samples) {
  $s3 = 0.0; $all = 0.0
  foreach ($cs in $s.CounterSamples) {
    if ($cs.CookedValue -gt 0 -and $cs.InstanceName -match $re) {
      $all += $cs.CookedValue
      if ($cs.InstanceName -match 'engtype_3d') { $s3 += $cs.CookedValue }
    }
  }
  Write-Output ("{0:N2} {1:N2}" -f $s3, $all)
}`;
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-Command', ps]);
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', () => {
      if (err && !out) return reject(new Error(err));
      const rows = out.trim().split(/\r?\n/).filter(Boolean).map((l) => l.trim().split(/\s+/).map(Number));
      resolve({ gpu3d: rows.map((r) => r[0]), gpuAll: rows.map((r) => r[1]) });
    });
  });
}

async function launch(mode) {
  const common = ['--force-device-scale-factor=1', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];
  let args;
  if (mode === 'chromium-amd') args = [...common, '--force_low_power_gpu'];
  else if (mode === 'chromium-nvidia') args = common;
  else throw new Error('unknown mode ' + mode);
  const server = await chromium.launchServer({ headless: false, args });
  const browser = await chromium.connect(server.wsEndpoint());
  return { server, browser, rootPid: server.process().pid };
}

async function open(browser, base, scenario, side) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
  if (side === 'before' && abDir) {
    for (const f of ['vitra.min.css', 'vitra.min.js']) {
      await ctx.route('**/dist/' + f, (r) => r.fulfill({ path: path.resolve(ROOT, abDir, f) }));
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
  await page.goto(`${base}/tests/benchmark.html?scenario=${encodeURIComponent(scenario)}`);
  await page.waitForFunction(() => typeof window.__bench !== 'undefined' && document.readyState === 'complete');
  await page.waitForTimeout(settle * 1000);
  return { ctx, page };
}

const avg = (xs) => xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : 0;

(async () => {
  const sides = abDir ? ['before', 'after'] : [label];
  const { server, base } = await startServer();
  const result = { label, date: new Date().toISOString(), viewport: [vw, vh], seconds, runs };
  for (const s of sides) result[s] = {};
  try {
    for (const mode of modes) {
      const { server: browserServer, browser, rootPid } = await launch(mode);
      const gpuInfo = await (async () => {
        const c = await browser.newContext(); const p = await c.newPage(); await p.goto('about:blank');
        const r = await p.evaluate(() => {
          const cv = document.createElement('canvas'); const gl = cv.getContext('webgl');
          if (!gl) return 'no-webgl';
          const e = gl.getExtension('WEBGL_debug_renderer_info');
          return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        });
        await c.close(); return r;
      })();
      console.log(`\n${mode} - ${gpuInfo}`);
      for (const scenario of scenarios) {
        const samples = Object.fromEntries(sides.map((s) => [s, []]));
        for (let i = 0; i < runs; i++) {
          for (const s of sides) {
            const { ctx, page } = await open(browser, base, scenario, s);
            await page.bringToFront();
            const gpu = await sampleGpu();
            await ctx.close();
            samples[s].push({ gpu3d: avg(gpu.gpu3d), gpuAll: avg(gpu.gpuAll), raw3d: gpu.gpu3d });
          }
        }
        for (const s of sides) {
          const row = {
            gpu3d: avg(samples[s].map((x) => x.gpu3d)),
            gpuAll: avg(samples[s].map((x) => x.gpuAll)),
            raw3d: samples[s].map((x) => x.raw3d),
          };
          result[s][mode] = result[s][mode] || { gpu: gpuInfo, scenarios: {} };
          result[s][mode].scenarios[scenario] = row;
          console.log(`${s.padEnd(7)} ${scenario.padEnd(17)} gpu3d=${row.gpu3d}% gpuAll=${row.gpuAll}% raw3d=${JSON.stringify(row.raw3d)}`);
        }
      }
      await browser.close();
      await browserServer.close();
    }
  } finally {
    server.close();
  }
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `gpu-${label}.json`);
  fs.writeFileSync(file, JSON.stringify(abDir ? result : { ...result, ...result[label] }, null, 2));
  console.log('\n->', path.relative(ROOT, file));
})().catch((e) => { console.error(e); process.exit(1); });
