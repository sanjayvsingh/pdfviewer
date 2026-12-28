// The window for signatures: draw one, take it from a photo, or use one from before. They
// are kept in this browser only, if the user wants that. A signature is { kind, strokes, pen }
// or { kind, image }, as in stamps.js, and `ratio`, its height compared to its width.
import { paint } from './stamps.js';

const $ = (id) => document.getElementById(id);
const KEPT = 'signatures', MOST = 6, PEN = 3, INK = [0, 0, 0];
const PHOTO_SIZE = 1000; // pixels across, at most

// ---------- the ones from before ----------
const read = () => { try { return JSON.parse(localStorage.getItem(KEPT)) ?? []; } catch { return []; } };
function keep(list) {
  try { localStorage.setItem(KEPT, JSON.stringify(list)); return true; } catch { return false; }
}

async function pack({ image, ...rest }) {
  if (!image) return rest;
  const canvas = document.createElement('canvas');
  paint(canvas, { kind: 'picture', image, color: INK });
  const png = await new Promise((resolve) => { canvas.toBlob(resolve); });
  let text = '';
  for (const byte of new Uint8Array(await png.arrayBuffer())) text += String.fromCharCode(byte);
  return { ...rest, png: btoa(text) };
}

async function unpack({ png, ...rest }) {
  if (!png) return rest;
  const { data, width, height } = await pixelsOf(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))]));
  return { ...rest, image: { width, height, alpha: Uint8Array.from({ length: width * height }, (_, i) => data[i * 4 + 3]) } };
}

async function pixelsOf(blob, most = Infinity) {
  const picture = await createImageBitmap(blob), scale = Math.min(1, most / Math.max(picture.width, picture.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(picture.width * scale)), Math.max(1, Math.round(picture.height * scale)));
  const draw = canvas.getContext('2d', { willReadFrequently: true });
  draw.imageSmoothingQuality = 'high';
  draw.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return draw.getImageData(0, 0, canvas.width, canvas.height);
}

// ---------- photos ----------
// Leaves only the ink: what is darker than the paper around it, which can be in shadow.
// Returns null if there is hardly any, or if most of it is dark.
export function inkOf({ data, width: W, height: H }) {
  const light = new Uint8Array(W * H), CELL = 32, across = Math.ceil(W / CELL), down = Math.ceil(H / CELL);
  for (let i = 0; i < light.length; i++) {
    const a = data[i * 4 + 3] / 255; // see-through counts as paper
    light[i] = 255 - a * (255 - (data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11));
  }
  // The paper of each cell: nearly its lightest spot, or that of a cell beside it.
  const cells = new Float32Array(across * down);
  for (let cy = 0; cy < down; cy++) {
    for (let cx = 0; cx < across; cx++) {
      const seen = [];
      for (let y = cy * CELL; y < Math.min(H, (cy + 1) * CELL); y += 2) for (let x = cx * CELL; x < Math.min(W, (cx + 1) * CELL); x += 2) seen.push(light[y * W + x]);
      cells[cy * across + cx] = seen.sort((a, b) => a - b)[Math.floor(seen.length * 0.9)];
    }
  }
  const cell = (x, y) => cells[Math.max(0, Math.min(down - 1, y)) * across + Math.max(0, Math.min(across - 1, x))];
  const paper = cells.map((_, i) => {
    const x = i % across, y = Math.floor(i / across);
    let most = 0;
    for (let dy = -1; dy < 2; dy++) for (let dx = -1; dx < 2; dx++) most = Math.max(most, cell(x + dx, y + dy));
    return most;
  });
  const at = (x, y) => paper[Math.max(0, Math.min(down - 1, y)) * across + Math.max(0, Math.min(across - 1, x))];
  const dark = new Float32Array(W * H), counts = new Uint32Array(256);
  for (let y = 0; y < H; y++) {
    const gy = y / CELL - 0.5, y0 = Math.floor(gy), fy = gy - y0;
    for (let x = 0; x < W; x++) {
      const gx = x / CELL - 0.5, x0 = Math.floor(gx), fx = gx - x0;
      const here = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
      const v = Math.max(0, 1 - light[y * W + x] / Math.max(1, here));
      dark[y * W + x] = v;
      counts[Math.round(v * 255)]++;
    }
  }
  // How dark the ink is: that of the darkest 0.3%.
  let left = W * H * 0.003, full = 255;
  while (full > 0 && (left -= counts[full]) > 0) full--;
  full /= 255;
  if (full < 0.15) return null;
  const alpha = new Uint8Array(W * H), from = full * 0.35, to = full * 0.75, rows = new Uint32Array(H), cols = new Uint32Array(W);
  let inked = 0;
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = Math.round(Math.max(0, Math.min(1, (dark[i] - from) / (to - from))) * 255);
    if (alpha[i] > 127) { inked++; rows[Math.floor(i / W)]++; cols[i % W]++; }
  }
  if (inked < 60 || inked > W * H * 0.4) return null;
  // Only the part with ink. A few loose dots don't count.
  const edges = (list) => [list.findIndex((n) => n > 1), list.findLastIndex((n) => n > 1)];
  const [x1, x2] = edges(cols), [y1, y2] = edges(rows);
  if (x1 < 0 || y1 < 0 || x2 - x1 < 10) return null;
  const l = Math.max(0, x1 - 4), t = Math.max(0, y1 - 4), width = Math.min(W, x2 + 5) - l, height = Math.min(H, y2 + 5) - t;
  const cut = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) cut.set(alpha.subarray((y + t) * W + l, (y + t) * W + l + width), y * width);
  return { width, height, alpha: cut };
}

