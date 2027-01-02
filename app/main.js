import { writePdf } from './pdf-writer.js';
import { arrange, hit, unitAt, highlight, ends } from './select-text.js';
import { parsePages, listPages } from './page-list.js';
import { dropTitle } from './headings.js';
import { makeField, makeLocked, readField, showField, lettersMissing } from './forms.js';
import { makeAdding } from './add.js';
import { makeOrganizer } from './pages.js';

const $ = (id) => document.getElementById(id);
const view = $('view');
// Phones and tablets, and windows too small for the whole toolbar, as in style.css.
const isTouch = matchMedia('(pointer: coarse)').matches;
// Tablets that ask for the desktop version of websites only say Linux.
const isAndroid = /Android/.test(navigator.userAgent) || (isTouch && /X11; Linux/.test(navigator.userAgent));
const isNarrow = matchMedia('(max-width: 700px), (pointer: coarse) and (max-width: 860px), (pointer: coarse) and (max-device-height: 500px)');
// Android has a manifest of its own, which lists PDF View where files are shared. A share is an
// upload that sw.js catches on the device. So the app can't be installed before sw.js runs:
// the file would go to the website instead.
const manifest = document.querySelector('link[rel="manifest"]');
if (isAndroid) {
  manifest.remove();
  navigator.serviceWorker?.ready.then(() => { manifest.href = 'manifest-phone.webmanifest'; document.head.append(manifest); });
}
// Android has these windows too, but its own ways to open and download files work better.
const hasPickers = !!window.showOpenFilePicker && !isAndroid;
const GAP = isTouch ? 6 : 12;
const MAX_PIXELS = isTouch ? 12e6 : 32e6; // per page image, to save memory; beyond this it is stretched slightly
const PX_PER_PT = 96 / 72;
const MIN_ZOOM = 0.1, MAX_ZOOM = 6;

// ---------- engine ----------
// Runs engine.js in a background thread. `call` asks it for something; `stop` ends it.
function startEngine(onCrash) {
  const worker = new Worker(new URL('engine.js', import.meta.url), { type: 'module' });
  const calls = new Map();
  let nextCall = 1;
  worker.onmessage = ({ data: { call, result, error } }) => {
    const c = calls.get(call);
    calls.delete(call);
    error ? c.reject(new Error(error)) : c.resolve(result);
  };
  worker.onerror = (e) => onCrash(new Error(e.message || 'unknown error'), calls);
  return {
    call: (type, args, transfer = []) => new Promise((resolve, reject) => {
      const call = nextCall++;
      calls.set(call, { resolve, reject });
      worker.postMessage({ call, type, args }, transfer);
    }),
    stop: () => worker.terminate(),
  };
}
const { call: engine } = startEngine((e) => notice(`The PDF engine stopped: ${e.message}. Close and reopen PDF View.`));

// ---------- notices ----------
// Files with changes that aren't saved, but that didn't open again. Every notice offers them.
const unsaved = new Set();
const openUnsaved = { label: 'Open unsaved file', run: () => { $('notice').hidden = true; openItems([...unsaved]); } };

function notice(text, action = unsaved.size ? openUnsaved : undefined) {
  $('notice-text').textContent = text;
  $('notice-action').hidden = !action;
  $('notice-action').textContent = '';
  if (action) { $('notice-action').textContent = action.label; $('notice-action').onclick = action.run; }
  $('notice').hidden = false;
}
$('notice-close').onclick = () => { $('notice').hidden = true; };

// ---------- opening files ----------
const docs = [];
let active = null;
let nextDoc = 1;
let opening = Promise.resolve(), waitingToOpen = 0;
const toOpen = new Set();

// Items are { file } or { handle }, and can have a page to go to. Files open one after another so tabs keep their order.
function openItems(items, startedAt = performance.now()) {
  waitingToOpen++;
  for (const item of items) toOpen.add(item);
  opening = opening.then(async () => {
    if ($('notice-action').hidden) $('notice').hidden = true; // clear old errors, keep the update notice
    const failed = [];
    for (const item of items) {
      const before = docs.length;
      try {
        await openOne(item, startedAt);
        if (docs.length > before && item.page) goToPage(item.page);
        if (docs.length > before && item.changed) setChanged(active, true);
      } catch (e) { failed.push(`${item.handle?.name ?? item.file?.name}: ${e.message}`); }
      // Changes made before a share reloaded the window are only here, so they're not let go.
      if (item.changed && docs.length === before) unsaved.add(item);
      else { toOpen.delete(item); unsaved.delete(item); }
    }
    for (const { file } of unsaved) failed.push(`${file.name} has changes that aren't saved yet, but it isn't open.`);
    if (failed.length) notice(failed.join('  '));
  }).finally(() => { waitingToOpen--; });
  return opening;
}

async function openOne({ file, handle }, startedAt) {
  if (handle) {
    for (const d of docs) {
      if (d.handle && await d.handle.isSameEntry(handle)) { activate(d); return; }
    }
    file = await handle.getFile();
  }
  const buffer = await file.arrayBuffer();
  const id = nextDoc++;
  const opened = await openInEngine(file.name, id, buffer);
  if (!opened) return; // no password given
  const { count, sizes, title, isForm, mayPrint, mayFill, mayAdd, mayArrange, hasPassword } = opened;
  startedAt = Math.max(startedAt, lastAsked); // don't count typing a password, for this file or one before it

  const scroller = document.createElement('div');
  scroller.className = 'scroller';
  scroller.tabIndex = 0;
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  scroller.append(sheet);
  const doc = {
    id, name: file.name, title, file, handle, count, sizes, isForm, mayPrint, mayFill, mayAdd, mayArrange, hasPassword, scroller, sheet,
    changed: false, edits: 0, redraw: { all: 0, pages: new Map() },
    fit: isTouch ? 'width' : 'page', zoom: 1, clean: null, selection: null, tops: new Float64Array(count), mounted: new Map(),
    place: null, startedAt, timing: '',
  };
  scroller.addEventListener('scroll', () => {
    if (doc !== active) return;
    refresh();
    if ($('text-menu').popover === 'manual' && Math.abs(scroller.scrollTop - menuShownAt) > 4) $('text-menu').hidePopover();
    if (drag) dragSelection();
  }, { passive: true });
  scroller.addEventListener('mousedown', startSelection);
  scroller.addEventListener('mousemove', showTextCursor);
  scroller.addEventListener('contextmenu', openTextMenu);
  docs.push(doc);
  addTab(doc);
  view.append(scroller);
  activate(doc);
  if (isForm) {
    engine('form', { id }).then((form) => { doc.form = form; }).catch(() => {});
  }
}

// Opens a file in the engine, asking for its password if it needs one. Returns null if none
// is given, or if the file is no longer `wanted` by the time it's this file's turn to ask.
async function openInEngine(name, id, buffer, wanted = () => true) {
  const opened = await engine('open', { id, buffer }, [buffer]);
  if (!opened.locked) return opened;
  return inTurn(() => unlock(name, id, opened.locked, wanted));
}

// There is one password window, so files that need it wait for each other.
let asking = Promise.resolve(), lastAsked = 0;
function inTurn(run) {
  const turn = asking.then(run);
  asking = turn.catch(() => {});
  return turn;
}

// Passwords that worked are tried on later files, because statements from one place often
// share theirs. They are only kept in memory, until the window is closed.
const passwords = new Set();
async function unlock(name, id, buffer, wanted) {
  const attempt = async (password) => {
    const opened = await engine('open', { id, buffer, password }, [buffer]);
    buffer = opened.locked;
    if (buffer) return null;
    passwords.add(password);
    return opened;
  };
  for (const password of passwords) {
    const opened = await attempt(password);
    if (opened) return opened;
  }
  return wanted() ? askPassword(`${name} is protected with a password.`, attempt, () => engine('close', { id })) : null;
}

// Asks until `attempt` returns something, and returns that, or null if cancelled. If it
// works after all once cancelled, `undo` is called with that.
function askPassword(text, attempt, undo) {
  const dialog = $('password-dialog'), input = $('password-text'), status = $('password-status'), go = $('password-go');
  let opened = null, error = null, closed = false;
  $('password-name').textContent = text;
  input.value = status.textContent = '';
  $('password-show').checked = false;
  $('password-show').onchange();
  go.disabled = false;
  $('password-form').onsubmit = async (e) => {
    e.preventDefault();
    go.disabled = true;
    const result = await attempt(input.value).catch((err) => { error = err; return null; });
    if (closed) { // cancelled in the meantime
      if (result) undo(result);
      return;
    }
    go.disabled = false;
    if (result || error) {
      opened = result;
      dialog.close();
      return;
    }
    status.textContent = "That password didn't work. Try again.";
    input.select();
  };
  dialog.showModal();
  input.focus();
  return new Promise((resolve, reject) => {
    dialog.onclose = () => {
      closed = true;
      lastAsked = performance.now();
      input.value = '';
      if (error) reject(error); else resolve(opened);
    };
  });
}
$('password-show').onchange = () => $('password-text').classList.toggle('shown', $('password-show').checked);
$('password-cancel').onclick = () => $('password-dialog').close();

// Firefox and Safari can't install the app or give it file handles, but opening, reading and
// saving copies work there too.
let fileInput = null;
function pickWithInput(use) {
  fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.pdf,application/pdf';
  fileInput.multiple = true;
  fileInput.onchange = () => use([...fileInput.files].map((file) => ({ file })));
  fileInput.click();
}

async function pickFiles(use = openItems) {
  if (!hasPickers) { pickWithInput(use); return; }
  try {
    const handles = await showOpenFilePicker({
      id: 'pdfs', multiple: true,
      types: [{ description: 'PDF files', accept: { 'application/pdf': ['.pdf'] } }],
    });
    use(handles.map((handle) => ({ handle })));
  } catch (e) {
    if (e.name !== 'AbortError') notice(e.message);
  }
}

// Files shared from other apps on a phone, which sw.js kept, after those that were open already.
async function openShared(at, sent) {
  history.replaceState(null, '', './');
  waitingToOpen++; // so an update doesn't reload the page meanwhile
  const keptIn = `shared files ${at}`, items = [];
  try {
    const cache = await caches.open(keptIn), kept = await Promise.all((await cache.keys()).map((key) => cache.match(key)));
    const order = (r) => +(r.headers.get('X-Order') ?? Infinity);
    for (const r of kept.sort((a, b) => (order(a) === order(b) ? 0 : order(a) - order(b)))) {
      const name = decodeURIComponent(r.headers.get('X-Name')) || 'Shared.pdf';
      items.push({
        file: new File([await r.arrayBuffer()], name, { type: 'application/pdf' }), page: +r.headers.get('X-Page'), changed: r.headers.has('X-Changed'),
      });
    }
  } catch { /* counted below */ } finally { await caches.delete(keptIn).catch(() => {}); }
  try {
    await openItems(items, 0);
    const failed = $('notice').hidden || !($('notice-action').hidden || unsaved.size) ? '' : `${$('notice-text').textContent}  `;
    if (!items.length) notice("The shared file didn't arrive. Try sharing it again, or download it and open it from here.");
    else if (items.length < sent) notice(`${failed}${sent - items.length} of ${sent} files didn't arrive. The phone may be low on storage.`);
  } finally { waitingToOpen--; }
}

// Called before a share reloads this window: keeps the files that are open, or about to be,
// such as one waiting for its password.
const filesToKeep = () => (inWindow ? docs.length + toOpen.size : 0);
async function keepOpenFiles(keepIn) {
  storeTyped();
  const cache = await caches.open(keepIn), shown = active;
  const files = docs.map((d) => ({
    name: d.name, page: (d === shown ? visiblePage() : d.place?.page ?? 0) + 1, changed: d.changed, read: async () => (await fileOf(d.id)).buffer,
  }));
  for (const { file, handle, page = 0, changed } of toOpen) files.push({ name: (file ?? handle).name, page, changed, read: async () => file ?? handle.getFile() });
  // Storage can run out, so first the ones that aren't on the disk as they are here.
  const inOrder = [...files.entries()].sort(([, a], [, b]) => !!b.changed - !!a.changed);
  for (const [i, { name, page, changed, read }] of inOrder) {
    const headers = { 'X-Name': encodeURIComponent(name), 'X-Page': String(page), 'X-Order': String(i), ...(changed && { 'X-Changed': 'yes' }) };
    try {
      await cache.put(new URL(`open/${i}`, location.href), new Response(await read(), { headers }));
    } catch { /* the new page says how many are missing */ }
  }
}

// What an interrupted share left behind.
async function forgetOldShares() {
  for (const key of await caches.keys()) {
    const at = /^shared files (\d+)$/.exec(key)?.[1];
    if (at && Date.now() - at > 60000) await caches.delete(key);
  }
}

// Files double-clicked in Explorer arrive here.
let firstLaunch = true;
window.launchQueue?.setConsumer((params) => {
  const startedAt = firstLaunch ? 0 : performance.now();
  firstLaunch = false;
  if (!params.files?.length) return;
  openItems(params.files.map((handle) => ({ handle })), startedAt);
  localStorage.setItem('pdf-view-opens-pdfs', 'yes');
  setTimeout(showGetApp); // at launch, this can run before the rest of the page is set up
});

