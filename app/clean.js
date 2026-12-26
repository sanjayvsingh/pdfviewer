// Background removal. Works on 8-bit gray page images and has no browser or PDFium
// dependencies. Sizes are in inches, so results match at any resolution.

const BINS = 32;

// The most common shade around each small tile is taken to be the background there.
// This follows uneven scans and colored panels, dark ones included. Any block of
// `flat` x `flat` tiles in a single shade is background too, which settles the
// corners of panels and small shapes. Returns the darkest and lightest background
// shade within `reach` tiles of each tile.
function findBackground(g, W, H, dpi, radius, flat, reach) {
  const tile = Math.max(4, Math.round(dpi * 0.05));
  const TW = Math.ceil(W / tile), TH = Math.ceil(H / tile);
  const step = Math.max(1, Math.floor(tile / 8));
  const hist = new Uint32Array(TW * TH * BINS);
  for (let y = 0; y < H; y += step) {
    const row = ((y / tile) | 0) * TW;
    for (let x = 0; x < W; x += step) hist[(row + ((x / tile) | 0)) * BINS + (g[y * W + x] >> 3)]++;
  }
  const wide = blurHist(hist, TW, TH, radius);
  const lo = new Uint8Array(TW * TH), hi = new Uint8Array(TW * TH);
  for (let t = 0; t < TW * TH; t++) lo[t] = hi[t] = meanShade(wide, t * BINS, topBin(wide, t * BINS)[0]);
  const block = new Uint32Array(BINS);
  // Tiles cut off by the page edge are skipped: a border line can fill one completely.
  for (let ty = 0; ty + flat <= Math.floor(H / tile); ty++) {
    for (let tx = 0; tx + flat <= Math.floor(W / tile); tx++) {
      block.fill(0);
      let total = 0;
      for (let y = ty; y < ty + flat; y++) {
        for (let p = (y * TW + tx) * BINS, i = 0; i < flat * BINS; i++) { block[i % BINS] += hist[p + i]; total += hist[p + i]; }
      }
      const [bin, count] = topBin(block, 0);
      if (count < total * 0.9) continue;
      const s = meanShade(block, 0, bin);
      for (let y = ty; y < ty + flat; y++) {
        for (let t = y * TW + tx; t < y * TW + tx + flat; t++) { lo[t] = Math.min(lo[t], s); hi[t] = Math.max(hi[t], s); }
      }
    }
  }
  const spread = (from, pick) => from.map((_, t) => {
    const tx = t % TW, ty = (t / TW) | 0;
    let v = from[t];
    for (let y = Math.max(0, ty - reach); y <= Math.min(TH - 1, ty + reach); y++) {
      for (let x = Math.max(0, tx - reach); x <= Math.min(TW - 1, tx + reach); x++) v = pick(v, from[y * TW + x]);
    }
    return v;
  });
  return { tile, TW, TH, hist, lo: spread(lo, Math.min), hi: spread(hi, Math.max) };
}

function meanShade(h, p, bin) {
  let sum = 0, n = 0;
  for (let b = Math.max(0, bin - 1); b <= Math.min(BINS - 1, bin + 1); b++) { n += h[p + b]; sum += h[p + b] * (b * 8 + 4); }
  return Math.round(sum / n);
}

// Adds up the histograms of all tiles within `radius` tiles.
function blurHist(src, TW, TH, radius) {
  const pass = (from, count, lines, stride, lineStride) => {
    const to = new Uint32Array(from.length), sum = new Uint32Array(BINS);
    for (let l = 0; l < lines; l++) {
      sum.fill(0);
      const at = (i) => (l * lineStride + i * stride) * BINS;
      for (let i = 0; i < Math.min(radius, count); i++) for (let b = 0, p = at(i); b < BINS; b++) sum[b] += from[p + b];
      for (let i = 0; i < count; i++) {
        if (i + radius < count) for (let b = 0, p = at(i + radius); b < BINS; b++) sum[b] += from[p + b];
        if (i - radius - 1 >= 0) for (let b = 0, p = at(i - radius - 1); b < BINS; b++) sum[b] -= from[p + b];
        to.set(sum, at(i));
      }
    }
    return to;
  };
  return pass(pass(src, TW, TH, 1, TW), TH, TW, TW, 1);
}