// ---------- the window ----------
const pad = $('sign-pad');
let strokes = [], drawing = null, finger = null, turn = 0, photo = null, done = null;

function show() {
  const scale = devicePixelRatio, W = pad.clientWidth, H = pad.clientHeight, draw = pad.getContext('2d');
  Object.assign(pad, { width: W * scale, height: H * scale });
  if (photo) {
    const picture = document.createElement('canvas'), { width, height } = photo.image, fit = Math.min((pad.width * 0.9) / width, (pad.height * 0.9) / height);
    paint(picture, { ...photo, color: INK });
    draw.drawImage(picture, (pad.width - width * fit) / 2, (pad.height - height * fit) / 2, width * fit, height * fit);
  } else if (strokes.length) {
    const whole = document.createElement('canvas'), units = 1000 / W;
    paint(whole, { kind: 'ink', color: INK, pen: PEN * units, strokes: strokes.map((s) => s.map((v) => v * units)), w: W, h: H }, pad.width);
    draw.drawImage(whole, 0, 0);
  }
  $('sign-go').disabled = !photo && !strokes.length;
  $('sign-clear').disabled = $('sign-go').disabled;
}

// What was drawn, cut to size.
function drawn() {
  const xs = strokes.flatMap((s) => s.filter((_, i) => i % 2 === 0)), ys = strokes.flatMap((s) => s.filter((_, i) => i % 2));
  const l = Math.min(...xs) - PEN, t = Math.min(...ys) - PEN, w = Math.max(...xs) + PEN - l, h = Math.max(...ys) + PEN - t, unit = 1000 / w;
  return { kind: 'ink', pen: Math.round(PEN * unit), strokes: strokes.map((s) => s.map((v, i) => Math.round((v - (i % 2 ? t : l)) * unit))), ratio: h / w };
}

const spot = (e) => { const box = pad.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
pad.onpointerdown = (e) => {
  if (e.button || drawing) return;
  e.preventDefault();
  pad.setPointerCapture(e.pointerId);
  photo = null;
  turn++;
  $('sign-status').textContent = '';
  finger = e.pointerId; // a hand resting on it doesn't count
  drawing = spot(e);
  strokes.push(drawing);
  show();
};
pad.onpointermove = (e) => {
  if (!drawing || e.pointerId !== finger) return;
  const [x, y] = spot(e);
  if (Math.hypot(x - drawing.at(-2), y - drawing.at(-1)) < 1.5) return;
  drawing.push(x, y);
  show();
};
// Or a quick last stroke counts as a flick, and the browser ignores the next tap.
pad.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
pad.onpointerup = pad.onpointercancel = (e) => { if (e.pointerId === finger) drawing = null; };

function clear() {
  strokes = [];
  photo = drawing = null;
  turn++;
  $('sign-status').textContent = '';
  show();
}
$('sign-clear').onclick = clear;

$('sign-photo').onclick = () => {
  const input = document.createElement('input');
  Object.assign(input, { type: 'file', accept: 'image/*' });
  input.onchange = async () => {
    clear();
    const mine = turn;
    try {
      const pixels = await pixelsOf(input.files[0], PHOTO_SIZE);
      if (mine !== turn) return; // something was drawn meanwhile
      const image = inkOf(pixels);
      if (image) photo = { kind: 'picture', image, ratio: image.height / image.width };
      else $('sign-status').textContent = 'No signature was found in that photo. It works best with dark ink on plain white paper, close up.';
    } catch { if (mine === turn) $('sign-status').textContent = "That file isn't a picture this browser can open."; }
    show();
  };
  input.click();
};

async function showKept() {
  const list = await Promise.all(read().map((packed) => unpack(packed).then((signature) => ({ packed, signature })).catch(() => null)));
  $('sign-list').replaceChildren(...list.filter(Boolean).map(({ packed, signature }, i) => {
    const row = document.createElement('div'), use = document.createElement('button'), drop = document.createElement('button'), canvas = document.createElement('canvas');
    paint(canvas, { ...signature, color: INK, w: 1, h: signature.ratio }, 400);
    use.className = 'use';
    use.ariaLabel = `Use signature ${i + 1}`;
    use.append(canvas);
    use.onclick = () => finish(signature);
    drop.className = 'drop';
    drop.append(document.getElementById('cross').content.cloneNode(true));
    drop.title = drop.ariaLabel = 'Forget this signature';
    drop.onclick = () => {
      const kept = JSON.stringify(packed);
      keep(read().filter((other) => JSON.stringify(other) !== kept));
      row.remove();
      $('sign-pad').focus();
    };
    row.append(use, drop);
    return row;
  }));
}

function finish(signature) {
  done?.(signature);
  done = null;
  $('sign-dialog').close();
}

$('sign-go').onclick = async () => {
  const signature = photo ?? drawn();
  $('sign-go').disabled = true; // once
  if ($('sign-keep').checked && !keep([await pack(signature), ...read()].slice(0, MOST))) signature.lost = true;
  finish(signature);
};
$('sign-cancel').onclick = () => $('sign-dialog').close();
const end = () => { done?.(null); done = null; clear(); };
$('sign-dialog').onclose = () => { if (!$('sign-dialog').open) end(); }; // it can be open again by now

// Returns a signature, or null. `lost` tells that it couldn't be kept for next time.
export async function askSignature() {
  await showKept();
  end();
  $('sign-dialog').showModal();
  clear();
  return new Promise((resolve) => { done = resolve; });
}
