// Adding text, ticks, shapes and signatures to pages. While a file has its `adding` bar open, the page
// is drawn without what PDF View added, and boxes over the page show that instead, so they
// can be dragged, typed in and taken away. Every change goes to the engine at once.
//
// Each page's layer has its `place`, the document and page. Each box has its `stamp`, as in
// stamps.js, and `saved`, the one the engine has. doc.undo and doc.redo are lists of changes,
// { i, name, from, to }, where from or to is null if there was, or is, nothing.
import { PAD, LINE, TICK, fontOf, isPlain, paint, marginOf, between, endsOf, shapePaths } from './stamps.js';
import { askSignature } from './signature.js';

const PICTURE_DPI = 600, WIDEST = 4000; // for letters that other programs may not have
const HINTS = { text: 'where the text goes', tick: 'where the tick goes' };
const SHAPES = { rect: 'Rectangle', oval: 'Oval', arrow: 'Arrow' };
const TOOLS = [...Object.keys(HINTS), ...Object.keys(SHAPES)];
const SHORTEST = 6; // points a shape goes at least, or as many pixels when zoomed in
const COLORS = {
  Black: [0, 0, 0], Gray: [95, 99, 104], Red: [200, 0, 0], Orange: [230, 110, 0],
  Green: [0, 128, 50], Blue: [0, 51, 160], 'Light blue': [30, 136, 229], Purple: [120, 40, 160],
};