addEventListener('dragover', (e) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); view.classList.add('drop'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) view.classList.remove('drop'); });
addEventListener('drop', (e) => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  view.classList.remove('drop');
  takeFiles(e.dataTransfer);
});
// Files copied in Explorer can be pasted. Text goes to the box being typed in, as usual, also
// if it comes with a picture of itself, as from Excel.
addEventListener('paste', (e) => {
  const { target, clipboardData } = e, isTyping = target.matches?.('input, textarea') && clipboardData.types.includes('text/plain');
  if (isTyping || !clipboardData.files.length || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  takeFiles(e.clipboardData);
});

async function takeFiles(transfer) {
  const startedAt = performance.now();
  // Both must be requested before the first await, or the browser clears them.
  const items = [...transfer.items].filter((i) => i.kind === 'file')
    .map((i) => ({ file: i.getAsFile(), handle: i.getAsFileSystemHandle?.() }));
  const resolved = await Promise.all(items.map(async ({ file, handle }) => {
    const h = await handle?.catch(() => null);
    return h?.kind === 'file' ? { file, handle: h } : { file };
  }));
  if ($('merge-dialog').open) addToMerge(resolved); else openItems(resolved, startedAt);
}

// ---------- saving new files ----------
const baseName = (name) => name.replace(/\.pdf$/i, '');

// An open file as it is now, with what was filled in: { buffer, password }.
function fileOf(id) {
  storeTyped();
  return engine('bytes', { id });
}

// Chrome empties a file that already exists as soon as it is chosen in the save window. If
// that is an open file, its tab has what to put back, unless it changed on the disk since.
// So newer versions are read first, and kept as d.newer until they aren't needed.
async function keepNewer(inUse) {
  await Promise.all(inUse.map(async (d) => {
    const now = await d.handle?.getFile().catch(() => null);
    if (!now?.size) return; // gone, or emptied earlier: anything kept is still needed
    const is = (f) => f && f.lastModified === now.lastModified && f.size === now.size;
    if (is(d.file)) d.newer = null;
    else if (!is(d.newer) || !d.newer.bytes) {
      d.newer = { lastModified: now.lastModified, size: now.size, bytes: await now.arrayBuffer().catch(() => null) };
    }
  }));
}

// Asks where to save. Returns null if cancelled. Files in `inUse` can't be replaced.
async function chooseSave(suggestedName, inUse) {
  let target;
  try {
    target = await showSaveFilePicker({
      id: 'pdfs', suggestedName, types: [{ description: 'PDF files', accept: { 'application/pdf': ['.pdf'] } }],
    });
  } catch (e) {
    if (e.name === 'AbortError') return null;
    throw e;
  }
  for (const d of inUse) {
    if (!d.handle || !await d.handle.isSameEntry(target)) continue;
    let older = false;
    const { newer } = d;
    if (!(await target.getFile()).size) {
      try {
        older = !!d.newer && !d.newer.bytes;
        await write(target, new Blob([d.newer?.bytes ?? d.saved ?? (await engine('bytes', { id: d.id, original: true })).buffer]));
      } catch (e) {
        throw new Error(`${target.name} is open here, and Chrome emptied it when you chose it. Putting it back failed (${e.message}). Don't close anything: choose the same file again to retry.`);
      }
    }
    d.newer = null;
    if (!newer) d.file = await target.getFile(); // the same, but with a new date
    throw new Error(older
      ? `${target.name} is open here, and Chrome emptied it when you chose it. It had changed since you opened it, and only the version you opened could be put back.`
      : `${target.name} is open here, so it was left as it was. Choose a different name.`);
  }
  return target;
}

async function write(target, blob) {
  const out = await target.createWritable();
  try {
    await out.write(blob);
    await out.close();
  } catch (e) {
    await out.abort().catch(() => {});
    throw e;
  }
}

function download(name, blob) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

// Makes a new file, then asks where to put it, in that order: until it is ready, nothing
// on the disk is touched, so cancelling or failing is harmless. A job is something that can
// be cancelled until the place is chosen. Returns null if it is, or else what was saved, as
// { blob, handle }. The notice can open the new file, unless it `isOpen` already.
async function saveNew({ name, inUse, job, button, make, note = '', isOpen = false }) {
  const label = button.textContent;
  button.disabled = true;
  try {
    const blob = await make();
    if (!blob || job.cancelled) return null;
    if (job.note) note += job.note;
    if (!hasPickers) {
      download(name, blob);
      notice(withWarning(`${name} is in your ${isAndroid ? 'downloads' : "browser's downloads"}${note}`), isOpen ? undefined : {
        label: 'Open', run: () => { $('notice').hidden = true; openItems([{ file: new File([blob], name, { type: 'application/pdf' }) }]); },
      });
      return { blob };
    }
    await keepNewer(inUse);
    if (job.cancelled) return null;
    while (!navigator.userActivation.isActive) {
      // Chrome only opens the save window shortly after a click, so ask for another.
      button.textContent = 'Choose where to save…';
      button.disabled = false;
      button.focus();
      const click = new Promise((resolve) => { job.proceed = resolve; });
      job.waiting?.();
      await click;
      button.disabled = true;
      if (!job.cancelled) await keepNewer(inUse); // quick, unless something changed again
      if (job.cancelled) return null;
    }
    const target = await chooseSave(name, inUse);
    if (!target) return null;
    job.writing();
    try { await write(target, blob); } catch (e) {
      // Don't leave an empty file behind.
      if (!(await target.getFile().catch(() => null))?.size) await target.remove?.().catch(() => {});
      throw e;
    }
    notice(withWarning(`Saved ${target.name}${note}`), isOpen ? undefined : { label: 'Open', run: () => { $('notice').hidden = true; openItems([{ handle: target }]); } });
    return { blob, handle: target };
  } finally {
    button.textContent = label;
    button.disabled = false;
  }
}

function cancelJob(job) {
  if (!job) return;
  job.cancelled = true;
  job.stop?.();
  job.proceed?.();
}

// Makes a new PDF from open files: parts are { id, name, pages }. This happens in a
// second engine with its own memory, so running out of it can't harm the open files.
// Returns null if the job is cancelled.
let updated = false;
async function build(parts, job) {
  // An update replaces the app's files, and a new engine may not suit this older window.
  if (updated) offerRestart(); // it may have been dismissed
  if (updated) throw new Error('PDF View was updated. Close this and click Restart now first.');
  const { call, stop } = startEngine((e, calls) => { for (const c of calls.values()) c.reject(e); });
  const cancelled = new Promise((resolve) => { job.stop = () => resolve(null); });
  const work = async () => {
    for (const { id, name, pages } of parts) {
      const file = await fileOf(id);
      if (!file) throw new Error(`${name} was closed.`);
      await call('append', { ...file, name, pages }, [file.buffer]);
    }
    return call('finish');
  };
  try { return await Promise.race([work(), cancelled]); } catch (e) {
    if (/abort|memory|allocation|too large/i.test(e.message)) throw new Error('there is not enough memory for a file this large. Try fewer pages or files at a time.');
    throw e;
  } finally { stop(); }
}

// Saves from the Extract or Merge window, which stays open until the file is written.
let building = null;
let made = null; // the last file made, kept while the window is open in case the save window was cancelled
async function saveFrom(kind, name, inUse, parts) {
  if (building) { building.proceed?.(); return; }
  const dialog = $(`${kind}-dialog`), status = $(`${kind}-status`), button = $(`${kind}-go`);
  const controls = $(`${kind}-controls`), cancel = $(`${kind}-cancel`);
  const job = building = { cancelled: false, writing: () => { button.textContent = 'Saving…'; cancel.disabled = true; } };
  dialog.oncancel = (e) => { if (building && cancel.disabled) e.preventDefault(); }; // Esc, while writing
  const before = status.textContent, focused = document.activeElement;
  controls.disabled = controls.inert = true;
  status.textContent = '';
  const make = async () => {
    const key = JSON.stringify(parts);
    if (made?.key !== key) {
      button.textContent = 'Preparing…';
      made = null;
      const blob = await build(parts, job);
      if (!blob || job.cancelled) return null;
      made = { key, blob };
    }
    return made.blob;
  };
  try {
    if (await saveNew({ name, inUse, job, button, make })) { building = null; dialog.close(); } else status.textContent = before;
  } catch (e) {
    status.textContent = `Could not save: ${e.message}`;
    if (!dialog.open) notice(status.textContent);
  } finally {
    building = null;
    controls.disabled = controls.inert = cancel.disabled = false;
    if (dialog.open) focused.focus(); // turning the controls off took it away
  }
}

// ---------- tabs ----------
function addTab(doc) {
  const tab = document.createElement('div');
  tab.className = 'tab';
  const name = document.createElement('button');
  name.className = 'name';
  name.role = 'tab';
  name.textContent = doc.name;
  name.title = doc.name;
  name.onclick = () => activate(doc);
  const close = document.createElement('button');
  close.className = 'close';
  close.append($('cross').content.cloneNode(true));
  close.title = 'Close (Ctrl+W)';
  close.ariaLabel = `Close ${doc.name}`;
  close.onclick = () => closeDoc(doc);
  tab.onauxclick = (e) => { if (e.button === 1) closeDoc(doc); };
  tab.append(name, close);
  doc.tab = tab;
  $('tabs').append(tab);
}

function activate(doc) {
  if (doc !== active) organizer.close();
  endDrag();
  if (active) {
    storeTyped();
    active.place = placeOf(active);
    if (active !== doc) for (const i of [...active.mounted.keys()]) unmount(active, i);
  }
  active = doc;
  for (const d of docs) {
    d.scroller.hidden = d !== doc;
    d.tab.classList.toggle('active', d === doc);
    d.tab.firstChild.ariaSelected = String(d === doc);
  }
  $('tabs').hidden = !docs.length;
  $('empty').hidden = !!docs.length;
  document.title = doc ? doc.title || doc.name : 'PDF View';
  $('page-count').textContent = doc ? `of ${doc.count}` : '';
  $('timing').textContent = doc?.timing ?? '';
  $('save').disabled = !doc?.changed;
  showBars();
  showContents();
  if (!doc) { $('page').value = ''; closeFind(); return; }
  layout(doc, doc.place?.shown);
  if (doc.place) {
    const { page, down, left } = doc.place;
    doc.scroller.scrollTop = doc.tops[page] + down * pageH(doc, page);
    doc.scroller.scrollLeft = left * doc.sheetW;
  }
  doc.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  doc.scroller.focus({ preventScroll: true });
  refresh();
  if (!$('find-bar').hidden) runFind(false);
}

// Where a tab is scrolled to, in terms that hold when its zoom changes.
function placeOf(d) {
  if (!d.count) return null;
  const top = d.scroller.scrollTop, page = pageAt(d, top);
  return { page, down: (top - d.tops[page]) / pageH(d, page), left: d.scroller.scrollLeft / d.sheetW, shown: pageAt(d, top + GAP + 1) };
}

function closeDoc(doc) {
  if (!docs.includes(doc)) return;
  if (doc === active) storeTyped();
  if (doc.saving) { doc.saving.then(() => closeDoc(doc)); return; }
  if (!doc.changed) { dropDoc(doc); return; }
  if (document.querySelector('dialog[open]')) return;
  activate(doc);
  askToSave(doc, true);
}

function dropDoc(doc) {
  const i = docs.indexOf(doc);
  if (i < 0) return;
  if (doc === active) organizer.close();
  for (const p of [...doc.mounted.keys()]) unmount(doc, p);
  docs.splice(i, 1);
  doc.tab.remove();
  doc.scroller.remove();
  engine('close', { id: doc.id }).catch(() => {});
  watchChanges();
  if (doc === active) { active = null; activate(docs[i] ?? docs[i - 1] ?? null); }
}

// ---------- layout: only pages near the visible area exist in the window ----------
const pageW = (d, i) => d.sizes[i * 2] * PX_PER_PT * d.zoom;
const pageH = (d, i) => d.sizes[i * 2 + 1] * PX_PER_PT * d.zoom;
const snap = (v) => Math.round(v * devicePixelRatio) / devicePixelRatio;

function pageAt(d, y) {
  let lo = 0, hi = d.count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (d.tops[mid] <= y) lo = mid; else hi = mid - 1;
  }
  return lo;
}

