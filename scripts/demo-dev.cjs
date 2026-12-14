#!/usr/bin/env node
/*
 * demo-dev.cjs - serve the demo site (the `demo` branch worktree) against the
 * local dist/ instead of jsDelivr, so a framework change can be seen on the
 * demo before its tag exists.
 *
 * Usage: node scripts/demo-dev.cjs [demoDir] [port]
 *   demoDir  default ../Vitra-demo-wt
 *   port     default 4181
 *
 * Every `https://cdn.jsdelivr.net/gh/DesvoSoft/Vitra@vX.Y.Z/dist/` URL in the
 * served HTML is rewritten to `/__vitra/`, which maps to this repo's dist/.
 * Nothing else is touched: the page's CSP and its integrity attributes stay,
 * so a wrong SRI hash fails here exactly as it would in production.
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const demo = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'Vitra-demo-wt'));
const dist = path.join(__dirname, '..', 'dist');
const port = Number(process.argv[3]) || 4181;
const CDN = /https:\/\/cdn\.jsdelivr\.net\/gh\/DesvoSoft\/Vitra@v[\d.]+\/dist\//g;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.map': 'application/json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
};

http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  const fromDist = pathname.startsWith('/__vitra/');
  const root = fromDist ? dist : demo;
  let file = path.join(root, fromDist ? pathname.slice('/__vitra/'.length) : pathname);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found: ' + pathname); return; }
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  let body = fs.readFileSync(file);
  if (type.startsWith('text/html')) body = Buffer.from(body.toString('utf8').replace(CDN, '/__vitra/'));
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
}).listen(port, () => console.log(`demo (${demo}) with local dist on http://localhost:${port}`));
