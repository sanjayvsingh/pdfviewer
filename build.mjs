// Prepares the app's files for serving. server.mjs uses this on your own computer, and
// the release workflow uses it to make the website:  node build.mjs <folder> <version>
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, 'app');
export const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.wasm': 'application/wasm',
};
// Stops the app from contacting any other site.
export const CSP = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'", "connect-src 'self'",
  "style-src 'self'", "img-src 'self' blob:", "manifest-src 'self'", 'frame-src blob:', "object-src blob:",
  "base-uri 'none'", "form-action 'none'",
].join('; ');
const LOCAL_ONLY = new Set(['update.html', 'update.js', 'update.css']); // the page update.cmd opens
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// Returns { version, files }, with files by name. Without a version, one is made from the
// date and the contents.
export function build(version) {
  const files = new Map();
  for (const entry of readdirSync(ROOT, { recursive: true, withFileTypes: true })) {
    const full = path.join(entry.parentPath, entry.name);
    if (entry.isFile() && TYPES[path.extname(full)]) files.set(path.relative(ROOT, full).replaceAll('\\', '/'), readFileSync(full));
  }
  const page = files.get('index.html').toString();
  files.set('index.html', Buffer.from(page.replace('<meta charset="utf-8">', `$&\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`)));

  const hashes = {}; // what the offline copy consists of; './' is index.html
  for (const name of [...files.keys()].sort()) {
    if (name !== 'sw.js' && !LOCAL_ONLY.has(name)) hashes[name === 'index.html' ? './' : name] = sha256(files.get(name));
  }
  if (!version) {
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    version = `${day}-${sha256(JSON.stringify(hashes) + files.get('sw.js')).slice(0, 7)}`;
  }
  const id = sha256(version + JSON.stringify(hashes) + files.get('sw.js')).slice(0, 12);
  const values = { __BUILD__: version, __FILES__: hashes, __CSP__: CSP };
  files.set('sw.js', Buffer.from(files.get('sw.js').toString().replace(/'(__[A-Z]+__)'/g, (_, key) => JSON.stringify(values[key])).replace('__ID__', id)));
  return { version, files };
}

if (process.argv[1] === import.meta.filename) {
  const [out, tag = ''] = process.argv.slice(2), version = tag.replace(/^v/, '');
  if (!out || !/^\d+\.\d+\.\d+$/.test(version)) {
    console.error('Use: node build.mjs <folder> <version>, with a version such as 1.2.0');
    process.exit(1);
  }
  const { files } = build(version);
  for (const name of ['LICENSE', 'LICENSE.pdfium']) files.set(`vendor/pdfium/${name}`, readFileSync(path.join(ROOT, 'vendor/pdfium', name)));
  for (const [name, data] of files) {
    if (LOCAL_ONLY.has(name)) continue;
    const full = path.join(out, name);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, data);
  }
  console.log(`PDF View ${version} is in ${out}`);
}