// For fitting a whole page, `shown` is the page to fit, if it isn't the one in view.
function fitZoom(d, fit, shown) {
  const boxW = d.scroller.clientWidth - GAP * 2, boxH = d.scroller.clientHeight - GAP * 2;
  let zoom;
  if (fit === 'page') {
    const cur = shown ?? pageAt(d, d.scroller.scrollTop + GAP + 1);
    zoom = Math.min(boxW / (d.sizes[cur * 2] * PX_PER_PT), boxH / (d.sizes[cur * 2 + 1] * PX_PER_PT));
  } else {
    let widest = 0;
    for (let i = 0; i < d.count; i++) widest = Math.max(widest, d.sizes[i * 2]);
    zoom = boxW / (widest * PX_PER_PT);
  }
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

function layout(d, shown) {
  if (!d.count) return;
  const boxW = d.scroller.clientWidth - GAP * 2;
  if (d.fit) d.zoom = fitZoom(d, d.fit, shown);
  let y = GAP, widest = 0;
  for (let i = 0; i < d.count; i++) {
    d.tops[i] = y;
    y += pageH(d, i) + GAP;
    widest = Math.max(widest, pageW(d, i));
  }
  d.sheet.style.height = `${y}px`;
  d.sheet.style.width = `${Math.max(boxW + GAP * 2, widest + GAP * 2)}px`;
  d.sheetW = Math.max(boxW + GAP * 2, widest + GAP * 2);
  d.sheet.style.setProperty('--pt', PX_PER_PT * d.zoom);
  for (const [i, p] of d.mounted) place(d, i, p);
  if (d === active) placeGrips();
  $('zoom-label').textContent = `${Math.round(d.zoom * 100)}%`;
}

function place(d, i, p) {
  p.div.style.left = `${snap((d.sheetW - pageW(d, i)) / 2)}px`;
  p.div.style.top = `${snap(d.tops[i])}px`;
  p.div.style.width = `${snap(pageW(d, i))}px`;
  p.div.style.height = `${snap(pageH(d, i))}px`;
}

function unmount(d, i) {
  const p = d.mounted.get(i);
  adding.leave(d, i);
  p.div.remove();
  if (p.canvas) p.canvas.width = p.canvas.height = 0; // release memory now
  d.mounted.delete(i);
}

function refresh() {
  const d = active;
  if (!d?.count || organizer.isOpen()) return;
  const top = d.scroller.scrollTop, h = d.scroller.clientHeight;
  const from = pageAt(d, top - h), to = pageAt(d, top + h * 2);
  for (const [i, { div }] of [...d.mounted]) if ((i < from - 1 || i > to + 1) && !div.contains(document.activeElement)) unmount(d, i);
  for (let i = from; i <= to; i++) {
    if (d.mounted.has(i)) continue;
    const div = document.createElement('div');
    div.className = 'page';
    const p = { div, canvas: null, key: '' };
    d.mounted.set(i, p);
    place(d, i, p);
    // In the order of the pages, for going from field to field with the keyboard.
    const after = Math.min(...[...d.mounted.keys()].filter((k) => k > i));
    d.sheet.insertBefore(div, d.mounted.get(after)?.div ?? null);
    drawMarks(i);
    drawSelection(d, i);
  }
  if (document.activeElement !== $('page')) $('page').value = pageAt(d, top + h / 3) + 1;
  markSection();
  pump();
}

// ---------- drawing: one page at a time, nearest to the middle of the window first ----------
let drawing = false;
let settleTimer = 0;

function target(d, i) {
  let w = Math.max(1, Math.round(snap(pageW(d, i)) * devicePixelRatio));
  let h = Math.max(1, Math.round(snap(pageH(d, i)) * devicePixelRatio));
  const over = Math.sqrt((w * h) / MAX_PIXELS);
  if (over > 1) { w = Math.max(1, Math.floor(w / over)); h = Math.max(1, Math.floor(h / over)); }
  if (d.adding) return { w, h, options: null, bare: true, key: `${w}x${h}:bare` };
  const options = d.clean && !d.clean.showOriginal ? { mode: d.clean.mode, strength: d.clean.strength } : null;
  const key = `${w}x${h}:${d.redraw.all}:${d.redraw.pages.get(i) ?? 0}${options ? `:${options.mode}:${options.strength}` : ''}`;
  return { w, h, options, key };
}

const distance = (d, i, y) => Math.max(d.tops[i] - y, y - d.tops[i] - pageH(d, i), 0);

async function pump() {
  if (drawing || settleTimer) return;
  drawing = true;
  try {
    for (;;) {
      const d = active;
      if (!d || settleTimer || organizer.isOpen()) break;
      const middle = d.scroller.scrollTop + d.scroller.clientHeight / 2;
      let best = -1, bestDist = Infinity;
      for (const [i, p] of d.mounted) {
        if (p.key === target(d, i).key || p.failed) continue;
        const dist = distance(d, i, middle);
        if (dist < bestDist) { best = i; bestDist = dist; }
      }
      if (best < 0) {
        for (const i of d.mounted.keys()) {
          if (d.isForm) loadFields(d, i);
          if (d.adding) adding.load(d, i);
        }
        // Links, and text for selecting, a page at a time, so a page to draw never waits long.
        let next = null, nextDist = Infinity;
        for (const [i, p] of d.mounted) {
          if (p.linkJob && p.textJob) continue;
          const dist = distance(d, i, middle);
          if (dist < nextDist) { next = i; nextDist = dist; }
        }
        if (next === null) break;
        await Promise.all([loadLinks(d, next), loadText(d, next)]);
        continue;
      }
      const p = d.mounted.get(best);
      const t = target(d, best), stored = p.div.querySelectorAll('.stored');
      let bitmap;
      try {
        const args = { id: d.id, index: best, width: t.w, height: t.h };
        bitmap = t.options
          ? await engine('cleanPreview', { ...args, dpi: (t.w / d.sizes[best * 2]) * 72, options: t.options })
          : await engine('render', { ...args, bare: t.bare });
      }
      catch (e) { p.failed = true; if (docs.includes(d)) notice(`${d.name}: ${e.message}`); continue; }
      if (!bitmap) continue;
      if (d.mounted.get(best) !== p) { bitmap.close(); continue; }
      if (!p.canvas) { p.canvas = document.createElement('canvas'); p.div.append(p.canvas); }
      p.canvas.width = t.w;
      p.canvas.height = t.h;
      p.canvas.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
      p.key = t.key;
      if (!t.bare) adding.drawn(d, best);
      for (const el of stored) el.classList.remove('typed', 'stored');
      if (!d.timing) {
        d.timing = `Opened in ${Math.round(performance.now() - d.startedAt)} ms`;
        if (d === active) $('timing').textContent = d.timing;
      }
    }
  } finally { drawing = false; }
}

// ---------- zoom ----------
function setZoom(zoom, fit = null, anchorX, anchorY) {
  const d = active;
  if (!d?.count) return;
  const s = d.scroller;
  anchorX ??= s.clientWidth / 2;
  anchorY ??= fit ? 0 : s.clientHeight / 2;
  const y = s.scrollTop + anchorY;
  const i = pageAt(d, y);
  const fy = (y - d.tops[i]) / pageH(d, i);
  const fx = (s.scrollLeft + anchorX - (d.sheetW - pageW(d, i)) / 2) / pageW(d, i);
  d.fit = fit;
  if (!fit) d.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  // Hold redraws until zooming pauses; the current image is stretched meanwhile.
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => { settleTimer = 0; refresh(); }, 90);
  layout(d);
  s.scrollTop = d.tops[i] + fy * pageH(d, i) - anchorY;
  s.scrollLeft = (d.sheetW - pageW(d, i)) / 2 + fx * pageW(d, i) - anchorX;
  refresh();
}
const STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6];
const zoomIn = () => active && !organizer.isOpen() && setZoom(STEPS.find((z) => z > active.zoom + 0.005) ?? MAX_ZOOM);
const zoomOut = () => active && !organizer.isOpen() && setZoom(STEPS.findLast((z) => z < active.zoom - 0.005) ?? MIN_ZOOM);

view.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  if (!active) return;
  const box = active.scroller.getBoundingClientRect();
  setZoom(active.zoom * Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.002), null, e.clientX - box.left, e.clientY - box.top);
}, { passive: false });

// ---------- touch ----------
// The browser scrolls with one finger. Two fingers zoom, and so does tapping twice. Holding
// a finger on a word selects it, with grips to select more.
let pointer = 'mouse', pinch = null, hold = null, menuShownAt = 0;
addEventListener('pointerdown', (e) => {
  pointer = e.pointerType;
  if ($('text-menu').popover === 'manual' && !$('text-menu').contains(e.target)) $('text-menu').hidePopover();
}, true);

const spread = ([a, b]) => ({
  x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, size: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
});

view.addEventListener('touchstart', (e) => {
  pointer = 'touch'; // on Android, a pen is used like a finger
  endHold();
  if (!active?.count || e.target.closest('.end')) return;
  if (e.touches.length === 2) {
    e.preventDefault();
    pinch = { ...spread(e.touches), zoom: active.zoom, from: spread(e.touches).size };
  } else if (e.touches.length === 1 && !e.target.closest('.fields, .adding .stamps')) {
    const { clientX: x, clientY: y } = e.touches[0];
    const held = hold = { x, y };
    hold.timer = setTimeout(async () => {
      const { page, text } = textAt(x, y);
      if (!text && active.mounted.has(page)) await loadText(active, page);
      if (hold === held) hold.done = selectWord(x, y); // still held
    }, 450);
  }
}, { passive: false });

view.addEventListener('touchmove', (e) => {
  if (hold && Math.hypot(e.touches[0].clientX - hold.x, e.touches[0].clientY - hold.y) > 10) endHold();
  if (!pinch || e.touches.length !== 2 || !active) return;
  e.preventDefault();
  const now = spread(e.touches), s = active.scroller, box = s.getBoundingClientRect();
  setZoom(pinch.zoom * now.size / pinch.from, null, pinch.x - box.left, pinch.y - box.top);
  s.scrollBy(pinch.x - now.x, pinch.y - now.y);
  Object.assign(pinch, { x: now.x, y: now.y });
}, { passive: false });

function endTouch(e) {
  const { x, y, done } = hold ?? {}, was = hold && active?.count && e.type === 'touchend' && e.cancelable;
  endHold();
  if (was) {
    e.preventDefault(); // no mouse events for this: browsers don't always send them
    if (!done) tapPage(x, y);
  }
  if (!pinch || e.touches.length > 1) return;
  pinch = null;
  if (!active?.count) return;
  // Close to the width of the page, or smaller than a whole page, it settles there.
  const width = fitZoom(active, 'width');
  if (Math.abs(active.zoom / width - 1) < 0.06) setZoom(0, 'width');
  else if (active.zoom < Math.min(width, fitZoom(active, 'page'))) setZoom(0, width < fitZoom(active, 'page') * 1.06 ? 'width' : 'page');
}
view.addEventListener('touchend', endTouch, { passive: false });
view.addEventListener('touchcancel', endTouch);

function endHold() {
  clearTimeout(hold?.timer);
  hold = null;
}

// The text at a point, or close to it, as fingers aren't exact. Null if there is none.
function textNear(x, y) {
  for (const [dx, dy] of [[0, 0], [0, -8], [0, 8], [-8, 0], [8, 0]]) {
    const near = textAt(x + dx, y + dy);
    if (near.at?.on) return near;
  }
  return null;
}

// Selects the word at a point. Returns whether there is one.
function selectWord(x, y) {
  const near = textNear(x, y);
  if (!near) return false;
  const [from, to] = unitAt(near.text, near.at, 2);
  setSelection(active, { page: near.page, i: from }, { page: near.page, i: to }, true);
  showTouchMenu();
  return !!active.selection;
}

// A tap on the selection brings its menu back.
let lastTap = null;
function tapPage(x, y) {
  const d = active, box = d.scroller.getBoundingClientRect(), s = d.selection, now = performance.now();
  const twice = lastTap && now - lastTap.now < 350 && Math.hypot(x - lastTap.x, y - lastTap.y) < 40;
  lastTap = twice ? null : { x, y, now };
  d.scroller.focus({ preventScroll: true });
  if (twice) {
    const width = fitZoom(d, 'width');
    if (d.zoom < width * 1.5) setZoom(width * 2, null, x - box.left, y - box.top); else setZoom(0, 'width', x - box.left, y - box.top);
    return;
  }
  const link = !s && linkNear(x, y);
  if (link) {
    lastTap = null;
    link.click();
    return;
  }
  const near = s?.grips && textNear(x, y), here = near && { page: near.page, i: near.at.char };
  if (near && !before(here, s.from) && before(here, s.to)) showTouchMenu(); else setSelection(d, null);
}

// The grips stay in the window while one is dragged, so they aren't part of a page.
const grips = ['from', 'to'].map((end) => {
  const grip = document.createElement('div');
  grip.className = `end ${end}`;
  grip.hidden = true;
  grip.addEventListener('pointerdown', (e) => {
    const d = active, s = d?.selection;
    if (!s || drag) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const other = end === 'from' ? s.to : s.from, box = grip.getBoundingClientRect();
    // The finger is below the letters it selects.
    drag = { doc: d, clicks: 1, grips: true, from: other, to: other, dx: e.clientX - (box.left + box.width / 2), dy: e.clientY - box.top + grip.up };
    drag.x = e.clientX - drag.dx;
    drag.y = e.clientY - drag.dy;
  });
  grip.addEventListener('pointermove', (e) => { if (drag?.grips) moveDragTo(e.clientX - drag.dx, e.clientY - drag.dy); });
  for (const type of ['pointerup', 'pointercancel']) {
    grip.addEventListener(type, () => {
      if (!drag?.grips) return;
      endDrag();
      showTouchMenu();
    });
  }
  return grip;
});

function placeGrips() {
  const d = active, s = d?.selection;
  grips.forEach((grip, n) => {
    const spot = s?.grips && gripSpot(d, n);
    if (!spot) { if (!drag?.grips || !s) grip.hidden = true; return; }
    grip.hidden = false;
    grip.up = spot.up;
    grip.classList.toggle('flip', spot.dir === 2);
    grip.style.left = `${spot.x}px`;
    grip.style.top = `${spot.y}px`;
    if (grip.parentNode !== d.sheet) d.sheet.append(grip);
  });
}

// Where the first or last line of the selection begins or ends, within the sheet.
function gripSpot(d, n) {
  const { from, to } = d.selection, { page } = n ? to : from, text = d.mounted.get(page)?.text;
  const spot = text && ends(text, page === from.page ? from.i : 0, page === to.page ? to.i : ALL)?.[n];
  if (!spot) return null;
  const { x, y, up, height, dir } = spot, scale = PX_PER_PT * d.zoom;
  return { x: (d.sheetW - pageW(d, page)) / 2 + x * scale, y: d.tops[page] + y * scale, up: up * scale, height: height * scale, dir };
}

// Above the selection if there is room, or else below it.
function showTouchMenu() {
  const d = active, first = d?.selection && gripSpot(d, 0), last = d?.selection && gripSpot(d, 1);
  if (!d?.selection) return;
  const box = d.scroller.getBoundingClientRect(), menu = $('text-menu');
  const top = first ? box.top + first.y - first.height - d.scroller.scrollTop : box.top;
  const bottom = last ? box.top + last.y - d.scroller.scrollTop : box.bottom;
  menuShownAt = d.scroller.scrollTop;
  $('menu-copy').disabled = false;
  if (!menu.matches(':popover-open')) {
    menu.popover = 'manual'; // otherwise the browser closes it at the end of the tap that opened it
    menu.showPopover();
    watchBack('menu', true, () => menu.hidePopover());
  }
  const x = box.left + (first ? first.x - d.scroller.scrollLeft : box.width / 2);
  const y = top - menu.offsetHeight - 10 > box.top ? top - menu.offsetHeight - 10 : bottom + 44;
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
}

// The phone's Back button closes what is open, instead of leaving the app.
const watchers = {};
function watchBack(name, open, close) {
  if (!isTouch || !window.CloseWatcher || open === !!watchers[name]) return;
  if (!open) { watchers[name].destroy(); delete watchers[name]; return; }
  watchers[name] = new CloseWatcher();
  watchers[name].onclose = () => { delete watchers[name]; close(); };
}

new ResizeObserver(() => {
  const d = active;
  if (!d?.count) return;
  if (d.fit) setZoom(0, d.fit); else { layout(d); refresh(); }
}).observe(view);

function goToPage(n) {
  if (!active?.count) return;
  const i = Math.min(active.count, Math.max(1, n)) - 1;
  active.scroller.scrollTop = active.tops[i] - GAP;
  active.scroller.scrollLeft = active.scroller.scrollLeft;
  refresh();
}

// ---------- contents: the file's bookmarks, or else its headings ----------
// Looked up when the panel is first opened, and kept as doc.contents: { items, status }.
// An item with subheadings has `more`, and `open` while they show.
const SHORT_LIST = 20;
let contentsOpen = false, listed = null, rows = []; // the contents in the panel, and their elements

function openContents(open) {
  contentsOpen = open;
  if (!contentsOpen && $('contents-panel').contains(document.activeElement)) active?.scroller.focus({ preventScroll: true });
  showContents();
}

// Fills the panel for the file on show.
function showContents() {
  const d = active, open = (contentsOpen &&= !!d) && !organizer.isOpen();
  $('contents').ariaExpanded = String(open);
  $('contents-panel').hidden = !open;
  $('contents-shade').hidden = !open || !isNarrow.matches;
  watchBack('contents', open && isNarrow.matches, () => openContents(false));
  if (!open) return;
  if (!d.contents) findContents(d);
  $('contents-status').textContent = d.contents.status;
  if (listed === d.contents.items) { markSection(); return; }
  listed = d.contents.items;
  rows = listed.map((item) => {
    const row = $('contents-row').content.firstElementChild.cloneNode(true), [name, fold] = row.children;
    const leads = item.page !== null;
    row.style.setProperty('--level', item.level);
    row.hidden = !isShown(item);
    name.textContent = item.title;
    name.classList.toggle('nowhere', !leads);
    name.disabled = !leads && !item.more;
    if (leads) name.title = `Page ${item.page + 1}`;
    name.onclick = (e) => { if (leads) goToSection(item, e.detail > 0); else foldSection(item); };
    if (item.more) {
      fold.hidden = false;
      fold.ariaLabel = `Subheadings of ${item.title}`;
      name.ariaExpanded = fold.ariaExpanded = String(item.open);
      fold.onmousedown = (e) => e.preventDefault(); // the keys stay with the page
      fold.onclick = () => foldSection(item);
    }
    return row;
  });
  $('contents-list').classList.toggle('nested', listed.some((item) => item.more));
  $('contents-list').replaceChildren(...rows);
  $('contents-list').scrollTop = 0;
  markSection();
}

