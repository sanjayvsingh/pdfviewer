// Straightening scanned pages. 1 to 3.
import { launch, sleep, until } from './lib/browser.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const part = process.argv[2], NAME = `s${part}-${/edge/i.test(process.env.PDFV_BROWSER) ? 'edge' : 'chrome'}`, b = launch(process.env.PDFV_PROFILE);
setTimeout(() => { console.log(`S${part} TIMEOUT`); b.p.kill(); process.exit(1); }, 60000).unref();
let bad = 0;
const ok = (name, v, x = '') => { if (!v) bad++; console.log(`S${part}`, v ? 'PASS' : 'FAIL', name, v ? '' : JSON.stringify(x)); };
const pg = await b.page('http://localhost:47823/');
await pg.s('Emulation.setDeviceMetricsOverride', { width: 1000, height: 900, deviceScaleFactor: 1, mobile: false });
await until(() => pg.ev(`document.getElementById('build')?.textContent`), 8000, 'start');
await pg.s('Page.bringToFront');

const $ = (id) => `document.getElementById('${id}')`, press = (id) => pg.ev(`${$(id)}.click()`);
const shot = async (n) => writeFileSync(`shots/${n}.png`, Buffer.from((await pg.s('Page.captureScreenshot')).data, 'base64'));
const key = async (k, code, modifiers = 0) => {
  for (const type of ['rawKeyDown', 'keyUp']) await pg.s('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: code, modifiers });
  await sleep(60);
};
// Files live in the browser's private folder, and windows to open and save are stand-ins.
await pg.ev(`(() => {
  const dir = navigator.storage.getDirectory();
  window.__get = async (name) => new Uint8Array(await (await (await (await dir).getFileHandle(name)).getFile()).arrayBuffer()).toBase64();
  window.showSaveFilePicker = async () => (await dir).getFileHandle(window.__as, { create: true });
  window.__open = async (name, data) => {
    const h = await (await dir).getFileHandle(name, { create: true }), w = await h.createWritable();
    await w.write(Uint8Array.fromBase64(data));
    await w.close();
    window.showOpenFilePicker = async () => [h];
    document.getElementById('open').click();
  };
})()`);
const open = async (name, password) => {
  await pg.ev(`__open('${name}.pdf', '${readFileSync(`pdfs/${name}.pdf`).toString('base64')}')`);
  if (password) {
    await until(() => pg.ev(`${$('password-dialog')}.open`), 5000, 'password');
    await pg.ev(`${$('password-text')}.value = '${password}'; ${$('password-go')}.click()`);
  }
  await until(() => pg.ev(`document.querySelector('.tab.active .name')?.textContent === '${name}.pdf' && !!document.querySelector('.scroller:not([hidden]) .page canvas')`), 9000, name);
};
let saves = 0;
const save = async () => {
  const as = `${NAME}-${++saves}`;
  await pg.ev(`window.__as = '${as}.pdf'`);
  await key('s', 83, 10); // Ctrl+Shift+S
  await until(() => pg.ev(`${$('save-dialog')}.open`), 4000, 'save window');
  await press('save-new');
  await until(() => pg.ev(`!${$('save-dialog')}.open && ${$('save')}.disabled`), 9000, 'saved');
  writeFileSync(`forms/${as}.pdf`, Buffer.from(await pg.ev(`__get('${as}.pdf')`), 'base64'));
  return JSON.parse(execFileSync('py', ['-I', `${import.meta.dirname}/lib/read-scans.py`, `forms/${as}.pdf`, 'u'], { encoding: 'utf8' }));
};
const cells = `[...${$('pages-grid')}.children]`;
const organize = async () => { await press('pages'); await until(() => pg.ev(`${cells}.length > 0`), 4000, 'pages'); };
const choose = async (...numbers) => {
  for (const [i, n] of numbers.entries()) {
    const [x, y] = await pg.ev(`(() => { const e = ${cells}[${n - 1}]; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await pg.s('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, modifiers: i ? 2 : 0 });
  }
  await sleep(60);
};
const settled = () => until(() => pg.ev(`!${$('pages-straighten')}.disabled`), 30000, 'straightened');
const straighten = async () => { await pg.ev(`${$('notice')}.hidden = true`); await press('pages-straighten'); await settled(); };
const notice = () => pg.ev(`${$('notice')}.hidden ? '' : ${$('notice-text')}.textContent`);
const isOn = () => pg.ev(`${$('pages-straighten')}.ariaPressed === 'true'`), changed = () => pg.ev(`!${$('save')}.disabled`);
const shape = (n) => pg.ev(`(() => { const s = ${cells}[${n - 1}].sheet.getBoundingClientRect(); return s.width / s.height; })()`);
const before = (name) => JSON.parse(execFileSync('py', ['-I', `${import.meta.dirname}/lib/read-scans.py`, `pdfs/${name}.pdf`, 'u'], { encoding: 'utf8' }));
let r;

if (part === '1') {
  const old = before('scans');
  ok('the samples are crooked', old.pages[0].off > 5 && old.pages[2].table, old.pages[0]);
  await open('scans');
  await organize();
  await key('a', 65, 2);
  await straighten();
  r = await notice();
  ok('tells which pages stayed as they are, and why', /Page 4 isn't a scan\./.test(r) && /Page 5 has nothing on it/.test(r) && /Page 8 has things on it/.test(r) && !/Page 2/.test(r), r);
  await sleep(300);
  await shot('s-straight');
  r = await save();
  const [fanned, straight, table, digital, blank, typed, turned, linked] = r.pages;
  ok('lines that fanned out are level', fanned.lines === 28 && fanned.off <= 1, fanned);
  ok('also on a page on its side', turned.lines === 28 && turned.off <= 1 && turned.size[0] < turned.size[1], turned);
  ok('also on a table, which is gone', table.lines === 28 && table.off <= 1 && !table.table, table);
  ok('a page that was straight stays as it was', String(straight.size) === '450,700', straight);
  ok('and so do the others', digital.words.length === 2 && String(blank.size) === '450,700' && linked.off === old.pages[7].off, [digital, blank, linked]);
  ok('typed pages turn', typed.size[0] > 455 && typed.size[1] > 705, typed.size);
  const [, x, top, right, bottom] = fanned.words[0] ?? []; // in the picture, the word starts at 118 and its middle is at 164
  ok('invisible text goes where the words went', fanned.words.length === 2 && Math.abs((top + bottom) / 2 - 164) < 6 && Math.abs(x - 118) < 6 && right > x + 30, [fanned.words, fanned.size]);
  ok('bookmarks and links still lead there', String(r.toc) === String(old.toc) && digital.links[0] === 0 && linked.links[0] === 0, [r.toc, digital.links]);
  ok('the file is whole, without the old pictures', !r.repaired && r.images === 7 && r.bytes < old.bytes * 2.2, [r.images, r.bytes, old.bytes]);

  await choose(1, 3, 6, 7);
  ok('the button shows that these are straightened', await isOn());
  await press('pages-straighten');
  ok('pressing it again puts them back', !await isOn() && await changed());
  r = await save();
  ok('as they were', r.pages.every((p, i) => String(p) === String(old.pages[i]) && p.off === old.pages[i].off && String(p.size) === String(old.pages[i].size)) && r.images === old.images, [r.images, r.pages.map((p) => p.off)]);
  await key('z', 90, 2);
  ok('Undo straightens them again', await isOn());
  r = await save();
  ok('also in the file', r.pages[0].off <= 1 && r.pages[0].lines === 28, r.pages[0]);
} else if (part === '2') {
  await open('scans');
  await organize();
  await choose(1);
  await press('pages-right'); // on its side
  const side = await shape(1);
  await straighten();
  r = await notice();
  ok('one page, and offers the rest', /^Page 1 is straightened\./.test(r) && await pg.ev(`${$('notice-action')}.textContent`) === 'Straighten all pages', r);
  ok('it stays on its side', side > 1 && await shape(1) > 1, [side, await shape(1)]);
  await press('pages-left');
  ok('and can be turned back', await shape(1) < 1, await shape(1));
  r = await save();
  ok('turned and straight in the file', r.pages[0].off <= 1 && r.pages[0].lines === 28 && r.pages[0].size[0] < r.pages[0].size[1], r.pages[0]);
  await choose(2);
  await straighten();
  ok('says so if a page is straight', /straight already/.test(await notice()), await notice());

  await choose(3, 6, 7);
  await press('pages-straighten');
  await key('Escape', 27);
  ok('Esc stops it, and stays here', await pg.ev(`!${$('pages-view')}.hidden`) && !await changed() && !await isOn(), await changed());
  await sleep(800);
  ok('nothing changes after that', !await changed());
  await press('pages-straighten');
  await press('pages-done');
  await sleep(800);
  ok('and so does closing', !await changed() && await pg.ev(`${$('pages-view')}.hidden`));
  await organize();
  await choose(3, 6);
  await straighten();
  await choose(1);
  await key('Delete', 46);
  r = await save();
  ok('works after stopping, and with a page deleted', r.pages.length === 7 && r.pages[1].lines === 28 && !r.pages[1].table && r.pages[6].lines === 28, r.pages.map((p) => [p.lines, p.off, p.table]));

  await open('scans locked', 'u');
  await organize();
  await straighten();
  r = await save();
  ok('a file with a password keeps it', r.locked && r.pages[0].off <= 1 && r.pages[0].lines === 28 && r.pages[0].words.length === 2, r.pages[0]);

  await open('scans signed');
  await organize();
  const last = await pg.ev(`${cells}.length`);
  await choose(last);
  await straighten();
  r = await save();
  ok('a signed file is added to', r.pages.at(-1).off <= 1 && r.pages.at(-1).lines === 28 && !r.repaired, r.pages.at(-1));
  const was = readFileSync('pdfs/scans signed.pdf');
  ok('so what was signed is still in it', readFileSync(`forms/${NAME}-${saves}.pdf`).subarray(0, was.length).equals(was));
} else {
  // What is added after straightening stays, also in a file with a password.
  for (const name of ['scans', 'scans locked']) {
    await open(name, name === 'scans' ? undefined : 'u');
    await organize();
    await choose(1);
    await straighten();
    await press('pages-done');
    await until(() => pg.ev(`!!document.querySelector('.scroller:not([hidden]) .page canvas')`), 5000, 'drawn');
    await press('add');
    await sleep(150);
    const [x, y] = await pg.ev(`(() => { const r = document.querySelector('.scroller:not([hidden]) .page').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await pg.s('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    await sleep(100);
    await pg.s('Input.insertText', { text: 'added later' });
    await press('add-done');
    await sleep(300);
    r = await save();
    const [note] = r.pages[0].notes;
    ok(`text added to a straightened page is saved: ${name}`, r.pages[0].off <= 1 && r.pages[0].notes.length === 1 && note[1] === 'added later' && Math.abs(note[2] - 241) < 30 && Math.abs(note[3] - 369) < 30 && note[6], r.pages[0]);
  }

  const old = before('scans odd');
  await open('scans odd');
  await organize();
  await key('a', 65, 2);
  await straighten();
  r = await notice();
  ok('a page with shapes on a picture is no scan', /Page 6 isn't a scan\./.test(r), r);
  await sleep(200);
  await shot('s-odd');
  r = await save();
  const [turned, grouped, band, slanted, figure, slide] = r.pages;
  // On the straight page, the third words are at 31% of the height.
  ok('a bookmark to a spot still leads there', turned.off <= 1 && Math.abs(r.spots[0][1] / turned.size[1] - 0.31) < 0.03, [old.spots, r.spots, turned.size]);
  ok('text in a group comes along', grouped.off <= 1 && grouped.words.length === 2 && Math.abs((grouped.words[0][2] + grouped.words[0][4]) / 2 - 164) < 6 && Math.abs(grouped.words[0][1] - 118) < 6, grouped.words);
  ok('a dark band at the top stays', String(band.size) === '450,700' && slanted.size[1] >= 700 && slanted.off <= 1 && slanted.lines === 28 && band.table, [band.size, slanted]);
  ok('slanted lines in a figure don\'t tilt the text', String(figure.size) === '450,700', figure.size);
  ok('the slide is as it was', String(slide.size) === String(old.pages[5].size) && slide.off === old.pages[5].off, slide.size);
  ok('page labels stay', r.pages.map((p) => p.label).join() === 'i,ii,1,2,3,4', r.pages.map((p) => p.label));

  // Turning a page while the picture is being made.
  await open('scans', undefined);
  await organize();
  await choose(1);
  await press('pages-straighten');
  await key('Escape', 27);
  await press('pages-right');
  await straighten();
  ok('stopped, turned and straightened: it stays on its side', await shape(1) > 1.3, await shape(1));
  await press('pages-left');
  r = await save();
  ok('and comes out straight', r.pages[0].off <= 1 && r.pages[0].lines === 28 && r.pages[0].size[0] < r.pages[0].size[1], r.pages[0]);
}
ok('no errors', !pg.logs.length, pg.logs);
await b.close();
process.exit(bad ? 1 : 0);
