// The window to organize pages: small pictures of all of them, to turn, delete and drag into
// another order. Changes show at once and can be undone, but the file only changes when saved.
//
// doc.pages lists what the file has now, as { n, turn }: the page's place in the file as it was
// opened, and how many quarters it's turned since. If it was straightened, `straight` has the place
// and size of the page to show for it, as the engine gives them. doc.pageUndo and doc.pageRedo
// are older and undone lists.

import { listPages } from './page-list.js';

const SMALL = 150, HOLD = 350; // CSS pixels, at most as in style.css, and ms before a finger moves a page
// Why a page or several can't be straightened, for the engine's reasons.
const REASONS = {
  unclear: ['has nothing on it that clearly shows how it lies', 'have nothing on them that clearly shows how they lie'],
  digital: ["isn't a scan", "aren't scans"],
  added: ['has things on it, such as text or links. Straighten a page before you add to it', 'have things on them, such as text or links. Straighten pages before you add to them'],
  shared: ['is used several times by the file', 'are used several times by the file'],
  damaged: ['is damaged', 'are damaged'],
};
const counted = (n) => (n === 1 ? '1 page' : `${n.toLocaleString()} pages`);

// host has what main.js does: { $, engine, current, isTouch, watchBack, visiblePage,
// setPages, notice, onOpen, onOpened, onClose }.
export function makeOrganizer(host) {
  const { $, engine, current, isTouch } = host, grid = $('pages-grid');
  let doc = null; // while it's open
  let cells = new Map(); // by n
  let chosen = new Set(), anchor = null, focused = null; // each is an n
  let drag = null, drawing = false, job = null; // job is while it straightens pages: { done, all }

  const placeOf = (n) => doc.pages.findIndex((p) => p.n === n);
  const inOrder = () => doc.pages.filter((p) => chosen.has(p.n));

  // ---------- opening and closing ----------
  function open() {
    doc = current();
    doc.pages ??= Array.from({ length: doc.count }, (_, n) => ({ n, turn: 0 }));
    const { n } = doc.pages[host.visiblePage()];
    cells = new Map();
    chosen = new Set([n]);
    anchor = focused = n;
    host.onOpen(doc);
    $('pages-view').hidden = $('pages-bar').hidden = false;
    host.onOpened();
    show();
    cells.get(n).scrollIntoView({ block: 'center' });
    cells.get(n).focus({ preventScroll: true });
    host.watchBack('pages', true, close);
    // Lists of n that are one page used several times, which can only turn together.
    // Turning waits until that is known.
    const opened = doc;
    if (!doc.twins) engine('pageObjects', { id: doc.id }).then((objects) => {
      const lists = new Map();
      objects?.forEach((object, i) => { if (object) lists.set(object, [...lists.get(object) ?? [], i]); });
      return [...lists.values()].filter((list) => list.length > 1);
    }).catch(() => []).then((twins) => {
      opened.twins = twins;
      if (doc === opened) showChosen();
    });
  }

  // Goes back to the pages, at the one that was chosen last.
  function close() {
    if (!doc) return;
    endDrag();
    job = null;
    const was = doc, page = placeOf(focused);
    doc = null;
    for (const cell of cells.values()) release(cell);
    watcher.disconnect();
    grid.replaceChildren();
    cells = new Map();
    $('pages-view').hidden = $('pages-bar').hidden = true;
    host.watchBack('pages', false);
    host.onClose(was, page);
  }

  // ---------- the pictures ----------
  function makeCell(n) {
    const cell = document.createElement('div'), sheet = document.createElement('div'), label = document.createElement('span');
    Object.assign(cell, { className: 'cell', n, sheet, label, tabIndex: -1, role: 'option' });
    sheet.className = 'small';
    cell.append(sheet, label);
    watcher.observe(cell);
    return cell;
  }

  function show() {
    doc.pages.forEach(({ n }, i) => {
      if (!cells.has(n)) cells.set(n, makeCell(n));
      const cell = cells.get(n), w = doc.sizes[i * 2], h = doc.sizes[i * 2 + 1], larger = Math.max(w, h);
      cell.label.textContent = i + 1;
      cell.ariaLabel = `Page ${i + 1}`;
      Object.assign(cell.sheet.style, { width: `calc(var(--small) * ${w / larger})`, height: `calc(var(--small) * ${h / larger})` });
    });
    const wanted = doc.pages.map(({ n }) => cells.get(n));
    if (wanted.length !== grid.children.length || wanted.some((cell, i) => grid.children[i] !== cell)) {
      const top = grid.scrollTop;
      grid.replaceChildren(...wanted);
      grid.scrollTop = top;
    }
    showChosen();
    draw();
  }

  function showChosen() {
    for (const [n, cell] of cells) {
      cell.ariaSelected = String(chosen.has(n));
      cell.tabIndex = n === focused ? 0 : -1;
    }
    const some = chosen.size, isAll = some === doc.count, at = inOrder().map(({ n }) => placeOf(n));
    const isBlock = some > 0 && at.at(-1) - at[0] === some - 1;
    const isStraight = some > 0 && inOrder().every((p) => p.straight);
    $('pages-left').disabled = $('pages-right').disabled = !some || !doc.twins || !!job;
    $('pages-straighten').disabled = !some || !!job;
    $('pages-straighten').ariaPressed = String(isStraight);
    $('pages-straighten').title = isStraight ? 'Show as scanned again' : 'Straighten scanned pages';
    $('pages-delete').disabled = !some || isAll || !!job;
    $('pages-delete').title = some && isAll ? 'A file needs at least one page' : 'Delete (Del)';
    $('pages-back').disabled = !!job || !some || (isBlock && at[0] === 0);
    $('pages-on').disabled = !!job || !some || (isBlock && at.at(-1) === doc.count - 1);
    $('pages-undo').disabled = !doc.pageUndo?.length || !!job;
    $('pages-hint').textContent = job ? `Straightening ${job.done + 1} of ${counted(job.all)}…` : some > 1 || !isTouch && some ? `${some.toLocaleString()} of ${counted(doc.count)}` : isTouch ? 'Hold a page to drag it' : `${counted(doc.count)}. Drag to move.`;
  }

  // Only what is in sight, or nearly, has a picture, to save memory.
  const watcher = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      target.isNear = isIntersecting;
      if (!isIntersecting) release(target);
    }
    draw();
  }, { root: grid, rootMargin: '400px' });

  function release(cell) {
    if (cell.canvas) cell.canvas.width = cell.canvas.height = 0; // now, not some time later
    cell.canvas?.remove();
    cell.canvas = null;
    cell.key = '';
  }

  const keyOf = ({ turn, straight }) => (straight ? `${turn}:${straight.place}` : `${turn}`); // what a picture shows

  async function draw() {
    if (drawing) return;
    drawing = true;
    try {
      for (;;) {
        const d = doc, i = d ? d.pages.findIndex((p) => { const cell = cells.get(p.n); return cell?.isNear && cell.key !== keyOf(p) && !cell.failed; }) : -1;
        if (i < 0) break;
        const shown = d.pages[i], { n } = shown, cell = cells.get(n), w = d.sizes[i * 2], h = d.sizes[i * 2 + 1];
        const scale = (SMALL * Math.min(2, devicePixelRatio)) / Math.max(w, h);
        let bitmap;
        try {
          bitmap = await engine('render', { id: d.id, place: shown.straight?.place ?? n, width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) });
        } catch { cell.failed = true; continue; } // it stays white
        if (!bitmap) break; // closed
        const now = doc === d && cells.get(n) === cell && cell.isNear && d.pages.find((p) => p.n === n);
        if (!now || keyOf(now) !== keyOf(shown)) { bitmap.close(); continue; }
        if (!cell.canvas) cell.sheet.append(cell.canvas = document.createElement('canvas'));
        Object.assign(cell.canvas, { width: bitmap.width, height: bitmap.height });
        cell.canvas.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
        cell.key = keyOf(shown);
      }
    } finally { drawing = false; }
  }

  // ---------- choosing ----------
  function choose(n, { add = false, range = false } = {}) {
    if (range && placeOf(anchor) >= 0) {
      const [from, to] = [placeOf(anchor), placeOf(n)].sort((a, b) => a - b);
      chosen = new Set([...add ? chosen : [], ...doc.pages.slice(from, to + 1).map((p) => p.n)]);
    } else {
      if (!add) chosen = new Set([n]); else if (!chosen.delete(n)) chosen.add(n);
      anchor = n;
    }
    focus(n);
  }

  function focus(n) {
    focused = n;
    showChosen();
    cells.get(n).focus({ preventScroll: true });
    cells.get(n).scrollIntoView({ block: 'nearest' });
  }

  function chooseAll() {
    chosen = new Set(doc.pages.map((p) => p.n));
    showChosen();
  }

  // ---------- changing ----------
  function change(pages) {
    (doc.pageUndo ??= []).push(doc.pages);
    doc.pageRedo = [];
    host.setPages(doc, pages);
    show();
  }

  function turn(by) {
    const turned = new Set(chosen);
    for (const list of doc.twins) if (list.some((n) => chosen.has(n))) for (const n of list) turned.add(n);
    if (chosen.size) change(doc.pages.map((p) => (turned.has(p.n) ? { ...p, turn: (p.turn + by + 4) % 4 } : p)));
  }

  // Straightens the chosen pages, or puts them back as they were scanned if all of them are
  // straightened. It takes a moment, and is one step for Undo.
  async function straighten() {
    if (!chosen.size || job) return;
    const list = inOrder().filter((p) => !p.straight), d = doc;
    if (!list.length) { change(doc.pages.map((p) => (chosen.has(p.n) ? { n: p.n, turn: p.turn } : p))); return; }
    const mine = job = { done: 0, all: list.length }, made = new Map(), stayed = new Map(); // by n, and lists of n by reason
    let error = '';
    for (const { n } of list) {
      showChosen();
      let result;
      try { result = await engine('straighten', { id: d.id, place: n }); } catch (e) { error = e.message; }
      if (job !== mine) return; // closed, or stopped
      if (error) break;
      if (result?.place !== undefined) made.set(n, result);
      else if (result) stayed.set(result.why, [...stayed.get(result.why) ?? [], n]);
      job.done++;
    }
    job = null;
    if (made.size) change(doc.pages.map((p) => (made.has(p.n) ? { ...p, straight: made.get(p.n) } : p))); else showChosen();
    const said = [], straight = stayed.get('straight')?.length;
    for (const [why, pages] of stayed) {
      if (!REASONS[why]) continue;
      const [one, more] = REASONS[why], where = listPages(pages.map((n) => placeOf(n) + 1)); // in order, as the list was
      said.push(pages.length === 1 ? `Page ${where} ${one}.` : `Pages ${where} ${more}.`);
    }
    if (error) said.push(error);
    if (straight && !made.size && !said.length) said.push(list.length === 1 ? 'This page is straight already.' : 'These pages are straight already.');
    // On a phone, choosing them all takes a while.
    const others = doc.pages.filter((p) => !p.straight && !list.includes(p)).length;
    const action = made.size === 1 && list.length === 1 && others ? { label: 'Straighten all pages', run: () => { if (doc === d && !job) { $('notice').hidden = true; chooseAll(); straighten(); } } } : undefined;
    if (action) said.unshift(`Page ${placeOf(list[0].n) + 1} is straightened.`);
    if (said.length) host.notice(said.join(' '), action);
  }

  // Stops straightening, and leaves the pages as they were.
  function stop() {
    job = null;
    showChosen();
  }

  function remove() {
    if (job || !chosen.size || chosen.size === doc.count) return;
    const at = placeOf(inOrder()[0].n), left = doc.pages.filter((p) => !chosen.has(p.n));
    for (const n of chosen) { release(cells.get(n)); watcher.unobserve(cells.get(n)); cells.delete(n); }
    chosen = new Set();
    focused = anchor = left[Math.min(at, left.length - 1)].n;
    change(left);
    focus(focused);
  }

  // Puts the chosen pages together, with `before` of the others before them.
  function moveTo(before) {
    if (job) return;
    const others = doc.pages.filter((p) => !chosen.has(p.n)), at = Math.max(0, Math.min(before, others.length));
    const pages = [...others.slice(0, at), ...inOrder(), ...others.slice(at)];
    if (pages.every((p, i) => p === doc.pages[i])) return;
    change(pages);
    if (!chosen.has(focused)) [{ n: focused }] = inOrder();
    focus(focused);
  }

  const othersBefore = (place) => doc.pages.slice(0, place).filter((p) => !chosen.has(p.n)).length;
  function step(by) {
    if ($(by < 0 ? 'pages-back' : 'pages-on').disabled) return;
    const list = inOrder();
    moveTo(by < 0 ? othersBefore(placeOf(list[0].n)) - 1 : othersBefore(placeOf(list.at(-1).n)) + 1);
  }

  function undo(back) {
    if (job) return;
    const [from, to] = back ? ['pageUndo', 'pageRedo'] : ['pageRedo', 'pageUndo'], pages = doc[from]?.pop();
    if (!pages) return;
    endDrag();
    const before = doc.pages, was = new Map(before.map((p) => [p.n, keyOf(p)]));
    (doc[to] ??= []).push(before);
    host.setPages(doc, pages);
    for (const [n, cell] of cells) if (!pages.some((p) => p.n === n)) { release(cell); watcher.unobserve(cell); cells.delete(n); }
    // What came back, or changed most plainly, is what to look at.
    const news = pages.filter((p) => !was.has(p.n)), turned = pages.filter((p) => was.has(p.n) && was.get(p.n) !== keyOf(p));
    const look = news.length ? news : turned;
    chosen = new Set(look.length ? look.map((p) => p.n) : [...chosen].filter((n) => pages.some((p) => p.n === n)));
    focused = anchor = (look[0] ?? pages.find((p) => p.n === focused) ?? pages[0]).n;
    show();
    focus(focused);
  }

  // ---------- dragging ----------
  // With a mouse, it starts as soon as it moves. A finger has to be held first, as it scrolls.
  grid.addEventListener('pointerdown', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || e.button || drag) return;
    drag = { n: cell.n, id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, isOn: false, touch: e.pointerType === 'touch' };
    if (drag.touch) drag.timer = setTimeout(() => { beginDrag(); navigator.vibrate?.(15); }, HOLD);
  });

  function beginDrag() {
    if (!drag || drag.isOn) return;
    if (!chosen.has(drag.n)) choose(drag.n);
    if (chosen.size === doc.count) { if (drag.touch) endDrag(); return; } // nowhere to go
    drag.isOn = true;
    grid.setPointerCapture(drag.id);
    grid.classList.add('moving');
    for (const n of chosen) cells.get(n).classList.add('moved');
    $('pages-count').textContent = counted(chosen.size);
    if (!drag.touch) aim();
    scroll();
  }

  grid.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.touch && !(e.buttons & 1)) { endDrag(); return; } // released out of reach
    drag.x = e.clientX;
    drag.y = e.clientY;
    const isFar = drag.isFar ||= Math.hypot(drag.x - drag.x0, drag.y - drag.y0) > (drag.touch ? 10 : 5);
    if (drag.isOn && isFar) aim();
    else if (isFar && drag.touch) endDrag(); // it's scrolling
    else if (isFar) beginDrag();
  });
  grid.addEventListener('touchmove', (e) => { if (drag?.isOn) e.preventDefault(); }, { passive: false });
  grid.addEventListener('contextmenu', (e) => e.preventDefault());

  // Finds the gap the pages would go in, and shows a line there.
  function aim() {
    const list = [...grid.children], mark = $('pages-mark');
    let to = list.findIndex((cell) => {
      const r = cell.getBoundingClientRect();
      return drag.y < r.top || (drag.y < r.bottom && drag.x < r.left + r.width / 2);
    });
    if (to < 0) to = list.length;
    drag.to = to;
    // At the end of a row, the line belongs there and not at the start of the next one.
    const view = $('pages-view').getBoundingClientRect(), next = list[to]?.getBoundingClientRect(), last = list[to - 1]?.getBoundingClientRect();
    const isAfter = !next || (last && next.top > last.top + 1 && drag.y < next.top), r = isAfter ? last : next;
    Object.assign(mark.style, { left: `${(isAfter ? r.right : r.left) - view.left}px`, top: `${r.top - view.top}px`, height: `${r.height}px` });
    mark.hidden = $('pages-count').hidden = false;
    Object.assign($('pages-count').style, { left: `${drag.x + 14}px`, top: `${drag.y + 14}px` });
  }

  // Scrolls while it's held near the top or bottom.
  function scroll() {
    if (!drag?.isOn) return;
    const box = grid.getBoundingClientRect(), edge = 48, up = box.top + edge - drag.y, down = drag.y - (box.bottom - edge);
    const speed = up > 0 ? -Math.min(24, up / 3) : down > 0 ? Math.min(24, down / 3) : 0, before = grid.scrollTop;
    if (speed && drag.isFar) grid.scrollTop += speed;
    if (grid.scrollTop !== before) aim();
    drag.frame = requestAnimationFrame(scroll);
  }

  function endDrag() {
    if (!drag) return;
    clearTimeout(drag.timer);
    cancelAnimationFrame(drag.frame);
    drag = null;
    grid.classList.remove('moving');
    for (const cell of cells.values()) cell.classList.remove('moved');
    $('pages-mark').hidden = $('pages-count').hidden = true;
  }

  addEventListener('pointerup', (e) => { // also outside the grid
    if (!drag || e.pointerId !== drag.id) return;
    const { isOn, isFar, to, n, touch } = drag;
    endDrag();
    if (isOn && isFar) moveTo(othersBefore(to));
    else if (!isOn && !isFar && cells.has(n)) choose(n, { add: touch || e.ctrlKey, range: e.shiftKey });
  });
  addEventListener('pointercancel', (e) => { if (e.pointerId === drag?.id) endDrag(); });
  grid.ondblclick = (e) => { const cell = e.target.closest('.cell'); if (cell && !isTouch) { focused = cell.n; close(); } };

  // ---------- keys and buttons ----------
  // Returns whether the key was for this window.
  function onKey(e) {
    if (!doc) return false;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, at = document.activeElement;
    if (key === 'Escape') { if (drag) endDrag(); else if (job) stop(); else close(); return true; }
    if (drag?.isOn) return true;
    if (e.ctrlKey && !e.altKey) {
      if (key === 'z') undo(!e.shiftKey); else if (key === 'y') undo(false); else if (key === 'a') chooseAll();
      else return false;
      return true;
    }
    if (key === 'Delete') { remove(); return true; }
    if (e.altKey) {
      if (key !== 'ArrowLeft' && key !== 'ArrowRight') return false;
      step(key === 'ArrowLeft' ? -1 : 1);
      return true;
    }
    if ((key === ' ' || key === 'Enter') && at !== document.body && !grid.contains(at)) return false; // it presses a button
    if (key === ' ') { choose(focused, { add: true }); return true; }
    if (key === 'Enter') { close(); return true; }
    const list = grid.children, columns = [...list].findIndex((cell) => cell.offsetTop > list[0].offsetTop), from = placeOf(focused);
    const across = columns < 0 ? list.length : columns, screen = across * Math.max(1, Math.floor(grid.clientHeight / list[0].offsetHeight));
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -across, ArrowDown: across, PageUp: -screen, PageDown: screen, Home: -Infinity, End: Infinity }[key];
    if (by === undefined) return false;
    const to = Math.max(0, Math.min(doc.count - 1, from + by));
    choose(doc.pages[to].n, { range: e.shiftKey });
    return true;
  }

  $('pages-view').addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false }); // the browser would zoom
  $('pages-left').onclick = () => turn(-1);
  $('pages-right').onclick = () => turn(1);
  $('pages-straighten').onclick = straighten;
  $('pages-delete').onclick = remove;
  $('pages-back').onclick = () => step(-1);
  $('pages-on').onclick = () => step(1);
  $('pages-undo').onclick = () => undo(true);
  $('pages-done').onclick = close;

  return {
    open, close, onKey,
    isOpen: () => !!doc,
    chosen: () => (doc ? inOrder().map(({ n }) => placeOf(n) + 1) : []), // page numbers
  };
}