// The three neighboring bins holding the most pixels, and how many they hold.
function topBin(h, p) {
  let best = 0, bestCount = -1;
  for (let b = 0; b < BINS; b++) {
    const n = h[p + b] + (b ? h[p + b - 1] : 0) + (b < BINS - 1 ? h[p + b + 1] : 0);
    if (n >= bestCount) { bestCount = n; best = b; }
  }
  return [best, bestCount];
}

// Ink is clearly darker than every background shade nearby, or clearly lighter.
// Shades in between are just the blurred edge where two backgrounds meet.
// In a scan, ink fades along with the paper in dim areas, so less contrast is needed there.
function markInk(g, W, H, bg, threshold, scan) {
  const { tile, TW, TH, lo, hi } = bg;
  const ink = new Uint8Array(W * H);
  for (let ty = 0; ty < TH; ty++) {
    for (let tx = 0; tx < TW; tx++) {
      const t = ty * TW + tx;
      const need = scan ? threshold * Math.max(0.5, hi[t] / 255) : threshold;
      const dark = lo[t] - need, light = hi[t] + need;
      const x1 = Math.min(W, (tx + 1) * tile), y1 = Math.min(H, (ty + 1) * tile);
      for (let y = ty * tile; y < y1; y++) {
        for (let p = y * W + tx * tile, end = y * W + x1; p < end; p++) if (g[p] < dark || g[p] > light) ink[p] = 1;
      }
    }
  }
  return ink;
}

// Counts set cells in any rectangle in constant time.
function counter(cells, w, h) {
  const sum = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    for (let x = 0, run = 0; x < w; x++) {
      run += cells[y * w + x];
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + run;
    }
  }
  return (x0, y0, x1, y1) => {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(w, x1); y1 = Math.min(h, y1);
    return sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0];
  };
}

// Erases solid shapes too thick to be writing, such as buttons and color blocks.
function eraseSolids(ink, W, H, dpi, thickness) {
  const cell = Math.max(1, Math.round(dpi * 0.01));
  const cw = Math.ceil(W / cell), ch = Math.ceil(H / cell);
  const r = Math.max(1, Math.round((thickness * dpi) / cell / 2));
  const count = new Uint16Array(cw * ch);
  for (let y = 0; y < H; y++) {
    const row = ((y / cell) | 0) * cw;
    for (let x = 0, p = y * W; x < W; x++, p++) if (ink[p]) count[row + ((x / cell) | 0)]++;
  }
  const full = count.map((n) => (n >= cell * cell * 0.9 ? 1 : 0));
  const filled = counter(full, cw, ch);
  const need = (2 * r + 1) ** 2 * 0.97;
  const core = new Uint8Array(cw * ch);
  let any = false;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (full[y * cw + x] && filled(x - r, y - r, x + r + 1, y + r + 1) >= need) { core[y * cw + x] = 1; any = true; }
    }
  }
  if (!any) return;
  const cores = counter(core, cw, ch), reach = r + 2;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (!count[y * cw + x] || !cores(x - reach, y - reach, x + reach + 1, y + reach + 1)) continue;
      const x0 = x * cell, x1 = Math.min(W, x0 + cell);
      for (let yy = y * cell; yy < Math.min(H, (y + 1) * cell); yy++) ink.fill(0, yy * W + x0, yy * W + x1);
    }
  }
}