// host has what main.js does: { $, view, engine, current, sizeOf, notice, setChanged, refresh,
// visiblePage, goToPage, enlarge, watchBack, showBars }.
export function makeAdding(host) {
  const { $, view, engine, current, sizeOf, notice, setChanged } = host;
  let tool = 'text', selected = null, editing = null, drag = null, top = 0;
  const style = { size: 12, font: 'sans', pen: 2, color: COLORS.Black };

  // ---------- measures ----------
  const pen = document.createElement('canvas').getContext('2d');
  function measure(text, { size, font }) {
    pen.font = `100px ${fontOf({ font }).css}`;
    const lines = text.split('\n');
    return { w: Math.max(size * 0.6, ...lines.map((l) => (pen.measureText(l).width * size) / 100)) + PAD * 2 + 0.5, h: lines.length * size * LINE + PAD * 2 };
  }

  // What the engine needs. Letters that aren't in the standard font go along as a picture.
  function forEngine(stamp) {
    if (stamp.kind !== 'text' || isPlain(stamp.text)) return stamp;
    const scale = Math.min(PICTURE_DPI / 72, WIDEST / stamp.w, WIDEST / stamp.h), width = Math.ceil(stamp.w * scale), height = Math.ceil(stamp.h * scale);
    const draw = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    const { css, base } = fontOf(stamp);
    draw.font = `${stamp.size * scale}px ${css}`;
    draw.fillStyle = `rgb(${stamp.color})`;
    stamp.text.split('\n').forEach((line, i) => draw.fillText(line, PAD * scale, (PAD + (i * LINE + base) * stamp.size) * scale));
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
      layer.onclick = (e) => { if (e.target === layer && !layer.isBusy) clickPage(layer, e); };
      layer.onpointerdown = (e) => startDrawing(layer, e);
      watchDrag(layer);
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
    if (isThere(drag)) cancelDrag();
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
    } else if (stamp.kind === 'shape') {
      const make = (name) => document.createElementNS('http://www.w3.org/2000/svg', name);
      box.classList.add('shape');
      box.lines = Object.fromEntries(['line', 'head', 'hit'].map((name) => [name, make('path')])); // hit is wider, and not seen
      for (const [name, path] of Object.entries(box.lines)) path.classList.add(name);
      const picture = make('svg');
      picture.setAttribute('preserveAspectRatio', 'none');
      picture.append(...Object.values(box.lines));
      box.ends = (stamp.shape === 'arrow' ? [0, 1] : [1]).map((n) => {
        const end = document.createElement('div');
        Object.assign(end, { className: stamp.shape === 'arrow' ? 'tip' : 'size', end: n });
        return end;
      });
      box.append(picture, ...box.ends);
    } else {
      const canvas = document.createElement('canvas'), size = document.createElement('div');
      size.className = 'size';
      box.append(canvas, size);
    }
    Object.assign(remove, { className: 'remove', title: 'Remove (Delete)', ariaLabel: 'Remove', tabIndex: -1 });
    remove.append(document.getElementById('cross').content.cloneNode(true));
    remove.onclick = () => removeBox(box);
    box.append(remove);
    box.onfocus = () => select(box);
    box.onpointerdown = (e) => startDrag(box, e);
    watchDrag(box);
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
      box.text.style.fontFamily = fontOf(stamp).css;
      box.text.style.fontSize = `calc(var(--pt) * ${stamp.size}px)`;
      box.text.style.color = `rgb(${stamp.color})`;
      box.ariaLabel = `Text: ${stamp.text}`;
    } else if (box.lines) {
      const { line, head } = shapePaths(stamp), d1 = line.flat().join(' '), d2 = head?.flat().join(' ') ?? '', color = `rgb(${stamp.color})`;
      const set = (el, values) => { for (const [name, value] of Object.entries(values)) el.setAttribute(name, value); };
      set(box.querySelector(':scope > svg'), { viewBox: `0 0 ${stamp.w} ${stamp.h}` });
      set(box.lines.line, { d: d1, fill: 'none', stroke: color, 'stroke-width': stamp.pen, 'stroke-linecap': stamp.shape === 'arrow' ? 'round' : 'butt' });
      set(box.lines.head, { d: d2, fill: color });
      set(box.lines.hit, { d: `${d1} ${d2}` });
      if (stamp.shape === 'arrow') endsOf(stamp).forEach(([x, y], n) => Object.assign(box.ends[n].style, { left: `${(x / stamp.w) * 100}%`, top: `${(y / stamp.h) * 100}%` }));
      box.ariaLabel = SHAPES[stamp.shape];
    } else {
      box.ariaLabel = isTick(stamp) ? 'Tick' : 'Signature';
      if (!older || older.color !== stamp.color) paint(box.querySelector('canvas'), stamp, isTick(stamp) ? 100 : 900);
    }
  }
  const isTick = (stamp) => stamp.kind === 'ink' && JSON.stringify(stamp.strokes) === JSON.stringify(TICK.strokes);

  // The stamp with another text, size or font, moved if it would be cut off at the edge of the page.
  function resized(box, text, { size, font } = box.stamp) {
    const { place } = box.layer, [W, H] = sizeOf(place.d, place.i), { w, h } = measure(text, { size, font }), older = box.tooLarge;
    box.tooLarge = w > W ? 'wide' : h > H ? 'tall' : '';
    if (box.tooLarge && box.tooLarge !== older) {
      notice(w > W ? 'This line is wider than the page, so its end will be cut off. Press Enter where the next line starts, or make it smaller.'
        : 'This text is taller than the page, so its end will be cut off. Put the rest on another page, or make it smaller.');
    }
    return inside(place, { ...box.stamp, ...(editing === box ? box.start : null), size, font, w, h });
  }

  // Makes room for what is being typed, and for the cursor.
  function fit(box) {
    const stamp = resized(box, box.text.value);
    update(box, { ...stamp, w: stamp.w + (editing === box ? stamp.size * 0.5 : 0) });
  }

  function select(box) {
    if (selected === box) return;
    if (editing && editing !== box) endEdit();
    selected?.classList.remove('chosen');
    selected = box;
    box?.classList.add('chosen');
    if (box && SHAPES[tool]) setTool(null); else showStyle(); // its dots work again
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
    engine('setStamp', { id: d.id, index: i, name, stamp: to && forEngine(to) }).then(({ alsoOn = [], isMoved }) => {
      d.failed = null;
      const box = to && !isMoved && [...d.mounted.get(i)?.stamps?.children ?? []].find((b) => b.stamp.name === name);
      if (box) box.style.zIndex = ++top; // as in the file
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
    cancelDrag();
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
    const stamp = { ...resized(box, text), text };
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
    box.style.zIndex = ++top;
    layer.append(box);
    return box;
  }
  function pointOn(layer, x, y) {
    const box = layer.getBoundingClientRect(), [W, H] = sizeOf(layer.place.d, layer.place.i);
    return [((x - box.left) / box.width) * W, ((y - box.top) / box.height) * H];
  }

  function clickPage(layer, e) {
    if (!layer.place.d.adding) return;
    endEdit();
    select(null);
    const [x, y] = pointOn(layer, e.clientX, e.clientY), { size, font } = style;
    if (tool === 'text') beginEdit(place(layer, { kind: 'text', text: '', size, font, x: x - PAD, y: y - (size * LINE) / 2 - PAD, ...measure('', style) }));
    else if (tool === 'tick') {
      const box = place(layer, { kind: 'ink', strokes: TICK.strokes, pen: TICK.pen, x: x - size / 2, y: y - size / 2, w: size, h: size });
      change(box, box.stamp);
      box.focus({ preventScroll: true });
    }
  }

  // Chooses the new shape too, which puts the tool away. So the next click lets go of it, and
  // a finger scrolls the page again.
  function finishShape(box) {
    change(box, box.stamp);
    select(box);
    box.focus({ preventScroll: true });
  }

  // For a click without dragging: a shape of a handy size, or an arrow that points there.
  function placeShape(layer, about, [x, y]) {
    if (about.shape !== 'arrow') return place(layer, between(about, [x - 50, y - 30], [x + 50, y + 30]));
    const tail = [x - 70, y + 45], fits = onPage(layer, tail, about);
    const from = tail.map((v, i) => (v === fits[i] ? v : 2 * [x, y][i] - v)); // or from the other side
    return place(layer, between(about, onPage(layer, from, about), [x, y]));
  }

  // Drawing a shape: it goes from where the drag starts to where it ends.
  function startDrawing(layer, e) {
    if (e.target !== layer || !e.isPrimary) return;
    layer.isBusy = $('color-menu').matches(':popover-open'); // a click that closes it does nothing else
    if (layer.isBusy || e.button || !SHAPES[tool]) return;
    endEdit();
    select(null);
    layer.setPointerCapture(e.pointerId);
    const about = { kind: 'shape', shape: tool, pen: style.pen }, from = onPage(layer, pointOn(layer, e.clientX, e.clientY), about);
    drag = { owner: layer, layer, x: e.clientX, y: e.clientY, about, from, moved: false, slip: e.pointerType === 'touch' ? 14 : 6 };
  }

  // The nearest spot where a shape's line still fits on the page.
  function onPage(layer, spot, about) {
    const size = sizeOf(layer.place.d, layer.place.i), m = marginOf(about);
    return spot.map((v, i) => Math.max(m, Math.min(v, size[i] - m)));
  }

  // The same, or with Shift, one that makes a square, a circle, or a neat angle.
  function aim(layer, spot, about, from, isNeat) {
    const to = onPage(layer, spot, about);
    if (!isNeat) return to;
    const size = sizeOf(layer.place.d, layer.place.i), m = marginOf(about), by = to.map((v, i) => v - from[i]);
    const turn = Math.round((Math.atan2(by[1], by[0]) * 4) / Math.PI) * Math.PI / 4;
    const way = about.shape === 'arrow' ? [Math.cos(turn), Math.sin(turn)] : by.map((v) => (v < 0 ? -1 : 1));
    const far = about.shape === 'arrow' ? by[0] * way[0] + by[1] * way[1] : Math.max(...by.map(Math.abs));
    const room = way.map((v, i) => (Math.abs(v) < 1e-6 ? Infinity : (v < 0 ? from[i] - m : size[i] - m - from[i]) / Math.abs(v)));
    return from.map((v, i) => v + way[i] * Math.min(far, ...room));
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

  // `owner` is what the pointer went down on: a box, or the layer for a new shape.
  function watchDrag(owner) {
    owner.onpointermove = moveDrag;
    owner.onpointerup = endDrag;
    owner.onpointercancel = cancelDrag;
    // Or the browser takes the end of a quick drag for a flick, and ignores the next tap.
    owner.addEventListener('touchmove', (e) => { if (drag?.owner === owner && drag.moved && e.cancelable) e.preventDefault(); }, { passive: false });
  }

  function startDrag(box, e) {
    box.tapped = false;
    if (e.button || !e.isPrimary || editing === box || e.target.closest('.remove')) return;
    const was = selected === box;
    select(box);
    box.focus({ preventScroll: true });
    box.setPointerCapture(e.pointerId);
    drag = { owner: box, layer: box.layer, box, x: e.clientX, y: e.clientY, stamp: box.stamp, was, moved: false, resize: e.target.classList.contains('size'), end: e.target.end };
  }

  function moveDrag(e) {
    if (!drag || drag.owner !== e.currentTarget) return;
    const { box, stamp, layer } = drag, [W, H] = sizeOf(layer.place.d, layer.place.i), scale = W / layer.getBoundingClientRect().width;
    const dx = (e.clientX - drag.x) * scale, dy = (e.clientY - drag.y) * scale;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < (drag.slip ?? 4)) return;
    drag.moved = true;
    if (drag.from || drag.end !== undefined) { // a new shape, or one end of an older one
      const about = stamp ?? drag.about, ends = stamp && endsOf(stamp).map(([x, y]) => [stamp.x + x, stamp.y + y]);
      const from = drag.from ?? ends[1 - drag.end], old = ends?.[drag.end]; // an end keeps its distance from the pointer
      const to = aim(layer, old ? [old[0] + dx, old[1] + dy] : pointOn(layer, e.clientX, e.clientY), about, from, e.shiftKey);
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) < SHORTEST * Math.min(1, scale)) return;
      const both = drag.end === 0 ? [to, from] : [from, to];
      if (box) update(box, between(box.stamp, ...both)); else drag.box = place(layer, between(about, ...both));
    } else if (drag.resize) {
      const ratio = stamp.h / stamp.w, w = Math.max(6, Math.min(stamp.w + Math.max(dx, dy / ratio), W - stamp.x, (H - stamp.y) / ratio));
      update(box, { ...stamp, w, h: w * ratio });
    } else update(box, inside(layer.place, { ...stamp, x: stamp.x + dx, y: stamp.y + dy }));
  }

  function cancelDrag() {
    const { box, stamp, from, layer } = drag ?? {};
    drag = null;
    if (from) layer.isBusy = true; // letting go afterwards isn't a click
    if (stamp) update(box, stamp); else box?.remove();
  }
  // Two fingers zoom instead.
  view.addEventListener('pointerdown', (e) => { if (!e.isPrimary) cancelDrag(); }, true);
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !drag) return;
    cancelDrag(); // and nothing else
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  function endDrag() {
    if (!drag) return;
    const { box, was, moved, from, about, layer } = drag;
    drag = null;
    if (from) {
      layer.isBusy = true; // for the click that may follow
      if (box || !moved) finishShape(box ?? placeShape(layer, about, from));
    } else if (moved) change(box, box.stamp); else box.tapped = was && !!box.text;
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
    for (const id of TOOLS) $(`add-${id}`).ariaPressed = String(tool === id);
    view.classList.toggle('drawing', !!SHAPES[tool]);
    const isTouch = matchMedia('(pointer: coarse)').matches; // there's less room on phones
    $('add-hint').textContent = SHAPES[tool] ? 'Drag on the page to draw it.' : tool ? (isTouch ? 'Tap where it goes.' : `Click on the page ${HINTS[tool]}.`) : (isTouch ? 'Drag it into place.' : 'Click something you added to change it, or drag it.');
    showStyle();
  }
  for (const id of TOOLS) {
    $(`add-${id}`).onclick = () => { endEdit(); select(null); setTool(tool === id ? null : id); };
  }
  $('add-sign').onclick = sign;
  $('add-undo').onclick = () => step(true);
  $('add-done').onclick = () => close();

  // Shows how what is selected looks, or else what comes next.
  function showStyle() {
    const d = current(), stamp = selected?.stamp, now = stamp ?? style, isShape = stamp ? stamp.kind === 'shape' : !!SHAPES[tool];
    const choose = (id, value) => {
      const list = $(id);
      list.querySelector('.odd')?.remove();
      if (![...list.options].some((o) => o.value === value)) { const odd = new Option(value, value); odd.className = 'odd'; list.add(odd); }
      list.value = value;
    };
    // Shapes have other lists, in the same place. They stay after that, so the bar doesn't jump.
    if (stamp || tool) for (const [id, isOn] of [['for-text', !isShape], ['for-shapes', isShape]]) $(id).classList.toggle('off', !isOn);
    $('add-font').disabled = !!stamp && stamp.kind !== 'text';
    $('add-size').disabled = !!stamp && stamp.kind !== 'text' && !isTick(stamp);
    if (!$('add-font').disabled) $('add-font').value = now.font ?? 'sans';
    if (!$('add-size').disabled) choose('add-size', String(Math.round((now.size ?? now.w) * 10) / 10));
    if (isShape) choose('add-pen', String(Math.round(now.pen * 10) / 10));
    const name = Object.keys(COLORS).find((c) => String(COLORS[c]) === String(now.color)) ?? 'Other';
    $('color-now').style.background = `rgb(${now.color})`;
    $('add-color').title = $('add-color').ariaLabel = `Color: ${name}`;
    for (const button of $('color-menu').children) button.ariaPressed = String(button.title === name);
    $('add-undo').disabled = !d?.undo?.length;
  }

  function restyle(change1) {
    const box = editing ?? selected;
    Object.assign(style, change1);
    if (!box || Object.entries(change1).every(([key, value]) => String(box.stamp[key]) === String(value))) {
      showStyle();
      if (editing) box.text.focus({ preventScroll: true });
      return;
    }
    if (editing) store();
    let stamp = { ...box.stamp, ...change1 };
    if (box.text) stamp = { ...resized(box, box.text.value, stamp), color: stamp.color };
    else if (change1.size) { delete stamp.size; stamp.w = stamp.h = change1.size; stamp = inside(box.layer.place, stamp); }
    else if (change1.pen) { // its ends stay where they are, if there's room
      const { x, y } = box.stamp, ends = endsOf(box.stamp).map((p) => onPage(box.layer, [x + p[0], y + p[1]], stamp));
      stamp = between(stamp, ...ends);
    }
    if (box.saved) change(box, stamp); else { update(box, stamp); showStyle(); }
    if (editing) { fit(box); box.text.focus({ preventScroll: true }); }
  }
  $('add-font').onchange = () => restyle({ font: $('add-font').value });
  $('add-size').onchange = () => restyle({ size: +$('add-size').value });
  $('add-pen').onchange = () => restyle({ pen: +$('add-pen').value });

  $('color-menu').append(...Object.entries(COLORS).map(([name, color]) => {
    const button = document.createElement('button');
    Object.assign(button, { title: name, ariaLabel: name });
    button.style.setProperty('--swatch', `rgb(${color})`);
    button.onclick = () => {
      $('color-menu').hidePopover();
      restyle({ color });
      if (!editing) selected?.focus({ preventScroll: true });
    };
    return button;
  }));
  $('color-menu').addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'open') return;
    const { left, bottom } = $('add-color').getBoundingClientRect();
    Object.assign($('color-menu').style, { left: `min(${left}px, 100vw - 194px)`, top: `${bottom + 4}px` });
  });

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
    cancelDrag();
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
    if ($('color-menu').matches(':popover-open')) $('color-menu').hidePopover();
    if (selected && selected.layer.place.d !== d) select(null);
    $('add').ariaPressed = String(isOpen);
    $('add-bar').hidden = !isOpen;
    d?.scroller.classList.toggle('adding', isOpen);
    host.watchBack('add', isOpen, close);
    showStyle();
  }

  return { open, close, load, drawn, leave, store, showBar, undo: () => step(true), redo: () => step(false) };
}