// Finds which items belong under which. A long list starts with only its top level showing,
// or the first level that has more than one item, as the title is often above everything else.
function nest(items) {
  const above = [];
  for (const item of items) {
    while (above.length && above.at(-1).level >= item.level) above.pop();
    item.parent = above.at(-1) ?? null;
    item.more = false;
    item.open = items.length <= SHORT_LIST;
    if (item.parent) item.parent.more = true;
    above.push(item);
  }
  for (let at = null; ;) {
    const inside = items.filter((item) => item.parent === at);
    if (inside.length !== 1) return items;
    [at] = inside;
    at.open = true;
  }
}

const isShown = ({ parent }) => !parent || (parent.open && isShown(parent));

// Shows or hides the subheadings of an item.
function foldSection(item) {
  const at = listed.indexOf(item), [name, fold] = rows[at].children;
  item.open = !item.open;
  name.ariaExpanded = fold.ariaExpanded = String(item.open);
  for (let i = at + 1; i < listed.length && listed[i].level > item.level; i++) {
    if (rows[i].contains(document.activeElement)) name.focus();
    rows[i].hidden = !isShown(listed[i]);
  }
  markSection(false);
}

async function findContents(d) {
  const c = d.contents = { items: [], status: 'Looking for headings…' };
  const show = (status) => { c.status = status; if (d === active) showContents(); };
  try {
    const own = await engine('bookmarks', { id: d.id });
    if (!own || d.contents !== c) return; // closed, or its pages changed
    const marks = dropTitle(own, d.title); // the title only shows if there is nothing else
    c.items = nest(marks.length ? marks : own);
    const useful = marks.filter((item) => item.page !== null).length;
    if (useful > 1) { show(''); return; }
    // None, ones that don't lead anywhere, or a single one, such as the file's name.
    let r;
    for (let from = 0; !r?.items; from = r.next) {
      r = await engine('headings', { id: d.id, from });
      if (!r || d.contents !== c) return;
      if (!r.items) show(`Looking for headings… ${Math.floor((r.next / d.count) * 100)}%`);
    }
    const headings = dropTitle(r.items, d.title);
    if (own.length && headings.length <= useful) { show(''); return; }
    c.items = nest(headings.length ? headings : r.items);
    show(!r.items.length ? (r.chars ? 'No bookmarks or headings found.' : "This file has no text to find headings in. It's probably a scan.")
      : r.guessed ? 'These headings were found by how they look, so some may be missing or wrong.' : '');
  } catch (e) { show(`Could not read the contents: ${e.message}`); }
}

const sectionTop = (d, { page, y }) => d.tops[page] + y * pageH(d, page);

function goToSection(item, clicked) {
  const d = active, s = d.scroller;
  s.scrollTop = sectionTop(d, item) - GAP;
  // Near the end, the page can't scroll far enough to tell which section was picked.
  if (d.contents?.items.includes(item)) d.contents.picked = { item, top: s.scrollTop };
  if (isNarrow.matches) openContents(false);
  if (clicked || isNarrow.matches) s.focus({ preventScroll: true });
  refresh();
}

// Highlights the section at the top of the window, or the one it is folded into.
function markSection(reveal = true) {
  const d = active, c = d?.contents;
  if ($('contents-panel').hidden || !c || listed !== c.items) return;
  const line = d.scroller.scrollTop + d.scroller.clientHeight / 4;
  let current = -1, best = -Infinity;
  if (c.picked && c.picked.top === d.scroller.scrollTop) current = c.items.indexOf(c.picked.item);
  else {
    c.picked = null;
    c.items.forEach((item, i) => {
      if (item.page === null) return;
      const top = sectionTop(d, item);
      if (top <= line && top >= best) { best = top; current = i; }
    });
  }
  let shown = c.items[current];
  for (let up = shown?.parent; up; up = up.parent) if (!up.open) shown = up;
  const name = rows[c.items.indexOf(shown)]?.firstElementChild ?? null, before = $('contents-list').querySelector('[aria-current]');
  if (before === name) return;
  before?.removeAttribute('aria-current');
  name?.setAttribute('aria-current', 'true');
  if (reveal) name?.scrollIntoView({ block: 'nearest' });
}

$('contents').onclick = () => openContents(!contentsOpen);
$('contents-close').onclick = $('contents-shade').onclick = () => { openContents(false); active?.scroller.focus({ preventScroll: true }); };
$('contents-list').onkeydown = (e) => {
  const at = rows.indexOf(e.target.closest('li')), item = listed[at];
  if (!item || !/^Arrow/.test(e.key) || e.ctrlKey || e.altKey) return;
  e.preventDefault();
  if (item.more && e.key === (item.open ? 'ArrowLeft' : 'ArrowRight')) { foldSection(item); return; }
  if (e.key === 'ArrowLeft') { rows[listed.indexOf(item.parent)]?.firstElementChild.focus(); return; }
  if (e.key === 'ArrowRight' && !item.more) return;
  const step = e.key === 'ArrowUp' ? -1 : 1;
  let to = at + step;
  while (rows[to] && (rows[to].hidden || rows[to].firstElementChild.disabled)) to += step;
  if (e.key === 'ArrowRight' && !(listed[to]?.level > item.level)) return; // none of them lead anywhere
  rows[to]?.firstElementChild.focus();
};
isNarrow.addEventListener('change', showContents);

// ---------- links ----------
// Links to a page have a `to`. Clicking doesn't get in the way of selecting text: that starts on
// a link as anywhere else, and then the link isn't followed. doc.trail is where links were
// followed from, for going back.
const WEBSITES = ['https:', 'http:', 'mailto:']; // a file could also ask to open programs or run scripts

function addressOf(url) {
  try {
    const { protocol, href } = new URL(/^www\./i.test(url) ? `http://${url}` : url);
    return WEBSITES.includes(protocol) ? href : null;
  } catch { return null; }
}

