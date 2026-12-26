// Used only to install or update the app. It serves the app folder to this
// computer alone, opens the update page, and stops when that page is closed.
import http from 'node:http';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { build as prepare, TYPES, CSP } from './build.mjs';

const PORT = 47823; // the installed app is tied to this address; don't change it
const { version: build, files } = prepare();

let pages = 0, stopTimer;
const stopSoon = (ms) => { clearTimeout(stopTimer); stopTimer = setTimeout(() => process.exit(0), ms); };

const server = http.createServer((req, res) => {
  if (req.headers.host !== `localhost:${PORT}` || req.method !== 'GET') return res.writeHead(403).end();
  const address = URL.parse(req.url, `http://localhost:${PORT}`);
  if (!address) return res.writeHead(400).end();
  const { pathname } = address;
  if (pathname === '/alive') {
    pages++;
    clearTimeout(stopTimer);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }).write(':ok\n\n');
    req.on('close', () => { if (--pages === 0) stopSoon(3000); });
    return;
  }
  if (pathname === '/build') return res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end(build);
  const name = pathname.slice(1) || 'index.html', body = files.get(name);
  if (!body) return res.writeHead(404).end();
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(name)], 'Content-Length': body.length,
    'Cache-Control': 'no-store', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff',
  }).end(body);
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE'
    ? 'An update page is already open. Close it, wait a few seconds, and run this again.' : e.message);
  process.exitCode = 1;
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`PDF View ${build}\nKeep this window open until the update page says it is ready.\nIt closes by itself after you close that page.`);
  stopSoon(120000); // in case no page ever connects
  if (process.argv.includes('--no-open')) return;
  const url = `http://localhost:${PORT}/update.html`;
  const chrome = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map((dir) => path.join(dir, 'Google/Chrome/Application/chrome.exe')).find(existsSync);
  if (chrome) spawn(chrome, [url], { detached: true, stdio: 'ignore' }).unref();
  else console.log(`Chrome was not found. Open this address in Edge: ${url}`);
});