// In a scan, photos are areas with little bare paper and many different shades.
function findPhotos(bg, W, H, dpi) {
  const { tile, TW, TH, hist } = bg;
  const inch = dpi / tile;
  const local = blurHist(hist, TW, TH, 1), region = blurHist(hist, TW, TH, Math.round(2 * inch));
  const covered = new Uint8Array(TW * TH);
  for (let t = 0; t < TW * TH; t++) {
    let total = 0, area = 0;
    for (let b = 0; b < BINS; b++) { total += local[t * BINS + b]; area += region[t * BINS + b]; }
    // Paper is the lightest shade that is common in the surrounding area.
    let paper = BINS - 1;
    for (let seen = 0; paper > 0; paper--) { seen += region[t * BINS + paper]; if (seen > area * 0.1) break; }
    let bare = 0;
    for (let b = Math.max(0, paper - 4); b < BINS; b++) bare += local[t * BINS + b];
    covered[t] = bare < total * 0.35 ? 1 : 0;
  }
  const near = counter(covered, TW, TH);
  const todo = covered.map((_, t) => (near((t % TW) - 2, ((t / TW) | 0) - 2, (t % TW) + 3, ((t / TW) | 0) + 3) >= 8 ? 1 : 0));
  const found = [], stack = [];
  for (let s = 0; s < todo.length; s++) {
    if (!todo[s]) continue;
    const r = { x0: TW, y0: TH, x1: 0, y1: 0 };
    const shades = new Uint32Array(BINS);
    let n = 0;
    todo[s] = 0;
    stack.push(s);
    const visit = (t) => { if (todo[t]) { todo[t] = 0; stack.push(t); } };
    while (stack.length) {
      const t = stack.pop(), x = t % TW, y = (t / TW) | 0;
      n++;
      for (let b = 0; b < BINS; b++) shades[b] += hist[t * BINS + b];
      r.x0 = Math.min(r.x0, x); r.x1 = Math.max(r.x1, x + 1); r.y0 = Math.min(r.y0, y); r.y1 = Math.max(r.y1, y + 1);
      if (x > 0) visit(t - 1);
      if (x < TW - 1) visit(t + 1);
      if (y > 0) visit(t - TW);
      if (y < TH - 1) visit(t + TW);
    }
    const w = r.x1 - r.x0, h = r.y1 - r.y0;
    const varied = topBin(shades, 0)[1] < shades.reduce((a, b) => a + b) * 0.6; // a flat color panel is not
    if (varied && Math.min(w, h) >= 0.5 * inch && n >= w * h * 0.4) found.push(r);
  }
  // Join pieces of one photo that a light area split apart.
  const gap = 0.3 * inch;
  for (let i = 0; i < found.length; i++) {
    for (let j = i + 1; j < found.length; j++) {
      const a = found[i], b = found[j];
      if (a.x0 - gap > b.x1 || b.x0 - gap > a.x1 || a.y0 - gap > b.y1 || b.y0 - gap > a.y1) continue;
      found[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
      found.splice(j, 1);
      i = -1;
      break;
    }
  }
  return found.map((r) => ({ x0: r.x0 * tile, y0: r.y0 * tile, x1: Math.min(W, r.x1 * tile), y1: Math.min(H, r.y1 * tile) }));
}

// page:    the page as it looks
// rest:    the page without its text, or null if it has no text objects (a scan)
// images:  where the page's images are, in pixels
// Returns ink (1 = print black) and photos (areas to print as gray pictures).
export function clean({ page, rest, images, W, H, dpi, mode, strength }) {
  const threshold = 10 + strength * 1.2;
  const area = (r) => (r.x1 - r.x0) * (r.y1 - r.y0);
  const scan = images.some((r) => area(r) >= W * H * 0.7);
  const base = rest ?? page;
  const bg = findBackground(base, W, H, dpi, scan ? 5 : 3, scan ? 4 : 2, scan ? 1 : 2);
  const ink = markInk(base, W, H, bg, threshold, scan);
  eraseSolids(ink, W, H, dpi, scan ? 0.19 : 0.12);
  const erase = (rects) => {
    for (const r of rects) for (let y = r.y0; y < r.y1; y++) ink.fill(0, y * W + r.x0, y * W + r.x1);
  };
  const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  const pictures = mode === 'text' || scan ? findPhotos(bg, W, H, dpi).filter((p) => images.some((r) => overlaps(p, r))) : [];
  if (mode === 'text') erase(pictures);
  // Text is wherever removing it changed the page enough to see.
  if (rest) for (let p = 0; p < ink.length; p++) if (Math.abs(page[p] - rest[p]) > threshold) ink[p] = 1;

  let photos = [];
  if (mode === 'photos') {
    photos = scan ? pictures
      : images.filter((r) => Math.min(r.x1 - r.x0, r.y1 - r.y0) >= dpi * 0.4);
    erase(photos);
  }
  return { ink, photos };
}
