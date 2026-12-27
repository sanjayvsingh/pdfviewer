// Adding text, ticks and signatures to pages. While a file has its `adding` bar open, the page
// is drawn without what PDF View added, and boxes over the page show that instead, so they
// can be dragged, typed in and taken away. Every change goes to the engine at once.
//
// Each page's layer has its `place`, the document and page. Each box has its `stamp`, as in
// stamps.js, and `saved`, the one the engine has. doc.undo and doc.redo are lists of changes,
// { i, name, from, to }, where from or to is null if there was, or is, nothing.
import { PAD, LINE, BASE, TICK, isPlain, paint } from './stamps.js';
import { askSignature } from './signature.js';

const FONT = 'Helvetica, Arial, "Liberation Sans", sans-serif';
const PICTURE_DPI = 600, WIDEST = 4000; // for letters that other programs may not have
const HINTS = { text: 'where the text goes', tick: 'where the tick goes' };

// host has what main.js does: { $, view, engine, current, sizeOf, notice, setChanged, refresh,
// visiblePage, goToPage, enlarge, watchBack, showBars }.
export function makeAdding(host) {
  const { $, view, engine, current, sizeOf, notice, setChanged } = host;
  let tool = 'text', selected = null, editing = null, drag = null;
  const style = { size: 12, color: [0, 0, 0] };

  // ---------- measures ----------
  const pen = document.createElement('canvas').getContext('2d');
  function measure(text, size) {
    pen.font = `100px ${FONT}`;
    const lines = text.split('\n');
    return { w: Math.max(size * 0.6, ...lines.map((l) => (pen.measureText(l).width * size) / 100)) + PAD * 2 + 0.5, h: lines.length * size * LINE + PAD * 2 };
  }

  // What the engine needs. Letters that aren't in the standard font go along as a picture.
  function forEngine(stamp) {
    if (stamp.kind !== 'text' || isPlain(stamp.text)) return stamp;
    const scale = Math.min(PICTURE_DPI / 72, WIDEST / stamp.w, WIDEST / stamp.h), width = Math.ceil(stamp.w * scale), height = Math.ceil(stamp.h * scale);
    const draw = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    draw.font = `${stamp.size * scale}px ${FONT}`;
    draw.fillStyle = `rgb(${stamp.color})`;
    stamp.text.split('\n').forEach((line, i) => draw.fillText(line, PAD * scale, (PAD + (i * LINE + BASE) * stamp.size) * scale));
    const { data } = draw.getImageData(0, 0, width, height);
    const pixels = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(stamp.text) ? data : null; // emoji have colors of their own
    return { ...stamp, image: { width, height, pixels, alpha: Uint8Array.from({ length: width * height }, (_, i) => data[i * 4 + 3]) } };
  }

  // ---------- the boxes ----------
  function load(d, i) {
    const p = d.mounted.get(i);
    if (!p || p.stampJob) return p?.stampJob;
    const job = p.stampJob = engine('stamps', { id: d.id, index: i }).then((list) => {
      if (p.stampJob !== job) return;
      if (!list || !d.adding || d.mounted.get(i) !== p) { p.stampJob = null; return; }
      const layer = document.createElement('div');
      layer.className = 'stamps';
      layer.place = { d, i };
      layer.onclick = (e) => { if (e.target === layer) clickPage(layer, e); };
      p.stamps = layer;
      layer.append(...list.map((stamp) => makeBox(layer, stamp, stamp)));
      p.div.append(layer);
    }).catch((e) => {
      if (p.stampJob === job) p.stampJob = null; // so it's tried again
      notice(`${d.name}: ${e.message}`);
    });
    return job;
  }

  function drop(p) {
    p.stamps?.remove();
    p.stamps = p.stampJob = null;
  }

  // From this page's drawing on, its boxes aren't needed.
  function drawn(d, i) {
    if (!d.adding) drop(d.mounted.get(i));
  }

  // For when the page is about to go, and its boxes with it.
  function leave(d, i) {
    const isThere = (box) => box?.layer.place.d === d && box.layer.place.i === i;
    if (isThere(drag?.box)) cancelDrag();
    if (isThere(editing)) endEdit();
    if (isThere(selected)) select(null);
  }

  function makeBox(layer, stamp, saved) {
    const box = document.createElement('div'), remove = document.createElement('button');
    Object.assign(box, { className: 'stamp', tabIndex: 0, layer, saved });
    box.role = 'group';
    if (stamp.kind === 'text') {
      box.text = document.createElement('textarea');
      Object.assign(box.text, { readOnly: true, tabIndex: -1, wrap: 'off', rows: 1, spellcheck: false, ariaLabel: 'Text' });
      box.text.oninput = () => {
        fit(box);
        setChanged(layer.place.d, true);
      };
      box.text.onblur = (e) => {
        const isAway = document.activeElement === box.text; // in another window, and it goes on after that
        if (editing === box && !isAway && !$('add-bar').contains(e.relatedTarget)) endEdit();
      };
      box.append(box.text);
    } else {
      const canvas = document.createElement('canvas'), size = document.createElement('div');
      size.className = 'size';
      box.append(canvas, size);
    }
    Object.assign(remove, { className: 'remove', textContent: '✕', title: 'Remove (Delete)', ariaLabel: 'Remove', tabIndex: -1 });
    remove.onclick = () => removeBox(box);
    box.append(remove);
    box.onfocus = () => select(box);
    box.onpointerdown = (e) => startDrag(box, e);
    box.onpointermove = moveDrag;
    box.onpointerup = endDrag;
    // Or the browser takes the end of a quick drag for a flick, and ignores the next tap.
    box.addEventListener('touchmove', (e) => { if (drag?.moved && e.cancelable) e.preventDefault(); }, { passive: false });
    box.onpointercancel = cancelDrag;
    box.onclick = () => { if (box.tapped) beginEdit(box); };
    update(box, stamp);
    return box;
  }

  function update(box, stamp) {
    const { d, i } = box.layer.place, [W, H] = sizeOf(d, i), older = box.stamp;
    box.stamp = stamp;
    Object.assign(box.style, { left: `${(stamp.x / W) * 100}%`, top: `${(stamp.y / H) * 100}%`, width: `${(stamp.w / W) * 100}%`, height: `${(stamp.h / H) * 100}%` });
    if (box.text) {
      if (editing !== box) box.text.value = stamp.text;
      box.text.style.fontSize = `calc(var(--pt) * ${stamp.size}px)`;
      box.text.style.color = `rgb(${stamp.color})`;
      box.ariaLabel = `Text: ${stamp.text}`;
    } else {
      box.ariaLabel = isTick(stamp) ? 'Tick' : 'Signature';
      if (!older || older.color !== stamp.color) paint(box.querySelector('canvas'), stamp, isTick(stamp) ? 100 : 900);
    }
  }
  const isTick = (stamp) => stamp.kind === 'ink' && JSON.stringify(stamp.strokes) === JSON.stringify(TICK.strokes);

  // The stamp with another text or size, moved if it would be cut off at the edge of the page.
  function resized(box, text, size) {
    const { place } = box.layer, [W, H] = sizeOf(place.d, place.i), { w, h } = measure(text, size), older = box.tooLarge;
    box.tooLarge = w > W ? 'wide' : h > H ? 'tall' : '';
    if (box.tooLarge && box.tooLarge !== older) {
      notice(w > W ? 'This line is wider than the page, so its end will be cut off. Press Enter where the next line starts, or make it smaller.'
        : 'This text is taller than the page, so its end will be cut off. Put the rest on another page, or make it smaller.');
    }
    return inside(place, { ...box.stamp, ...(editing === box ? box.start : null), size, w, h });
  }

  // Makes room for what is being typed, and for the cursor.
  function fit(box) {
    const stamp = resized(box, box.text.value, box.stamp.size);
    update(box, { ...stamp, w: stamp.w + (editing === box ? stamp.size * 0.5 : 0) });
  }

  function select(box) {
    if (selected === box) return;
    if (editing && editing !== box) endEdit();
    selected?.classList.remove('chosen');
    selected = box;
    box?.classList.add('chosen');
    showStyle();
  }

  // ---------- changing things ----------
  const redraw = (d, i) => d.redraw.pages.set(i, (d.redraw.pages.get(i) ?? 0) + 1);

  // `record` is the entry of doc.undo or doc.redo that this comes from, if any.
  function commit({ d, i }, from, to, record = null) {
    const { name } = to ?? from, entry = record || { i, name, from, to };
    if (!record) {
      (d.undo ??= []).push(entry);
      d.redo = [];
    }
    d.edits++;
    redraw(d, i);
    setChanged(d, true);
    showStyle();
    engine('setStamp', { id: d.id, index: i, name, stamp: to && forEngine(to) }).then(({ alsoOn = [] }) => {
      d.failed = null;
      if (alsoOn.length) showAlso(d, alsoOn);
    }, (e) => {
      d.failed = e.message;
      notice(`${d.name}: ${e.message}`);
      for (const list of [d.undo, d.redo]) if (list?.includes(entry)) list.splice(list.indexOf(entry), 1);
      reload(d, i); // back to what the file has
      showStyle();
    });
  }

  function reload(d, i) {
    const p = d.mounted.get(i);
    if (!p) return;
    leave(d, i);
    drop(p);
    if (d.adding) load(d, i);
  }

  // In a few files, pages share one list of what lies on top of them.
  function showAlso(d, pages) {
    for (const i of pages) { redraw(d, i); reload(d, i); }
    if (!d.saidAlso) notice(`${d.name} is made so that what you add also shows on ${pages.length > 1 ? `${pages.length} other pages` : `page ${pages[0] + 1}`}.`);
    d.saidAlso = true;
    host.refresh();
  }

  // Puts a changed stamp in its box, and in the file.
  function change(box, stamp) {
    update(box, stamp);
    commit(box.layer.place, box.saved, stamp);
    box.saved = stamp;
    box.wasChanged = true;
  }

  function removeBox(box) {
    if (editing === box) {
      editing = null;
      if (!box.saved && !box.wasChanged) setChanged(box.layer.place.d, false);
    }
    if (selected === box) select(null);
    if (box.saved) commit(box.layer.place, box.saved, null);
    box.remove();
    current()?.scroller.focus({ preventScroll: true });
  }

  function step(back) {
    endEdit();
    const d = current(), entry = (back ? d?.undo : d?.redo)?.pop();
    if (!entry) return;
    ((back ? d.redo : d.undo) ?? []).push(entry);
    const { i, name } = entry, to = back ? entry.from : entry.to;
    commit({ d, i }, back ? entry.to : entry.from, to, entry);
    const p = d.mounted.get(i);
    if (!p?.stamps) { // the engine has it by the time it's asked
      if (p) p.stampJob = null;
      host.goToPage(i + 1);
      if (d.mounted.has(i)) load(d, i);
      return;
    }
    let box = [...p.stamps.children].find((b) => b.stamp.name === name);
    if (!to) { if (selected === box) select(null); box?.remove(); return; }
    if (box) { update(box, to); box.saved = to; } else p.stamps.append(box = makeBox(p.stamps, to, to));
    box.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    select(box);
    showStyle();
  }

  // ---------- typing ----------
  function beginEdit(box) {
    if (editing === box) return;
    select(box);
    editing = box;
    box.wasChanged = box.layer.place.d.changed;
    box.start = { x: box.stamp.x, y: box.stamp.y };
    box.classList.add('editing');
    box.text.readOnly = false;
    fit(box);
    box.text.focus({ preventScroll: true });
    box.text.setSelectionRange(1e6, 1e6);
    host.enlarge(box.text, box.layer.place.d);
  }

  // Stores what is being typed, if anything.
  function store() {
    const box = editing;
    if (!box) return;
    const text = box.text.value.replace(/\t/g, '    ').replace(/[\0-\x09\x0b-\x1f]/g, ''), { saved } = box, { d } = box.layer.place;
    if (!text.trim() || (saved && text === saved.text)) {
      if (saved && !text.trim()) { commit(box.layer.place, saved, null); box.saved = null; box.wasChanged = true; }
      else if (!box.wasChanged) setChanged(d, false); // typed, and put back
      return;
    }
    const stamp = { ...resized(box, text, box.stamp.size), text };
    commit(box.layer.place, saved, stamp);
    box.saved = box.stamp = stamp;
    box.wasChanged = true;
  }

  function endEdit() {
    const box = editing;
    if (!box) return;
    store();
    editing = null;
    box.classList.remove('editing');
    box.text.readOnly = true;
    if (box.saved) { update(box, box.saved); return; }
    if (selected === box) select(null);
    box.remove();
  }

  // ---------- placing ----------
  const newName = () => `pdf-view-${crypto.randomUUID()}`;
  // Keeps it on the page.
  function inside({ d, i }, stamp) {
    const [W, H] = sizeOf(d, i);
    return { ...stamp, x: Math.max(0, Math.min(stamp.x, W - Math.min(stamp.w, W))), y: Math.max(0, Math.min(stamp.y, H - Math.min(stamp.h, H))) };
  }
  function place(layer, stamp) {
    const box = makeBox(layer, inside(layer.place, { name: newName(), color: style.color, ...stamp }), null);
    layer.append(box);
    return box;
  }
  function pointOn(layer, x, y) {
    const box = layer.getBoundingClientRect(), [W, H] = sizeOf(layer.place.d, layer.place.i);
    return [((x - box.left) / box.width) * W, ((y - box.top) / box.height) * H];
  }

  function clickPage(layer, e) {
    endEdit();
    select(null);
    const [x, y] = pointOn(layer, e.clientX, e.clientY), { size } = style;
    if (tool === 'text') beginEdit(place(layer, { kind: 'text', text: '', size, x: x - PAD, y: y - (size * LINE) / 2 - PAD, ...measure('', size) }));
    else if (tool === 'tick') {
      const box = place(layer, { kind: 'ink', strokes: TICK.strokes, pen: TICK.pen, x: x - size / 2, y: y - size / 2, w: size, h: size });
      change(box, box.stamp);
      box.focus({ preventScroll: true });
    }
  }

  async function sign() {
    endEdit();
    setTool(null);
    const d = current(), signature = await askSignature();
    if (!signature || d !== current() || !d.adding) return;
    if (signature.lost) notice("The signature couldn't be kept for next time. This browser's storage is full or turned off.");
    const i = host.visiblePage();
    await load(d, i);
    const layer = d.mounted.get(i)?.stamps;
    if (!layer) return;
    // In the middle of what is in sight.
    const { ratio, lost, ...rest } = signature, [W] = sizeOf(d, i), a = layer.getBoundingClientRect(), b = d.scroller.getBoundingClientRect();
    const mid = (lo1, lo2, hi1, hi2) => (Math.max(lo1, lo2) + Math.min(hi1, hi2)) / 2;
    const [x, y] = pointOn(layer, mid(a.left, b.left, a.right, b.right), mid(a.top, b.top, a.bottom, b.bottom));
    const w = Math.min(170, W * 0.4, 70 / ratio), h = w * ratio, box = place(layer, { ...rest, x: x - w / 2, y: y - h / 2, w, h });
    change(box, box.stamp);
    box.focus({ preventScroll: true });
  }

  function startDrag(box, e) {
    box.tapped = false;
    if (e.button || !e.isPrimary || editing === box || e.target.closest('.remove')) return;
    const was = selected === box;
    select(box);
    box.focus({ preventScroll: true });
    box.setPointerCapture(e.pointerId);
    drag = { box, x: e.clientX, y: e.clientY, stamp: box.stamp, was, moved: false, resize: e.target.classList.contains('size') };
  }

  function moveDrag(e) {
    if (!drag || drag.box !== e.currentTarget) return;
    const { box, stamp } = drag, { layer } = box, [W, H] = sizeOf(layer.place.d, layer.place.i), scale = W / layer.getBoundingClientRect().width;
    const dx = (e.clientX - drag.x) * scale, dy = (e.clientY - drag.y) * scale;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.moved = true;
    if (drag.resize) {
      const ratio = stamp.h / stamp.w, w = Math.max(6, Math.min(stamp.w + Math.max(dx, dy / ratio), W - stamp.x, (H - stamp.y) / ratio));
      update(box, { ...stamp, w, h: w * ratio });
    } else update(box, inside(layer.place, { ...stamp, x: stamp.x + dx, y: stamp.y + dy }));
  }

  function cancelDrag() {
    if (drag) update(drag.box, drag.stamp);
    drag = null;
  }
  // Two fingers zoom instead.
  view.addEventListener('pointerdown', (e) => { if (!e.isPrimary) cancelDrag(); }, true);

  function endDrag() {
    if (!drag) return;
    const { box, was, moved } = drag;
    drag = null;
    if (moved) change(box, box.stamp); else box.tapped = was && !!box.text;
  }

  view.addEventListener('keydown', (e) => {
    const box = e.target.closest?.('.stamp');
    if (!box || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    const { stamp } = box, far = e.shiftKey ? 10 : 1;
    const by = { ArrowLeft: [-far, 0], ArrowRight: [far, 0], ArrowUp: [0, -far], ArrowDown: [0, far] }[e.key];
    if (e.key === 'Escape') {
      if (editing === box) { endEdit(); if (box.isConnected) box.focus({ preventScroll: true }); }
      else select(null);
      if (!selected) current().scroller.focus({ preventScroll: true });
    } else if (editing === box) return;
    else if (e.key === 'Delete' || e.key === 'Backspace') removeBox(box);
    else if (e.key === 'Enter' && box.text) beginEdit(box);
    else if (by) {
      const { d } = box.layer.place, last = d.undo?.at(-1), more = last?.nudged && last.name === stamp.name && !d.redo?.length;
      change(box, inside(box.layer.place, { ...stamp, x: stamp.x + by[0], y: stamp.y + by[1] }));
      const now = d.undo.at(-1);
      now.nudged = true;
      if (more) { now.from = last.from; d.undo.splice(-2, 1); } // undone in one go
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });

  // ---------- the bar ----------
  function setTool(to) {
    tool = to;
    for (const id of ['text', 'tick']) $(`add-${id}`).ariaPressed = String(tool === id);
    const isTouch = matchMedia('(pointer: coarse)').matches; // there's less room on phones
    $('add-hint').textContent = tool ? (isTouch ? 'Tap where it goes.' : `Click on the page ${HINTS[tool]}.`) : (isTouch ? 'Drag it into place.' : 'Click something you added to change it, or drag it.');
  }
  for (const id of ['text', 'tick']) {
    $(`add-${id}`).onclick = () => { endEdit(); select(null); setTool(tool === id ? null : id); };
  }
  $('add-sign').onclick = sign;
  $('add-undo').onclick = () => step(true);
  $('add-done').onclick = () => close();

  // Shows the size and color of what is selected, or else of what comes next.
  function showStyle() {
    const d = current(), stamp = selected?.stamp, size = Math.round((stamp ? stamp.size ?? stamp.w : style.size) * 10) / 10, color = String(stamp?.color ?? style.color);
    const choose = (id, value, label) => {
      const list = $(id);
      list.querySelector('.odd')?.remove();
      if (![...list.options].some((o) => o.value === value)) { const odd = new Option(label, value); odd.className = 'odd'; list.add(odd); }
      list.value = value;
    };
    $('add-size').disabled = !!stamp && !stamp.size && !isTick(stamp);
    if (!$('add-size').disabled) choose('add-size', String(size), size);
    choose('add-color', color, 'Other');
    $('add-undo').disabled = !d?.undo?.length;
  }

  function restyle(change1) {
    const box = editing ?? selected;
    if (box) {
      if (editing) store();
      let stamp = { ...box.stamp, ...change1 };
      if (box.text) stamp = { ...resized(box, box.text.value, stamp.size), color: stamp.color };
      else if (change1.size) { delete stamp.size; stamp.w = stamp.h = change1.size; stamp = inside(box.layer.place, stamp); }
      if (box.saved) change(box, stamp); else update(box, stamp);
      if (editing) { fit(box); box.text.focus({ preventScroll: true }); }
    }
  }
  $('add-size').onchange = () => { style.size = +$('add-size').value; restyle({ size: style.size }); };
  $('add-color').onchange = () => { style.color = $('add-color').value.split(',').map(Number); restyle({ color: style.color }); };

  function open() {
    const d = current();
    d.adding = d.canSave = true;
    if (!d.form) engine('form', { id: d.id }).then((form) => { d.form ??= form; }).catch(() => {}); // to know if it's signed
    setTool('text');
    for (const i of d.mounted.keys()) load(d, i);
    host.showBars();
    host.refresh();
  }

  function close() {
    const d = current();
    if (!d?.adding) return;
    endEdit();
    select(null);
    d.adding = false;
    // Fields are known by their places, which can change.
    for (const p of d.mounted.values()) { p.fields?.remove(); p.fields = p.fieldJob = null; }
    d.scroller.focus({ preventScroll: true });
    host.showBars();
    host.refresh();
  }

  // For the file on show.
  function showBar() {
    const d = current(), isOpen = !!d?.adding;
    if (selected && selected.layer.place.d !== d) select(null);
    $('add').ariaPressed = String(isOpen);
    $('add-bar').hidden = !isOpen;
    d?.scroller.classList.toggle('adding', isOpen);
    host.watchBack('add', isOpen, close);
    showStyle();
  }

  return { open, close, load, drawn, leave, store, showBar, undo: () => step(true), redo: () => step(false) };
}
