// Runs the tests: node tests/run.mjs [words]    With words, only tests with one of them in their name.
// Everything they make, such as screenshots, goes to a folder for temporary files.
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises'; // rmSync can fail on a browser's profile
import os from 'node:os';
import path from 'node:path';

const HERE = import.meta.dirname, WORK = path.join(os.tmpdir(), 'pdfview-tests');
const AT_ONCE = 5, LIMIT = 120e3;
const BROWSERS = {
  chrome: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  edge: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
};
const FIREFOX = 'C:/Program Files/Mozilla Firefox/firefox.exe';

const both = ['chrome', 'edge'], chrome = ['chrome'];
const parts = (...list) => list.map(String);
// The slow ones come first, so that nothing is left to wait for at the end.
const TESTS = [
  ['phone', both], ['contents', both], ['extract-merge', chrome, parts(1, 2, 3, 5, 6)], ['adding', both, parts(1, 2, 3, 4, 5)],
  ['pages', both, parts(1, 2, 3, 4)], ['straighten', both, parts(1, 2, 3)], ['forms', both, parts(1, 2, 3, 4)], ['passwords', chrome], ['phone-share', chrome],
  ['select', chrome, parts(1, 2)], ['pages-phone', chrome], ['adding-phone', chrome], ['adding-shared', chrome], ['forms-phone', chrome],
  ['forms-shared', chrome], ['passwords-asking', chrome], ['passwords-in-place', chrome], ['open', chrome, ['A', 'B']], ['tabs', chrome],
  ['print', chrome], ['background', chrome], ['find', chrome], ['firefox', ['firefox']],
  ['engine-samples', null, ['0 4', '1 4', '2 4', '3 4']], ['engine-pages', null, ['', '1', '2', '3', '4']], ['engine-pages-odd', null, ['', 'full']],
  ['engine-pages-clean', null], ['engine-forms', null], ['engine-adding', null], ['engine-adding-full', null],
  ['headings', null], ['titles', null], ['selection-ends', null],
];

const words = process.argv.slice(2), found = { ...Object.fromEntries(Object.entries(BROWSERS).filter(([, at]) => existsSync(at))), ...(existsSync(FIREFOX) && { firefox: FIREFOX }) };
const jobs = TESTS.flatMap(([name, browsers, list = ['']]) => (browsers ?? ['']).flatMap((browser) => list.map((part) => (
  { name, browser, part, title: [name, part, browser].filter(Boolean).join(' ') }))))
  .filter(({ name }) => !words.length || words.some((word) => name.includes(word)));
if (!jobs.length) { console.log(`There is no such test. There are: ${TESTS.map(([name]) => name).join(', ')}`); process.exit(1); }
try { execFileSync('py', ['-c', 'import fitz, pypdf']); } catch { console.log('The tests need Python with PyMuPDF and pypdf: py -m pip install pymupdf pypdf'); process.exit(1); }

if (path.basename(WORK) !== 'pdfview-tests') throw new Error('that is not the folder for the tests');
await rm(WORK, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
for (const dir of ['profiles', 'forms', 'shots', 'logs']) mkdirSync(path.join(WORK, dir), { recursive: true });
cpSync(path.join(HERE, 'samples'), path.join(WORK, 'pdfs'), { recursive: true });
if (existsSync(path.join(HERE, 'extra'))) cpSync(path.join(HERE, 'extra'), path.join(WORK, 'pdfs'), { recursive: true });

// Profiles are large. A browser can hold on to its own for a moment, so what is left goes at the end.
const tidy = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});

// Browsers run on a desktop of their own, or they would take the keyboard from whoever uses the computer.
function run({ title, name, part = '', browser = '' }) {
  const log = path.join(WORK, 'logs', `${title}.txt`), profile = path.join(WORK, 'profiles', title);
  const command = [process.execPath, path.join(HERE, `${name}.mjs`), ...part.split(' ').filter(Boolean)];
  if (browser in BROWSERS && name !== 'setup') cpSync(path.join(WORK, 'profiles', browser), profile, { recursive: true });
  const [program, ...args] = browser ? ['py', path.join(HERE, 'lib', 'desktop.py'), log, ...command] : command;
  return new Promise((done) => {
    const p = spawn(program, args, { cwd: WORK, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PDFV_BROWSER: found[browser] ?? '', PDFV_PROFILE: name === 'setup' ? path.join(WORK, 'profiles', browser) : profile } });
    const out = [], timer = setTimeout(() => { out.push('\nFAIL took too long\n'); spawn('taskkill', ['/T', '/F', '/PID', p.pid], { stdio: 'ignore' }); }, LIMIT);
    for (const stream of [p.stdout, p.stderr]) stream.on('data', (data) => out.push(data));
    p.on('close', async (code) => {
      clearTimeout(timer);
      if (!browser) writeFileSync(log, Buffer.concat(out.map((v) => Buffer.from(v))));
      const text = (existsSync(log) ? readFileSync(log, 'utf8') : '') + (browser ? out.join('') : '');
      const lines = text.split('\n'), wrong = lines.filter((line) => /\bFAIL\b|TIMEOUT|Error: /.test(line)), passed = lines.filter((line) => /\bPASS\b/.test(line)).length;
      if (code && !wrong.length) wrong.push(`ended with ${code}: ${lines.filter(Boolean).at(-1) ?? ''}`);
      if (!code && !passed && name !== 'setup') wrong.push('checked nothing');
      if (name === 'setup' && !wrong.length && !/is ready/.test(text)) wrong.push(lines.find(Boolean) ?? 'no answer');
      if (browser in BROWSERS && name !== 'setup') await tidy(profile);
      done({ passed, wrong });
    });
  });
}

const started = Date.now(), used = new Set(jobs.map((job) => job.browser));
if (used.has('firefox') && found.firefox) execFileSync(process.execPath, [path.join(HERE, '..', 'build.mjs'), path.join(WORK, 'site'), '9.9.9']);
let passed = 0, failed = 0;
const missing = [...used].filter((browser) => browser && !found[browser]);
for (const browser of missing) console.log(`Without ${browser}, which isn't on this computer.`);
for (const { wrong } of await Promise.all([...used].filter((browser) => browser in BROWSERS && found[browser]).map((browser) => run({ title: `setup ${browser}`, name: 'setup', browser })))) {
  if (wrong.length) { console.log(`The app could not be installed: ${wrong[0]}`); process.exit(1); }
}
const next = jobs.filter((job) => !job.browser || found[job.browser]);
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let job; (job = next.shift());) {
    const result = await run(job);
    passed += result.passed;
    failed += result.wrong.length;
    console.log(`${result.wrong.length ? 'FAIL' : 'ok  '} ${job.title} (${result.passed})${result.wrong.map((line) => `\n       ${line.trim().slice(0, 300)}`).join('')}`);
  }
}));
await tidy(path.join(WORK, 'profiles'));
console.log(`\n${passed} passed, ${failed} failed, in ${Math.round((Date.now() - started) / 1000)} s. Screenshots and logs are in ${WORK}`);
process.exit(failed ? 1 : 0);