function loadLinks(d, i) {
  const p = d.mounted.get(i);
  p.linkJob ??= engine('links', { id: d.id, index: i }).then((items) => {
    if (!items?.length || d.mounted.get(i) !== p) return;
    const layer = document.createElement('div');
    layer.className = 'links';
    for (const { boxes, url, page, y } of items) {
      const address = url && addressOf(url);
      if (url && !address) continue;
      boxes.forEach(([left, top, w, h], n) => {
        const link = document.createElement('a');
        if (address) Object.assign(link, { href: address, target: '_blank', rel: 'noopener noreferrer', title: address });
        else Object.assign(link, { to: { page, y }, role: 'link', tabIndex: 0, title: `Page ${page + 1}` });
        if (n || d.isForm) link.tabIndex = -1; // Tab goes to a link once, and in a form to its fields
        link.ariaLabel = link.title;
        Object.assign(link.style, { left: `${left * 100}%`, top: `${top * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
        layer.append(link);
      });
    }
    layer.onclick = (e) => {
      const link = e.target.closest('a');
      if (!link) return;
      if (link.to || d.selection || e.detail > 1) e.preventDefault(); // the second click of two is for selecting
      if (link.to && !d.selection && e.detail < 2) followLink(d, link.to);
    };
    layer.onkeydown = (e) => { if (e.key === 'Enter' && e.target.to) followLink(d, e.target.to); };
    if (layer.children.length) p.div.insertBefore(layer, p.fields ?? null); // fields lie on top
  }).catch(() => {}); // a damaged page has already been reported
  return p.linkJob;
}

function followLink(d, to) {
  (d.trail ??= []).push(placeOf(d));
  goToSection(to, true);
}

// Alt+Left. Returns whether there was somewhere to go back to.
function goBack() {
  const d = active, at = d?.trail?.pop();
  if (!at) return false;
  d.scroller.scrollTop = d.tops[at.page] + at.down * pageH(d, at.page);
  d.scroller.scrollLeft = at.left * d.sheetW;
  refresh();
  return true;
}

// The link at a point, or close to it, as fingers aren't exact.
function linkNear(x, y) {
  for (const [dx, dy] of [[0, 0], [0, -8], [0, 8], [-8, 0], [8, 0]]) {
    const link = document.elementFromPoint(x + dx, y + dy)?.closest('.links a');
    if (link) return link;
  }
  return null;
}

// ---------- finding text ----------
// pages maps a page index to { spans, rects }; rects are looked up when first needed.
// at is the current match: { page, n }.
let find = null, findTimer = 0;

function openFind() {
  if (!active) return;
  $('find-bar').hidden = false;
  $('find').ariaPressed = 'true';
  watchBack('find', true, closeFind);
  $('find-text').focus();
  $('find-text').select();
  if ($('find-text').value && find?.doc !== active) runFind(false);
}

function closeFind() {
  clearTimeout(findTimer);
  findTimer = 0;
  find = null;
  $('find-bar').hidden = true;
  watchBack('find', false);
  $('find').ariaPressed = 'false';
  clearMarks();
  active?.scroller.focus({ preventScroll: true });
}

function visiblePage() {
  return pageAt(active, active.scroller.scrollTop + active.scroller.clientHeight / 3);
}

async function runFind(jump) {
  clearTimeout(findTimer);
  findTimer = 0; // set only while a search is about to start
  const doc = active, query = $('find-text').value;
  const start = find?.doc === doc && find.at ? find.at.page : doc?.count ? visiblePage() : 0;
  find = null;
  clearMarks();
  $('find-status').textContent = '';
  if (!doc || !query.trim()) return;
  const f = find = { doc, pages: new Map(), total: 0, chars: 0, done: false, at: null };
  try {
    // From the page in view to the end, then the pages before it.
    for (const [first, to] of [[start, doc.count], [0, start]]) {
      for (let from = first; from < to;) {
        const r = await engine('search', { id: doc.id, query, from, to });
        if (find !== f) return;
        from = r.next;
        f.chars += r.chars;
        for (const [page, spans] of r.found) {
          f.pages.set(page, { spans, rects: null });
          f.total += spans.length / 2;
          drawMarks(page);
        }
        if (jump && !f.at && r.found.length) goToMatch(f, { page: r.found[0][0], n: 0 });
        showFindStatus();
      }
    }
    f.done = true;
    showFindStatus();
  } catch (e) {
    if (find === f) $('find-status').textContent = `Search failed: ${e.message}`;
  }
}

function showFindStatus() {
  const f = find;
  let text;
  if (!f.total) text = !f.done ? 'Searching…' : f.chars ? 'No matches' : "This file has no text to search. It's probably a scan.";
  else {
    text = f.total === 1 ? '1 match' : `${f.total.toLocaleString()} matches`;
    if (f.at) {
      let n = f.at.n + 1;
      for (const [page, { spans }] of f.pages) if (page < f.at.page) n += spans.length / 2;
      text = `${n.toLocaleString()} of ${f.total.toLocaleString()}`;
    }
    if (!f.done) text += '…';
  }
  $('find-status').textContent = text;
}

function stepFind(direction) {
  const f = find;
  if (!f || f.doc !== active) { runFind(true); return; }
  if (!f.total) return;
  const pages = [...f.pages.keys()].sort((a, b) => a - b);
  const count = (page) => f.pages.get(page).spans.length / 2;
  let to;
  if (!f.at) {
    const here = visiblePage();
    const page = direction > 0 ? pages.find((p) => p >= here) ?? pages[0] : pages.findLast((p) => p <= here) ?? pages.at(-1);
    to = { page, n: direction > 0 ? 0 : count(page) - 1 };
  } else {
    to = { page: f.at.page, n: f.at.n + direction };
    if (to.n < 0 || to.n >= count(to.page)) {
      to.page = pages.at((pages.indexOf(to.page) + direction) % pages.length);
      to.n = direction > 0 ? 0 : count(to.page) - 1;
    }
  }
  goToMatch(f, to);
}

async function matchRects(f, page) {
  const p = f.pages.get(page);
  p.rects ??= engine('locate', { id: f.doc.id, index: page, spans: p.spans }).then((r) => r ?? [], () => []);
  return p.rects;
}

async function goToMatch(f, to) {
  const before = f.at;
  f.at = to;
  showFindStatus();
  const rect = (await matchRects(f, to.page))[to.n]?.[0];
  if (find !== f || f.at !== to || active !== f.doc) return;
  const d = f.doc, s = d.scroller;
  const [x, y, w, h] = rect ?? [0, 0, 0, 0];
  const top = d.tops[to.page] + y * pageH(d, to.page), bottom = top + h * pageH(d, to.page);
  const left = (d.sheetW - pageW(d, to.page)) / 2 + x * pageW(d, to.page), right = left + w * pageW(d, to.page);
  if (top < s.scrollTop + 20 || bottom > s.scrollTop + s.clientHeight - 20) s.scrollTop = top - s.clientHeight / 3;
  if (left < s.scrollLeft + 20 || right > s.scrollLeft + s.clientWidth - 20) s.scrollLeft = left - s.clientWidth / 3;
  refresh();
  if (before) drawMarks(before.page);
  drawMarks(to.page);
}

function clearMarks() {
  for (const el of document.querySelectorAll('.marks')) el.remove();
}

async function drawMarks(page) {
  const f = find, d = active;
  if (!f || f.doc !== d || !f.pages.has(page)) return;
  const p = d.mounted.get(page);
  if (!p) return;
  const rects = await matchRects(f, page);
  if (find !== f || d.mounted.get(page) !== p) return;
  const layer = document.createElement('div');
  layer.className = 'marks';
  rects.forEach((match, n) => {
    for (const [x, y, w, h] of match) {
      const mark = document.createElement('div');
      if (f.at?.page === page && f.at.n === n) mark.className = 'current';
      Object.assign(mark.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
      layer.append(mark);
    }
  });
  p.div.querySelector('.marks')?.remove();
  p.div.append(layer);
}

$('find').onclick = () => ($('find-bar').hidden ? openFind() : closeFind());
$('find-close').onclick = closeFind;
$('find-next').onclick = () => stepFind(1);
$('find-prev').onclick = () => stepFind(-1);
$('find-text').oninput = () => { clearTimeout(findTimer); findTimer = setTimeout(() => runFind(true), 150); };
$('find-text').onkeydown = (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  if (findTimer) runFind(true); else stepFind(e.shiftKey ? -1 : 1);
  if (isTouch) $('find-text').blur(); // puts the keyboard away
};

// ---------- selecting and copying text ----------
// doc.selection is { from, to }, two carets { page, i } in reading order. While the mouse
// is down, drag holds the ends of what was first clicked, so that stays selected.
let drag = null;
const ALL = Number.MAX_SAFE_INTEGER;
const before = (a, b) => a.page < b.page || (a.page === b.page && a.i < b.i);

function loadText(d, i) {
  const p = d.mounted.get(i);
  p.textJob ??= engine('characters', { id: d.id, index: i, width: d.sizes[i * 2], height: d.sizes[i * 2 + 1] }).then((r) => {
    p.text = arrange(r ?? { codes: [], boxes: [], dirs: [] });
    if (d.mounted.get(i) !== p) return;
    drawSelection(d, i);
    if (d === active) placeGrips();
    if (drag && d === active) dragSelection();
  }).catch(() => {}); // a damaged page has already been reported
  return p.textJob;
}

// The page under a point in the window, and the text nearest to it. Text is null until it is loaded.
function textAt(clientX, clientY) {
  const d = active, box = d.scroller.getBoundingClientRect();
  const y = clientY - box.top + d.scroller.scrollTop, x = clientX - box.left + d.scroller.scrollLeft;
  const page = pageAt(d, y), p = d.mounted.get(page), scale = PX_PER_PT * d.zoom;
  if (!p?.text) { if (p) loadText(d, page); return { page, text: null }; }
  return { page, text: p.text, at: hit(p.text, (x - (d.sheetW - pageW(d, page)) / 2) / scale, (y - d.tops[page]) / scale) };
}

function setSelection(d, from, to, withGrips = !!drag?.grips) {
  d.selection = from && before(from, to) ? { from, to, grips: withGrips } : null;
  for (const i of d.mounted.keys()) drawSelection(d, i);
  if (d === active) placeGrips();
}

function drawSelection(d, i) {
  const p = d.mounted.get(i), s = d.selection;
  const rects = s && p.text && i >= s.from.page && i <= s.to.page
    ? highlight(p.text, i === s.from.page ? s.from.i : 0, i === s.to.page ? s.to.i : ALL) : [];
  if (!rects.length) { p.selected?.remove(); p.selected = null; return; }
  if (!p.selected) {
    p.selected = document.createElement('div');
    p.selected.className = 'selected';
    p.div.append(p.selected);
  }
  const W = d.sizes[i * 2] / 100, H = d.sizes[i * 2 + 1] / 100;
  p.selected.replaceChildren(...rects.map(([x, y, w, h]) => {
    const part = document.createElement('div');
    Object.assign(part.style, { left: `${x / W}%`, top: `${y / H}%`, width: `${w / W}%`, height: `${h / H}%` });
    return part;
  }));
}

function startSelection(e) {
  const d = active, box = d.scroller.getBoundingClientRect();
  if (e.button || e.clientX >= box.left + d.scroller.clientWidth || e.clientY >= box.top + d.scroller.clientHeight) return; // a scrollbar
  if (pointer === 'touch' || e.target.closest('.fields, .adding .stamps')) return; // see tapPage
  e.preventDefault();
  getSelection().removeAllRanges();
  d.scroller.focus({ preventScroll: true });
  const { page, text, at } = textAt(e.clientX, e.clientY);
  if (e.shiftKey && d.anchor) {
    drag = { ...d.anchor, doc: d, clicks: 1, x: e.clientX, y: e.clientY }; // extends the last selection
  } else {
    // Double and triple clicks only count on the text itself.
    const clicks = at?.on ? Math.min(e.detail, 3) : 1;
    drag = { doc: d, clicks, x: e.clientX, y: e.clientY, from: null, to: null };
    setSelection(d, null);
    if (text) anchorDrag(page, text, at);
  }
  dragSelection();
  addEventListener('mousemove', moveDrag);
  addEventListener('mouseup', endDrag);
  addEventListener('blur', endDrag);
}

function anchorDrag(page, text, at) {
  const [from, to] = at ? unitAt(text, at, drag.clicks) : [0, 0];
  drag.from = { page, i: from };
  drag.to = { page, i: to };
  drag.doc.anchor = { from: drag.from, to: drag.to };
}

function moveDrag(e) {
  if (!(e.buttons & 1)) { endDrag(); return; } // released outside the window
  moveDragTo(e.clientX, e.clientY);
}

function moveDragTo(x, y) {
  drag.x = x;
  drag.y = y;
  dragSelection();
  if (!drag.timer) scrollDrag();
}

function dragSelection() {
  const { page, text, at } = textAt(drag.x, drag.y);
  if (!text) return; // runs again when the page's text arrives
  if (!drag.from) anchorDrag(page, text, at);
  const [start, end] = at ? unitAt(text, at, drag.clicks) : [0, 0];
  const from = { page, i: start }, to = { page, i: end };
  const [first, last] = [before(from, drag.from) ? from : drag.from, before(drag.to, to) ? to : drag.to];
  if (drag.grips && !before(first, last)) return; // at least one letter
  setSelection(drag.doc, first, last);
}

// Keeps scrolling while the mouse is held past the edge of the pages, or a finger near it.
function scrollDrag() {
  const s = drag.doc.scroller, box = s.getBoundingClientRect();
  const past = (v, lo, hi) => (v < lo ? v - lo : v > hi ? v - hi : 0);
  const near = drag.grips ? 32 : 0;
  const dx = past(drag.x, box.left, box.left + s.clientWidth), dy = past(drag.y, box.top + near, box.top + s.clientHeight - near * 2);
  drag.timer = dx || dy ? requestAnimationFrame(scrollDrag) : 0;
  const speed = (v) => Math.sign(v) * Math.min(60, Math.ceil(Math.abs(v) / 4));
  if (dx || dy) s.scrollBy(speed(dx), speed(dy));
}

function endDrag() {
  if (!drag) return;
  cancelAnimationFrame(drag.timer);
  drag = null;
  removeEventListener('mousemove', moveDrag);
  removeEventListener('mouseup', endDrag);
  removeEventListener('blur', endDrag);
}

function showTextCursor(e) {
  if (active) active.scroller.style.cursor = drag || active.adding ? '' : textAt(e.clientX, e.clientY).at?.on ? 'text' : '';
}

function selectAll() {
  if (active?.count) setSelection(active, { page: 0, i: 0 }, { page: active.count - 1, i: ALL }, pointer === 'touch');
}

async function readSelection(d) {
  const { from, to } = d.selection, texts = [];
  for (let next = from.page; next <= to.page;) {
    const r = await engine('copyText', { id: d.id, from, to, next });
    if (!r) throw new Error('the file was closed.');
    texts.push(...r.texts);
    next = r.next;
  }
  const text = texts.filter((t) => t).join('\r\n');
  if (!text) throw new Error("this file has no text. It's probably a scan.");
  return text;
}

async function copySelection() {
  if (!active?.selection) return;
  try {
    // The clipboard has to be claimed right away; the text may take a moment for a long file.
    const text = readSelection(active);
    const blob = text.then((t) => new Blob([t], { type: 'text/plain' }));
    blob.catch(() => {});
    await Promise.all([text, navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])]);
  } catch (e) { notice(`Nothing was copied: ${e.message}`); }
}

function openTextMenu(e) {
  if (e.target.closest('.fields, .editing')) return;
  e.preventDefault();
  if (pointer === 'touch') return; // see selectWord
  $('menu-copy').disabled = !active.selection;
  const menu = $('text-menu');
  menu.popover = 'auto';
  menu.showPopover();
  menu.style.left = `${Math.max(0, Math.min(e.clientX, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(0, Math.min(e.clientY, innerHeight - menu.offsetHeight - 4))}px`;
  menu.querySelector('button:enabled').focus();
}
$('text-menu').onkeydown = (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  [...$('text-menu').querySelectorAll('button:enabled')].find((b) => b !== document.activeElement)?.focus();
};
$('text-menu').addEventListener('toggle', (e) => { if (e.newState === 'closed') watchBack('menu', false); });
$('text-menu').oncontextmenu = (e) => e.preventDefault();
$('menu-copy').onclick = () => { $('text-menu').hidePopover(); copySelection(); };
$('menu-all').onclick = () => { $('text-menu').hidePopover(); selectAll(); if (pointer === 'touch') showTouchMenu(); };

// ---------- filling in forms ----------
// The fields are boxes over the page, made by forms.js. What is typed goes to the engine on
// leaving the field, and then the page is drawn again with it. Each box has its `place`, the
// document and page it belongs to, and `known`, what the engine has. doc.form is { pages,
// signed }: the pages that have fields. doc.edits counts the changes made to a file, and
// doc.changed tells whether some aren't saved.
const FIELDS = 'input, select, textarea';
const isTyped = (el) => el.type === 'text' || el.tagName === 'TEXTAREA';

function loadFields(d, i) {
  const p = d.mounted.get(i);
  if (p.fieldJob) return p.fieldJob;
  const job = p.fieldJob = engine('fields', { id: d.id, index: i }).then((items) => {
    if (!items?.length || p.fieldJob !== job || d.mounted.get(i) !== p) return;
    p.fields = document.createElement('div');
    p.fields.className = 'fields';
    for (const item of items) {
      if (!d.mayFill) {
        const el = makeLocked(item);
        el.onclick = () => offerUnlock(d, 'mayFill');
        p.fields.append(el);
        continue;
      }
      const [el, ...more] = makeField(item, d.sizes[i * 2], d.sizes[i * 2 + 1], `field-${d.id}`);
      el.place = { d, i };
      showField(el, item);
      el.known = JSON.stringify(readField(el));
      p.fields.append(el, ...more);
    }
    if (d.mayFill) {
      p.fields.oninput = ({ target: el }) => {
        if (!isTyped(el)) return;
        if (d.typing?.el !== el) d.typing = { el, changed: d.changed };
        setChanged(d, true);
      };
      p.fields.onchange = ({ target: el }) => storeField(el);
      p.fields.addEventListener('focusout', ({ target: el }) => storeField(el)); // also if it ends up as it was
      p.fields.addEventListener('focusin', ({ target: el }) => { if (isTouch && isTyped(el)) enlargeField(el, d); });
    }
    p.div.append(p.fields);
  }).catch(() => {}); // a damaged page has already been reported
  return job;
}

// Stores what is being typed, if anything.
function storeTyped() {
  const el = document.activeElement;
  if (el?.place) storeField(el);
  adding.store();
}

let warned = null, warning = ''; // the field the notice is about, and what it says

// Other news shouldn't take a warning away before it can be read.
const withWarning = (text) => (warned && !$('notice').hidden && $('notice-text').textContent.endsWith(warning) ? `${text}. ${warning}` : text);

// Stops a save if something typed didn't get into the file. The next one goes through, as
// the field shows what the file has by then.
function checkStored(d) {
  const { failed } = d;
  d.failed = null;
  if (failed) throw new Error(`something you filled in was not taken: ${failed} Check it, then save again.`);
}

async function storeField(el) {
  const { d, i } = el.place;
  let value = readField(el);
  const typed = value, now = JSON.stringify(value), { typing } = d;
  d.typing = null;
  if (now === el.known) {
    if (typing?.el === el) setChanged(d, typing.changed); // typed, and put back
    return;
  }
  el.known = now;
  // The browser turns the others off without a word.
  if (el.type === 'radio') for (const other of document.getElementsByName(el.name)) if (other !== el) other.known = 'false';
  if (typeof value === 'string') value = value.replace(/[\u{10000}-\u{10ffff}]/gu, '');
  el.classList.remove('stored');
  el.classList.add('typed');
  d.edits++;
  setChanged(d, true);
  try {
    const r = await engine('setField', { id: d.id, index: i, at: el.item.at, value });
    if (!r) return; // the file was closed
    d.failed = null;
    if (r.elsewhere) d.redraw.all++; else d.redraw.pages.set(i, (d.redraw.pages.get(i) ?? 0) + 1);
    if (el.known === now) el.classList.add('stored');
    warnAbout(el, typed, r);
    for (const j of r.elsewhere ? [...d.mounted.keys()] : [i]) updateFields(d, j);
    if (d === active) pump();
  } catch (e) {
    d.failed = e.message;
    notice(`${d.name}: ${e.message}`);
    if (el.known !== now) return; // changed again since
    el.classList.remove('typed');
    if (el === document.activeElement) el.blur();
    updateFields(d, i); // back to what the file has
  }
}

function warnAbout(el, typed, { value, cut }) {
  const { d } = el.place, isText = isTyped(el) && !el.item.options.some((o) => o.label === typed), missing = isText ? lettersMissing(value) : '';
  const refused = isTyped(el) ? [...new Set(typed.match(/[\u{10000}-\u{10ffff}]/gu))].join(' ') : '';
  let text = '';
  if (refused) text = `Forms can't hold these characters, so they were left out: ${refused}`;
  else if (isText && value.length < typed.length && typed.startsWith(value)) {
    text = value ? "This field doesn't take that much text, so the end was left out." : "This field didn't take that text.";
  } else if (cut && el.tagName === 'SELECT') text = "Not all you picked fits in this list. What doesn't fit won't print either.";
  else if (cut) text = "The text is too long for this field. The part you can't see won't print either.";
  else if (missing && !el.classList.contains('secret')) text = `PDF View can't draw these letters in a form, so they are left blank: ${missing}`;
  if (text) {
    warned = el;
    warning = text;
    notice(text);
    return;
  }
  if (warned === el) { warned = null; $('notice').hidden = true; }
  if (d.toldWorks || el.item.works || ![...d.mounted.values()].some((p) => [...p.fields?.children ?? []].some((x) => x.item?.works))) return;
  d.toldWorks = true;
  notice('This form can work out some of its fields, such as totals, but only in other programs. Here, fill those in yourself.');
}

// Shows what the engine has in the fields of a page, as one can change others.
async function updateFields(d, i) {
  const p = d.mounted.get(i);
  if (!p?.fields) return;
  const items = await engine('fields', { id: d.id, index: i }).catch(() => null);
  for (const el of items ? p.fields.children : []) {
    const item = items.find((x) => x.at === el.item?.at);
    const busy = el.matches('.typed:not(.stored)') || (el === document.activeElement && JSON.stringify(readField(el)) !== el.known);
    if (!item || busy) continue;
    showField(el, item);
    el.known = JSON.stringify(readField(el));
  }
}

const nextFields = (d, page, step) => (step > 0 ? d.form?.pages.find((k) => k > page) : d.form?.pages.findLast((k) => k < page));

// Goes to the first or last field from a page on. Returns whether there is one.
async function goToField(d, page, step) {
  const from = document.activeElement;
  for (; page !== undefined; page = nextFields(d, page, step)) {
    const items = await engine('fields', { id: d.id, index: page }).catch(() => null);
    if (d !== active) return true;
    if (!items?.length) { // only a signature or a button, so don't go there
      d.form.pages = d.form.pages.filter((k) => k !== page);
      continue;
    }
    if (!d.mounted.has(page)) {
      d.scroller.scrollTop = d.tops[page] - GAP;
      refresh();
    }
    await loadFields(d, page);
    if (d !== active) return true;
    const el = [...d.mounted.get(page)?.fields?.querySelectorAll(FIELDS) ?? []].at(step > 0 ? 0 : -1);
    if (!el) continue;
    if (document.activeElement === from || document.activeElement === document.body) { // not if another was clicked
      el.focus();
      if (el.type === 'text') el.select(); // as Tab does
    }
    return true;
  }
  return false;
}

view.addEventListener('keydown', (e) => {
  const el = e.target, d = active;
  if (!d?.isForm || d.adding || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
  const step = e.shiftKey ? -1 : 1;
  if (e.key === 'Tab' && el === d.scroller && step > 0) { // the first one in sight, not above it
    const page = nextFields(d, visiblePage() - 1, 1);
    if (page !== undefined && d.mayFill) { e.preventDefault(); goToField(d, page, 1); }
  }
  if (!el.place) return;
  if (e.key === 'Escape') { // forget what was typed
    if (isTyped(el) && el.known) {
      el.value = JSON.parse(el.known);
      storeField(el); // nothing to store, so it's as if nothing was typed
    }
    e.preventDefault();
    e.stopPropagation();
    d.scroller.focus({ preventScroll: true });
  } else if (e.key === 'Tab' || (e.key === 'Enter' && el.type === 'text')) {
    const all = [...el.parentNode.querySelectorAll(FIELDS)], at = all.indexOf(el);
    const others = (step > 0 ? all.slice(at + 1) : all.slice(0, at).reverse()).filter((x) => x.type !== 'radio' || x.name !== el.name);
    if (e.key === 'Tab' && others.length) return; // the browser does this
    const page = nextFields(d, el.place.i, step);
    if (e.key === 'Tab' && page === undefined) return;
    e.preventDefault();
    if (others.length) others[0].focus();
    else {
      // What is typed meanwhile is for the next field.
      let held = '';
      const hold = (event) => {
        if (!event.cancelable || event.data == null) return;
        event.preventDefault();
        held += event.data;
      };
      el.addEventListener('beforeinput', hold);
      goToField(d, page, step).finally(() => el.removeEventListener('beforeinput', hold)).then((isFound) => {
        if (held && document.activeElement.place && isTyped(document.activeElement)) document.execCommand('insertText', false, held);
        // After Tab, the next one leaves the form.
        if (!isFound && e.key === 'Enter' && document.activeElement === el) d.scroller.focus({ preventScroll: true });
      });
    }
  }
});

// On a phone, fields are too small to type in. The keyboard also takes up half the screen,
// so the page can't stay fitted to it.
function enlargeField(el, d) {
  const s = d.scroller;
  setZoom(d.zoom * Math.max(1, 16 / parseFloat(getComputedStyle(el).fontSize)));
  const box = s.getBoundingClientRect(), at = el.getBoundingClientRect();
  if (at.left < box.left || at.right > box.right) s.scrollLeft += at.left - box.left - 16;
  if (at.top < box.top || at.bottom > box.top + s.clientHeight * 0.4) s.scrollTop += at.top - box.top - s.clientHeight * 0.2;
}

// ---------- adding text, shapes and signatures ----------
const adding = makeAdding({
  $, view, engine, notice, setChanged, refresh, visiblePage, goToPage, watchBack, showBars, current: () => active,
  sizeOf: (d, i) => [d.sizes[i * 2], d.sizes[i * 2 + 1]], enlarge: (el, d) => { if (isTouch) enlargeField(el, d); },
});

function toggleAdding() {
  if (!active) return;
  organizer.close();
  if (active.adding) adding.close();
  else if (active.mayAdd) { storeTyped(); setSelection(active, null); adding.open(); } else offerUnlock(active, 'mayAdd');
}

const showSave = () => { $('save').hidden = !active?.isForm && !active?.canSave; };

// The bars that belong to the file on show, one at a time, and the buttons that work now.
const FOR_FILES = ['share', 'print', 'add', 'clean', 'pages', 'extract'];
const FOR_PAGES = ['contents', 'zoom-out', 'zoom-in', 'fit-width', 'fit-page', 'find', 'page']; // not while organizing them
function showBars() {
  for (const id of FOR_FILES) $(id).disabled = !active;
  for (const id of FOR_PAGES) $(id).disabled = !active || organizer.isOpen();
  $('pages').ariaPressed = String(organizer.isOpen());
  showSave();
  adding.showBar();
  showCleanBar();
}

// ---------- organizing pages ----------
const organizer = makeOrganizer({ $, engine, isTouch, watchBack, visiblePage, setPages, notice, current: () => active,
  onOpen: (d) => {
    storeTyped();
    adding.close();
    if (!$('find-bar').hidden) closeFind();
    setSelection(d, null);
    d.scroller.inert = true;
  },
  onOpened: () => { showBars(); showContents(); },
  onClose: (d, page) => {
    d.scroller.inert = false;
    showBars();
    showContents();
    if (d.form) engine('form', { id: d.id }).then((form) => { if (form) d.form = form; }).catch(() => {});
    if (page !== visiblePage()) goToPage(page + 1); else refresh();
    d.scroller.focus({ preventScroll: true });
  },
});

function toggleOrganizer() {
  if (!active?.count) return;
  if (organizer.isOpen()) organizer.close();
  else if (active.mayArrange) organizer.open(); else offerUnlock(active, 'mayArrange');
}

// Changes which pages a file has, as in pages.js. Whatever goes by page numbers starts anew.
function setPages(d, pages) {
  for (const i of [...d.mounted.keys()]) unmount(d, i);
  d.fileSizes ??= d.sizes; // of all pages, not turned
  d.turns ??= Array(d.count).fill(0);
  d.pages = pages;
  d.count = pages.length;
  d.sizes = new Float32Array(pages.flatMap(({ n, turn, straight }) => {
    const [w, h] = straight?.size ?? [d.fileSizes[n * 2], d.fileSizes[n * 2 + 1]];
    d.turns[straight?.place ?? n] = turn;
    return turn % 2 ? [h, w] : [w, h];
  }));
  d.tops = new Float64Array(d.count);
  engine('arrange', { id: d.id, order: pages.map(({ n, straight }) => straight?.place ?? n), turns: [...d.turns] }).catch((e) => {
    d.failed = e.message;
    notice(`${d.name}: ${e.message}`);
  });
  d.contents = d.anchor = null;
  d.undo = d.redo = d.trail = undefined; // the bar's Undo for what was added
  d.saidAlso = false;
  d.redraw = { all: d.redraw.all + 1, pages: new Map() };
  d.edits++;
  setChanged(d, true);
  layout(d);
  $('page-count').textContent = `of ${d.count}`;
}
$('pages').onclick = toggleOrganizer;

// ---------- saving a filled-in form or what was added ----------
// Saving can replace the file or make a new one, so the first time, a window asks. The tab
// then goes on with the file that was chosen, and saving again just saves.
let saving = null; // while the window is open: { doc, closing, job }

function setChanged(d, changed) {
  if (!changed) d.typing = null;
  if (d.changed === changed) return;
  d.changed = changed;
  if (changed) d.canSave = true;
  d.tab.classList.toggle('changed', changed);
  d.tab.firstChild.title = changed ? `${d.name} (not saved)` : d.name;
  if (d === active) { $('save').disabled = !changed; showSave(); }
  watchChanges();
}

// On a phone, Back would leave the app and lose the changes.
function watchChanges() {
  watchBack('save', isAndroid && docs.some((d) => d.changed), () => {
    // What was opened before the first change comes first.
    if (watchers.pages) organizer.close();
    else if (watchers.add) adding.close();
    else if (watchers.find) closeFind();
    else if (watchers.contents) openContents(false);
    else { closeDoc(active?.changed ? active : docs.find((d) => d.changed)); return; }
    watchChanges();
  });
}

async function saveDoc(choose = false) {
  const doc = active;
  await doc.saving; // one at a time
  if (doc !== active || !doc.changed || doc.saving || document.querySelector('dialog[open]')) return;
  if (hasPickers && (choose || !doc.savedHere)) { askToSave(doc); return; }
  let problem = null;
  doc.saving = (hasPickers ? saveOver(doc) : saveAsNew(doc, { cancelled: false })).catch((e) => { problem = e; }).then(() => { doc.saving = null; });
  await doc.saving;
  if (!problem) return;
  if (hasPickers && docs.includes(doc) && !document.querySelector('dialog[open]')) askToSave(doc, false, problem.message);
  else notice(`Could not save ${doc.name}: ${problem.message}`);
}

function askToSave(doc, closing = false, problem = '') {
  const own = hasPickers && !!doc.handle;
  cancelJob(saving?.job);
  saving = { doc, closing, job: null };
  $('save-name').textContent = closing ? `${doc.name} has changes that aren't saved yet.` : `Your changes can go in ${own ? `${doc.name}, or in ` : ''}a new file.`;
  $('save-signed').hidden = !doc.form?.signed;
  $('save-status').textContent = problem && `Could not save: ${problem}`;
  $('save-drop').hidden = !closing;
  $('save-over').hidden = !own;
  $('save-new').textContent = hasPickers ? 'Save as new file…' : 'Save to downloads';
  $('save-new').classList.toggle('primary', !own);
  if (!$('save-dialog').open) $('save-dialog').showModal();
  $(own ? 'save-over' : 'save-new').focus();
}

// Replaces the file itself.
async function saveOver(doc) {
  const { handle } = doc;
  if ((await handle.requestPermission?.({ mode: 'readwrite' }) ?? 'granted') !== 'granted') throw new Error("the browser wasn't allowed to change this file.");
  let now;
  try { now = await handle.getFile(); } catch { throw new Error(`${doc.name} was moved or deleted. Save it as a new file.`); }
  if (now.lastModified !== doc.file.lastModified || now.size !== doc.file.size) {
    throw new Error(`${doc.name} was changed by another program after you opened it here. Save this as a new file to keep both.`);
  }
  storeTyped();
  const { edits } = doc, file = await fileOf(doc.id), blob = new Blob([file.buffer]);
  checkStored(doc);
  if (file.breaks && !doc.savedHere) throw new Error(`this would make the digital signature in ${doc.name} invalid. Save it as a new file to keep both.`);
  await write(handle, blob);
  await savedAs(doc, handle, blob, edits);
  notice(withWarning(`Saved ${doc.name}`));
  return true;
}

async function saveAsNew(doc, job) {
  storeTyped();
  const { edits } = doc, [, base, was, n] = /^(.*?)(?: \((filled|edited)(?: (\d+))?\))?$/s.exec(baseName(doc.name));
  const name = `${base} (${was ?? (doc.isForm ? 'filled' : 'edited')}${base === baseName(doc.name) ? '' : ` ${+(n ?? 1) + 1}`}).pdf`;
  const make = async () => {
    const file = await fileOf(doc.id);
    checkStored(doc);
    if (file?.breaks) job.note = '. Its digital signature is no longer valid';
    return file && new Blob([file.buffer], { type: 'application/pdf' });
  };
  const saved = await saveNew({ name, inUse: docs, job, button: $('save-new'), make, isOpen: true });
  if (!saved) return false;
  if (saved.handle) await savedAs(doc, saved.handle, saved.blob, edits); else setChanged(doc, doc.edits !== edits);
  return true;
}

// From now on, the tab is this file.
async function savedAs(doc, handle, blob, edits) {
  Object.assign(doc, { handle, name: handle.name, file: await handle.getFile(), saved: blob, newer: null, savedHere: true });
  const name = doc.tab.firstChild;
  name.textContent = name.title = doc.name;
  doc.tab.lastChild.ariaLabel = `Close ${doc.name}`;
  if (doc === active) document.title = doc.title || doc.name;
  setChanged(doc, doc.edits !== edits);
}

async function saveFromDialog(save) {
  const now = saving, { doc, closing } = now, buttons = ['save-drop', 'save-over', 'save-new'], cancel = $('save-cancel');
  if (now.job) { now.job.proceed?.(); return; }
  now.job = { cancelled: false, writing: () => { cancel.disabled = true; } };
  $('save-status').textContent = '';
  for (const id of buttons) $(id).disabled = true;
  if (save === saveOver) cancel.disabled = true;
  try {
    if (await save(doc, now.job)) {
      if (saving === now) $('save-dialog').close();
      if (closing && !doc.changed) dropDoc(doc);
    }
  } catch (e) {
    if (saving === now) $('save-status').textContent = `Could not save: ${e.message}`; else notice(`Could not save: ${e.message}`);
  } finally {
    now.job = null;
    for (const id of [...buttons, 'save-cancel']) $(id).disabled = false;
  }
}
$('save-over').onclick = () => saveFromDialog(saveOver);
$('save-new').onclick = () => saveFromDialog(saveAsNew);
$('save-drop').onclick = () => { const { doc } = saving; $('save-dialog').close(); dropDoc(doc); };
$('save-cancel').onclick = () => $('save-dialog').close();
$('save-dialog').oncancel = (e) => { if ($('save-cancel').disabled) e.preventDefault(); };
// The browser only tells that a window was closed when it next draws. By then it can be open
// again, so opening it does what is left to do as well.
$('save-dialog').onclose = () => {
  if ($('save-dialog').open) return;
  cancelJob(saving?.job);
  saving = null;
  watchChanges();
};

// In the Android app, a file shared from another app would set this off, but keepOpenFiles
// looks after that.
addEventListener('beforeunload', (e) => {
  storeTyped();
  if (docs.some((d) => d.changed) && !(isAndroid && inWindow)) e.preventDefault();
});

// ---------- removing backgrounds: the preview is the page itself, redrawn clean ----------
let exporting = null;

function showCleanBar() {
  const c = active?.clean;
  $('clean').ariaPressed = String(!!c);
  $('clean-bar').hidden = !c || active.adding || organizer.isOpen();
  if (!c) return;
  $('clean-mode').value = c.mode;
  $('clean-strength').value = c.strength;
  $('clean-original').checked = c.showOriginal;
}

function toggleClean() {
  if (!active) return;
  organizer.close();
  adding.close();
  active.clean = active.clean ? null : { mode: 'text', strength: 40, showOriginal: false };
  showCleanBar();
  refresh();
}

function changeClean() {
  if (!active?.clean) return;
  active.clean = { mode: $('clean-mode').value, strength: +$('clean-strength').value, showOriginal: $('clean-original').checked };
  refresh();
}

// Cleans every page at print resolution. Returns null if cancelled.
async function makeCleanCopy(doc, job, onProgress) {
  storeTyped();
  const { mode, strength } = doc.clean;
  for (;;) { // all over again if the file changes meanwhile, so all pages have the same in them
    const { edits } = doc, pages = [];
    for (let i = 0; i < doc.count && doc.edits === edits; i++) {
      onProgress(i + 1, doc.count);
      const page = await engine('cleanForPrint', {
        id: doc.id, index: i, width: doc.sizes[i * 2], height: doc.sizes[i * 2 + 1], options: { mode, strength },
      }).catch((e) => { if (doc.edits === edits) throw e; });
      if (job.cancelled) return null;
      if (doc.edits !== edits) break;
      if (!page) throw new Error('the file was closed.');
      pages.push(page);
    }
    if (doc.edits === edits) return writePdf(pages);
  }
}

async function saveCleanCopy() {
  if (exporting) { exporting.proceed?.(); return; }
  const doc = active;
  if (!doc?.clean) return;
  const progress = (text) => { $('clean-progress').textContent = text; };
  storeTyped();
  const name = `${baseName(doc.name)} (clean).pdf`, key = `${doc.clean.mode} ${doc.clean.strength} ${doc.edits}`;
  const job = exporting = {
    cancelled: false,
    // The button is out of sight when another tab is showing, so ask in the notice bar too.
    waiting: () => {
      progress(`${doc.name} is ready.`);
      notice(`${name} is ready to save.`, { label: 'Choose where to save…', run: () => { $('notice').hidden = true; job.proceed(); } });
    },
    writing: () => { $('clean-cancel').hidden = true; progress('Saving…'); },
  };
  $('clean-cancel').hidden = false;
  try {
    await saveNew({
      name, inUse: docs, job, button: $('clean-save'), note: doc.hasPassword ? ', which opens without a password' : '',
      make: async () => {
        // Kept with the tab, so cancelling the save window doesn't mean cleaning it all again.
        if (doc.cleaned?.key !== key) {
          const blob = await makeCleanCopy(doc, job, (n, of) => progress(`Cleaning page ${n} of ${of}`));
          doc.cleaned = blob && { key, blob };
        }
        return doc.cleaned?.blob;
      },
    });
  } catch (e) { notice(`Could not save the clean copy: ${e.message}`); }
  exporting = null;
  if ($('notice-action').textContent === 'Choose where to save…') $('notice').hidden = true;
  $('clean-cancel').hidden = true;
  progress('');
}

$('clean').onclick = toggleClean;
$('clean-mode').onchange = $('clean-strength').onchange = $('clean-original').onchange = changeClean;
$('clean-save').onclick = saveCleanCopy;
$('clean-cancel').onclick = () => cancelJob(exporting);

// ---------- extracting pages ----------
let extracting = null;

function openExtract() {
  if (!active?.count || building) return;
  extracting = active;
  $('extract-name').textContent = `From ${extracting.name}, ${extracting.count === 1 ? '1 page' : `${extracting.count.toLocaleString()} pages`}`;
  $('extract-pages').value = organizer.chosen().length ? listPages(organizer.chosen()) : visiblePage() + 1;
  $('extract-clean').hidden = !extracting.clean;
  $('extract-password').hidden = !extracting.hasPassword;
  checkExtract();
  $('extract-dialog').showModal();
  $('extract-pages').select();
}

function checkExtract() {
  const { pages, list, error } = parsePages($('extract-pages').value, extracting.count);
  $('extract-status').textContent = error ?? (pages.length === 1 ? '1 page will be saved.' : `${pages.length.toLocaleString()} pages will be saved.`);
  $('extract-go').disabled = !!error;
  return { pages, list };
}

$('extract').onclick = openExtract;
$('extract-pages').oninput = checkExtract;
$('extract-cancel').onclick = () => $('extract-dialog').close();
$('extract-dialog').onclose = () => { cancelJob(building); made = null; };
$('extract-form').onsubmit = (e) => {
  e.preventDefault();
  const { id, name } = extracting, { pages, list } = checkExtract();
  if (pages) saveFrom('extract', `${baseName(name)} (${pages.length === 1 ? 'page' : 'pages'} ${list.slice(0, 40)}).pdf`, docs, [{ id, name, pages }]);
};

// ---------- merging files ----------
// files are { id, name, count, hasPassword, file, handle, own }. The engine holds `own` files only for
// this window. loading counts files that are still being added.
let merging = { files: [], loading: 0 }, dragged = null;
// PDFium has 2 GB to work in. Measured: past this many bytes, counting the largest file
// three times over, a merge always runs out. Just below it one still can, and says so.
const MAX_MERGE = 2.15e9;

function openMerge() {
  if (building) return;
  doneMerging();
  const files = docs.filter((d) => d.count).map(({ id, name, count, hasPassword, file, handle }) => ({ id, name, count, hasPassword, file, handle, own: false }));
  merging = { files, loading: 0 };
  $('merge-status').textContent = '';
  showMerge();
  $('merge-dialog').showModal();
  $('merge-add').focus();
}

async function addToMerge(items) {
  if (building) return;
  const list = merging, failed = [];
  if (!list.loading) $('merge-status').textContent = '';
  list.loading += items.length;
  showMerge();
  for (const { file: given, handle } of items) {
    const name = handle?.name ?? given.name;
    try {
      const file = handle ? await handle.getFile() : given;
      const buffer = await file.arrayBuffer(), id = nextDoc++;
      if (merging !== list) return; // the window was closed
      const opened = await openInEngine(name, id, buffer, () => merging === list);
      if (merging !== list) { if (opened) engine('close', { id }); return; }
      if (opened) list.files.push({ id, name, count: opened.count, hasPassword: opened.hasPassword, file, handle, own: true });
    } catch (e) { failed.push(`${name}: ${e.message}`); }
    if (merging !== list) return;
    list.loading--;
    showMerge();
  }
  if (failed.length) $('merge-status').textContent = [$('merge-status').textContent, ...failed].join('  ').trim();
}

function showMerge() {
  const { files, loading } = merging, pages = files.reduce((sum, f) => sum + f.count, 0);
  const sizes = files.map((f) => f.file.size), tooBig = sizes.reduce((sum, n) => sum + n, 3 * Math.max(0, ...sizes)) > MAX_MERGE;
  $('merge-total').textContent = loading ? `Loading ${loading === 1 ? '1 file' : `${loading} files`}…`
    : !files.length ? 'Add the files you want to put together.'
      : `${files.length === 1 ? '1 file' : `${files.length} files`}, ${pages === 1 ? '1 page' : `${pages.toLocaleString()} pages`}`;
  $('merge-size').hidden = !tooBig;
  $('merge-password').hidden = !files.some((f) => f.hasPassword);
  $('merge-go').disabled = files.length < 2 || loading > 0 || tooBig || !!building;
  if (dragged) return; // rebuilding the rows would end the drag; it is done when the drag ends
  $('merge-list').replaceChildren(...files.map((entry, i) => {
    const row = $('merge-row').content.firstElementChild.cloneNode(true);
    const [up, down, remove] = row.querySelectorAll('button');
    row.querySelector('.name').textContent = row.querySelector('.name').title = entry.name;
    row.querySelector('.count').textContent = entry.count === 1 ? '1 page' : `${entry.count.toLocaleString()} pages`;
    up.disabled = i === 0;
    down.disabled = i === files.length - 1;
    up.onclick = () => moveMerge(entry, i - 1, 0);
    down.onclick = () => moveMerge(entry, i + 1, 1);
    remove.onclick = () => {
      files.splice(i, 1);
      if (entry.own) engine('close', { id: entry.id });
      showMerge();
      ($('merge-list').children[Math.min(i, files.length - 1)]?.querySelectorAll('button')[2] ?? $('merge-add')).focus();
    };
    for (const [button, what] of [[up, 'up'], [down, 'down']]) button.ariaLabel = `Move ${entry.name} ${what}`;
    remove.ariaLabel = `Remove ${entry.name}`;
    row.classList.toggle('dragged', entry === dragged);
    row.ondragstart = (e) => {
      dragged = entry;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', entry.name);
      row.classList.add('dragged');
    };
    return row;
  }));
}

function moveMerge(entry, to, button) {
  const { files } = merging;
  files.splice(files.indexOf(entry), 1);
  files.splice(to, 0, entry);
  showMerge();
  const row = $('merge-list').children[to], buttons = row.querySelectorAll('button');
  row.scrollIntoView({ block: 'nearest' });
  if (button !== undefined) (buttons[button].disabled ? buttons[1 - button] : buttons[button]).focus();
}

// While a row is dragged, the others make room for it straight away.
$('merge-list').ondragover = (e) => {
  if (!dragged || e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  const { files } = merging, rows = [...$('merge-list').children], from = files.indexOf(dragged);
  let to = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
  if (to < 0) to = rows.length;
  if (to > from) to--;
  if (from < 0 || to === from) return;
  // Rows are moved, not rebuilt: the browser ends the drag if the dragged one disappears.
  files.splice(from, 1);
  files.splice(to, 0, dragged);
  if (to > from) rows[to].after(rows[from]); else rows[to].before(rows[from]);
};
$('merge-list').ondrop = (e) => { if (dragged) e.preventDefault(); };
$('merge-list').ondragend = () => { dragged = null; showMerge(); };

$('merge').onclick = openMerge;
$('merge-add').onclick = () => pickFiles(addToMerge);
$('merge-cancel').onclick = () => $('merge-dialog').close();
function doneMerging() {
  cancelJob(building);
  made = null;
  for (const f of merging.files) if (f.own) engine('close', { id: f.id });
  merging = { files: [], loading: 0 };
  dragged = null;
}
$('merge-dialog').onclose = () => { if (!$('merge-dialog').open) doneMerging(); };
$('merge-form').onsubmit = (e) => {
  e.preventDefault();
  const { files } = merging;
  if (files.length > 1) saveFrom('merge', `${baseName(files[0].name)} (merged).pdf`, [...docs, ...files], files.map(({ id, name }) => ({ id, name })));
};

// ---------- printing: the browser's own PDF printing keeps text and lines sharp ----------
const PAPERS = { Letter: [612, 792], Legal: [612, 1008], Tabloid: [792, 1224], A4: [595.28, 841.89], A3: [841.89, 1190.55], A5: [419.53, 595.28] };
let printFrame = null, printUrl = null, printing = null, printJob = null;

for (const name of Object.keys(PAPERS)) $('paper').add(new Option(name));
$('paper').value = localStorage.getItem('paper') ?? (/-(US|CA|MX)$/i.test(navigator.language) ? 'Letter' : 'A4');
if (!$('paper').value) $('paper').value = 'Letter';

function printDoc() {
  if (!active) return;
  if (isAndroid ? !canShare() : !navigator.pdfViewerEnabled) {
    notice(isAndroid ? "This browser can't print PDFs." : 'Printing needs the browser\'s PDF viewer. In Chrome settings, search "PDF documents" and choose "Open PDFs in Chrome".');
    return;
  }
  if (!active.mayPrint) { offerUnlock(active, 'mayPrint'); return; }
  printing = active;
  $('print-form').elements.placement.value = 'centre';
  $('print-go').disabled = false;
  $('print-go').textContent = 'Continue';
  $('print-clean').hidden = !printing.clean;
  $('print-share').hidden = !isAndroid;
  checkPaper();
  $('print-dialog').showModal();
  $('print-go').focus();
}

// Offers to unlock what a file's author turned off: 'mayPrint' or 'mayFill'.
function offerUnlock(doc, what) {
  notice(`${doc.name} doesn't allow ${{ mayPrint: 'printing', mayFill: 'filling in its form', mayAdd: 'adding anything to it', mayArrange: 'changing its pages' }[what]}. Its author turned that off.`,
    { label: "Enter the author's password", run: () => unlockDoc(doc, what) });
}

async function unlockDoc(doc, what) {
  $('notice').hidden = true;
  const allow = (rights) => {
    Object.assign(doc, rights);
    for (const [i, p] of doc.mounted) if (p.fieldJob) { p.fields?.remove(); p.fieldJob = null; loadFields(doc, i); }
  };
  try {
    const allowed = await inTurn(() => {
      if (!docs.includes(doc)) return null; // closed since
      activate(doc);
      return askPassword(`${{ mayPrint: 'Printing', mayFill: 'Filling in', mayAdd: 'Adding to', mayArrange: 'Changing the pages of' }[what]} ${doc.name} needs its author's password. This can differ from the one that opens it.`,
        async (password) => {
          const rights = await engine('unlock', { id: doc.id, password });
          return rights?.[what] ? rights : null;
        }, allow);
    });
    if (!allowed) return;
    allow(allowed);
    activate(doc); // another file may have opened meanwhile
    if (what === 'mayPrint') printDoc();
    if (what === 'mayAdd' && !doc.adding) toggleAdding();
    if (what === 'mayArrange' && !organizer.isOpen()) toggleOrganizer();
  } catch (e) { notice(`${doc.name}: ${e.message}`); }
}

// Warn when actual-size pages would be cut off.
function checkPaper() {
  const [short, long] = PAPERS[$('paper').value];
  let tooBig = 0;
  if ($('print-form').elements.placement.value === 'centre') {
    for (let i = 0; i < printing.count; i++) {
      const w = printing.sizes[i * 2], h = printing.sizes[i * 2 + 1];
      if (Math.min(w, h) > short + 1 || Math.max(w, h) > long + 1) tooBig++;
    }
  }
  $('paper-warning').hidden = !tooBig;
  $('paper-warning').textContent = `${tooBig === 1 ? '1 page is' : `${tooBig} pages are`} larger than this paper and will be cut off. Fit to page avoids that.`;
}
$('print-form').onchange = checkPaper;
$('print-cancel').onclick = () => $('print-dialog').close();
$('print-dialog').onclose = () => {
  if (!printJob) return;
  printJob.cancelled = true;
  printJob.stop();
};

$('print-form').onsubmit = async (e) => {
  e.preventDefault();
  const doc = printing;
  const mode = $('print-form').elements.placement.value;
  const paper = $('paper').value;
  localStorage.setItem('paper', paper);
  $('print-go').disabled = true;
  $('print-go').textContent = 'Preparing…';
  const job = printJob = { cancelled: false, stop: () => {} };
  try {
    // Not read from the disk again: it may have changed since, and this is what's on screen.
    const { buffer, password } = doc.clean
      ? { buffer: await (await makeCleanCopy(doc, job, (n, of) => { $('print-go').textContent = `Page ${n} of ${of}…`; }))?.arrayBuffer() }
      : await fileOf(doc.id);
    if (job.cancelled) return;
    const file = new Blob([buffer]);
    // This is done in a second engine with its own memory, as some damaged files crash it, and the
    // open files may have changes that aren't saved. After an update, a new one may not suit
    // this older window.
    const { call, stop } = updated ? { call: engine, stop: job.stop } : startEngine((err, calls) => { for (const c of calls.values()) c.reject(err); });
    job.stop = stop;
    const copy = await call('layout', { buffer, password, paper: PAPERS[paper], mode }, [buffer]).catch((err) => {
      throw /out of bounds|unreachable/.test(err.message) ? new Error('this file is damaged in a way that PDF View can\'t put right.') : err;
    });
    if (job.cancelled) return;
    $('print-dialog').close();
    if (isAndroid) share(doc.name, copy ?? file); else sendToPrinter(new Blob([copy ?? file], { type: 'application/pdf' }));
  } catch (err) {
    if (job.cancelled) return;
    $('print-dialog').close();
    notice(`Could not print: ${err.message}`);
  } finally { job.stop(); }
};

// ---------- sharing: also how Android prints ----------
const asFile = (name, data) => new File([data], `${baseName(name)}.pdf`, { type: 'application/pdf' });
const canShare = () => !!navigator.canShare?.({ files: [asFile('a', 'a')] });

async function share(name, data) {
  const files = [asFile(name, data)], tapped = navigator.userActivation?.isActive;
  try { await navigator.share({ files }); } catch (e) {
    if (e.name === 'AbortError') return;
    // It has to be soon after a tap, so ask for another.
    if (e.name === 'NotAllowedError' && !tapped) notice(`${name} is ready.`, { label: 'Continue', run: () => { $('notice').hidden = true; share(name, data); } });
    else notice(`Could not share ${name}: ${e.name === 'NotAllowedError' ? 'the browser refused. The file may be too large.' : e.message}`);
  }
}

async function shareDoc() {
  const doc = active;
  try {
    const file = await fileOf(doc.id);
    if (file) await share(doc.name, file.buffer);
  } catch (e) { notice(`Could not share ${doc.name}: ${e.message}`); }
}
$('share').hidden = !isTouch || !canShare();
$('share').onclick = shareDoc;

function sendToPrinter(blob) {
  printFrame?.remove();
  if (printUrl) URL.revokeObjectURL(printUrl);
  printUrl = URL.createObjectURL(blob);
  printFrame = document.createElement('iframe');
  printFrame.id = 'print-frame';
  printFrame.onload = () => {
    try {
      printFrame.contentWindow.focus();
      printFrame.contentWindow.print();
    } catch { // some browsers keep their PDF viewer out of reach
      notice("This browser can't print from here.", { label: 'Open it to print', run: () => { $('notice').hidden = true; open(printUrl, '_blank'); } });
    }
  };
  printFrame.src = printUrl;
  document.body.append(printFrame);
}

// ---------- controls ----------
$('open').onclick = $('open-empty').onclick = () => pickFiles();
$('print').onclick = printDoc;
$('save').onclick = () => { storeTyped(); saveDoc(); };
$('add').onclick = toggleAdding;
$('about').onclick = () => { $('about-dialog').showModal(); $('about-close').focus(); };
$('about-close').onclick = () => $('about-dialog').close();
$('zoom-in').onclick = zoomIn;
$('zoom-out').onclick = zoomOut;
$('fit-width').onclick = () => setZoom(0, 'width');
$('fit-page').onclick = () => setZoom(0, 'page');
$('page').onfocus = () => $('page').select();
$('page').onkeydown = (e) => {
  if (e.key !== 'Enter') return;
  const n = parseInt($('page').value, 10);
  active.scroller.focus({ preventScroll: true });
  if (n) goToPage(n); else refresh();
};

// In a small window, the buttons that don't fit are listed in a menu.
const MORE = ['share', 'print', 'add', 'clean', 'pages', 'extract', 'merge', 'zoom-in', 'zoom-out', 'fit-width', 'fit-page', 'about'];
$('more-menu').addEventListener('beforetoggle', (e) => {
  if (e.newState !== 'open') return;
  $('more-menu').style.top = `${Math.min($('more').getBoundingClientRect().bottom, innerHeight / 4)}px`;
  $('more-menu').replaceChildren(...MORE.filter((id) => !$(id).hidden).map((id) => {
    const button = document.createElement('button'), label = document.createElement('span');
    label.textContent = $(id).ariaLabel;
    button.role = $(id).ariaPressed ? 'menuitemcheckbox' : 'menuitem';
    if ($(id).ariaPressed) button.ariaChecked = $(id).ariaPressed;
    button.disabled = $(id).disabled;
    button.append($(id).firstElementChild.cloneNode(true), label);
    button.onclick = () => { if (!id.startsWith('zoom')) $('more-menu').hidePopover(); $(id).click(); };
    return button;
  }));
});
$('more-menu').onkeydown = (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const buttons = [...$('more-menu').querySelectorAll('button:enabled')];
  buttons.at((buttons.indexOf(document.activeElement) + step) % buttons.length)?.focus();
};
isNarrow.addEventListener('change', () => { if ($('more-menu').matches(':popover-open')) $('more-menu').hidePopover(); });

addEventListener('keydown', (e) => {
  if ($('text-menu').matches(':popover-open')) {
    // On touch screens, `watchers` or this closes it; otherwise the browser does.
    if (e.key === 'Escape' && $('text-menu').popover === 'manual' && !watchers.menu) $('text-menu').hidePopover();
    if (!e.ctrlKey) return; // the menu's own keys
    $('text-menu').hidePopover();
  }
  if (!document.querySelector('dialog[open], :popover-open') && organizer.onKey(e)) { e.preventDefault(); return; }
  if (!e.ctrlKey && e.altKey && e.key === 'ArrowLeft' && !document.querySelector('dialog[open]') && !e.target.matches?.(FIELDS) && (organizer.isOpen() || goBack())) { e.preventDefault(); return; }
  if (!document.querySelector('dialog[open]') && !e.ctrlKey && !e.altKey) {
    if (e.key === 'F3') {
      e.preventDefault();
      if (organizer.isOpen()) return;
      if ($('find-bar').hidden || !$('find-text').value) openFind(); else stepFind(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape' && !document.querySelector(':popover-open') && !Object.keys(watchers).some((name) => name !== 'save')) {
      if (active?.selection) e.preventDefault(); // or `watchers.save` would ask about saving
      if (contentsOpen && isNarrow.matches) $('contents-close').click();
      else if (!$('find-bar').hidden) closeFind(); else if (active?.adding) adding.close(); else if (active) setSelection(active, null);
    }
  }
  if (!e.ctrlKey || e.altKey) return;
  if (document.querySelector('dialog[open]')) { if (/^[befgmopstw]$/i.test(e.key)) e.preventDefault(); return; }
  const key = e.key.toLowerCase(), typing = e.target.matches?.('input[type="text"], textarea');
  let run = null;
  if (key === 'o') run = () => pickFiles();
  else if (key === 'b' && active) run = () => $('contents').click();
  else if (key === 't' && active) run = toggleAdding;
  else if (key === 'z' && active?.adding && !typing) run = e.shiftKey ? adding.redo : adding.undo;
  else if (key === 'y' && active?.adding && !typing) run = adding.redo;
  else if (key === 'g') run = toggleOrganizer;
  else if (key === 'e') run = openExtract;
  else if (key === 'm') run = openMerge;
  else if (key === 'f') run = () => $('find').disabled || openFind();
  else if (key === 'p') run = printDoc;
  else if (key === 's') run = () => { if (active) { storeTyped(); if (active.changed) saveDoc(e.shiftKey); } };
  else if (key === 'a' && active && !typing) run = selectAll;
  else if ((key === 'c' || key === 'insert') && active?.selection && !typing && getSelection().isCollapsed) run = copySelection;
  else if (key === '=' || key === '+') run = zoomIn;
  else if (key === '-') run = zoomOut;
  else if (key === '0') run = () => $('fit-width').click();
  else if (key === 'w' && active) run = () => closeDoc(active);
  else if (key === 'tab' && docs.length) {
    run = () => activate(docs[(docs.indexOf(active) + (e.shiftKey ? docs.length - 1 : 1)) % docs.length]);
  }
  if (run) { e.preventDefault(); run(); }
});

// ---------- installing ----------
// Shown while no file is open: how to install, or how to make PDF View open PDFs.
let installPrompt = null, installed = false;
const inWindow = matchMedia('(display-mode: standalone)').matches;
if (isAndroid && inWindow) navigator.storage?.persist?.(); // so the browser doesn't clear it to save space

function showGetApp() {
  const offline = navigator.serviceWorker?.controller
    ? ' It works without the internet too.' : ' Keep this page open while it gets ready to work without the internet…';
  const setDefault = 'To open PDFs by double-clicking them, right-click any PDF in File Explorer and choose Open with > Choose another app > PDF View > Always.';
  const sharing = 'To open a PDF from another app, share it and pick PDF View.';
  let text;
  if (isAndroid) {
    if (inWindow) text = sharing;
    else if (installed) text = `PDF View is installed, with an icon among your apps. ${sharing}${offline}`;
    else if (installPrompt) text = `It gets its own icon, and your files never leave this device. ${sharing}${offline}`;
    else text = "To install PDF View, look for Install or Add to Home screen in the browser's menu. If you have installed it already, open it from its icon.";
  } else if (isTouch && !('onbeforeinstallprompt' in window)) text = inWindow ? '' : "To install PDF View, look for Add to Home Screen in the browser's menu or under Share.";
  else if (inWindow) text = localStorage.getItem('pdf-view-opens-pdfs') ? '' : setDefault;
  else if (installed) text = `PDF View is installed. ${setDefault}${offline}`;
  else if (installPrompt) text = `It gets its own window and Start menu entry, and your files never leave this computer.${offline}`;
  else if ('onbeforeinstallprompt' in window) text = "To install PDF View, use the install icon at the end of the address bar, or look for Install in the browser's menu. If you have installed it already, open it from the Start menu.";
  else text = 'To install PDF View, open this page in Chrome or Edge.';
  $('install').hidden = !installPrompt;
  $('get-app-text').textContent = text;
  $('get-app').hidden = !text;
}
if (isTouch) { $('drop-hint').hidden = true; $('open-empty').textContent = 'Choose files'; }
showGetApp();
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; showGetApp(); });
addEventListener('appinstalled', () => { installPrompt = null; installed = true; showGetApp(); });
$('install').onclick = () => installPrompt?.prompt();

// ---------- updates ----------
// A new version is downloaded in the background and takes over the next time PDF View is
// opened. `updated` is set if it has taken over already, while this window was open.
const CHECK_EVERY = 6 * 60 * 60 * 1000, RETRY_AFTER = 20 * 1000;
let registration = null, offered = null;

function offerRestart() {
  notice(updated ? 'PDF View was updated. Restart it to go on.' : 'A new version is ready for the next time you open PDF View. Restarting now closes your files.', { label: 'Restart now', run: () => restart() });
}

function restart(isSure = false) {
  storeTyped();
  const doc = docs.find((d) => d.changed);
  if (doc && isAndroid && inWindow) { closeDoc(doc); return; } // elsewhere, the browser asks
  if (unsaved.size && !isSure) {
    notice(`${[...unsaved].map(({ file }) => file.name).join(', ')}: restarting loses changes that aren't saved.`, { label: 'Restart anyway', run: () => restart(true) });
    return;
  }
  if (!registration?.waiting) { location.reload(); return; }
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
  registration.waiting.postMessage('skipWaiting');
}

// Shows a notice once nothing else is using the notice bar.
function whenQuiet(show) {
  if ($('notice').hidden) show(); else setTimeout(() => whenQuiet(show), 5000);
}

function showVersion(version) {
  $('build').textContent = $('about-build').textContent = `Version ${version}`;
  const last = localStorage.getItem('pdf-view-version');
  localStorage.setItem('pdf-view-version', version);
  if (!last || last === version) return;
  const isRelease = /^\d+\.\d+\.\d+$/.test(version);
  whenQuiet(() => notice(`PDF View was updated to version ${version}.`, isRelease && {
    label: "What's new", run: () => { $('notice').hidden = true; open(`https://github.com/sanjayvsingh/pdfviewer/releases/tag/v${version}`, '_blank', 'noopener'); },
  }));
}

function offerWaiting() {
  const { waiting } = registration;
  if (!waiting || waiting === offered || !navigator.serviceWorker.controller) return;
  offered = waiting;
  whenQuiet(() => { if (registration.waiting === waiting) offerRestart(); });
}

function follow(worker) {
  worker?.addEventListener('statechange', () => {
    if (worker.state === 'installed') offerWaiting();
    // The very first copy failed, and the browser won't try again by itself.
    if (worker.state === 'redundant' && !registration.active) setTimeout(checkForUpdate, RETRY_AFTER);
  });
}
const onUpdateFound = (e) => follow(e.target.installing);

async function checkForUpdate() {
  try {
    if (registration?.active) { await registration.update(); return; }
    const sw = navigator.serviceWorker, known = await sw.getRegistration();
    const isOurs = known?.scope === new URL('./', location.href).href;
    registration = isOurs ? known : await sw.register('sw.js', { updateViaCache: 'none' });
    registration.addEventListener('updatefound', onUpdateFound);
    follow(registration.installing); // the browser may have found one before we looked
    offerWaiting();
    if (isOurs) await registration.update();
  } catch { // no internet, or update.cmd isn't running
    if (!registration?.active) setTimeout(checkForUpdate, RETRY_AFTER);
  }
}

const isBusy = () => docs.length > 0 || unsaved.size > 0 || waitingToOpen > 0 || !!document.querySelector('dialog[open]');

// The browser only changes versions when nothing uses the old one, and a forgotten tab of
// the website counts. So the app's own window asks for it when it closes.
if (inWindow) addEventListener('pagehide', () => registration?.waiting?.postMessage('closing'));

if ('serviceWorker' in navigator) {
  let hadApp = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    if (hadApp) {
      updated = true;
      await opening;
      if (isBusy()) offerRestart(); else location.reload(); // nothing to lose
      return;
    }
    hadApp = true; // the first copy is ready
    showGetApp();
    navigator.serviceWorker.controller.postMessage('build');
  });
  navigator.serviceWorker.addEventListener('message', ({ data, ports }) => {
    if (data.build) showVersion(data.build);
    if (data === 'in use?') ports[0].postMessage(isBusy());
    if (data === 'files to keep?') ports[0].postMessage(filesToKeep());
    if (data.keepIn) keepOpenFiles(data.keepIn).catch(() => {}).then(() => ports[0].postMessage('done'));
  });
  navigator.serviceWorker.controller?.postMessage('build');
  // Opening a file comes first.
  setTimeout(checkForUpdate, hadApp ? 3000 : 0);
  setInterval(checkForUpdate, CHECK_EVERY);
}

const shared = new URLSearchParams(location.search);
if (shared.has('shared')) openShared(shared.get('shared'), +shared.get('files'));
if (isAndroid) forgetOldShares().catch(() => {});
