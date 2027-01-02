// Straightens scanned pages. Works on 8-bit gray page images and has no browser or PDFium
// dependencies. Lines that are ruled on the page show how it lies: a phone's scanner often
// guesses the corners of the paper wrong, which leaves the lines fanning out. Undoing that
// takes more than turning the page, so it's put in perspective again, as if seen from above.

const STEEPEST = 0.3; // the slope of a line, about 17 degrees
const MOST_LINES = 100, MOST_POINTS = 120000, BLOCK = 8; // blocks of 256
const SHORTEST = 0.3; // of a line, as a part of the page's width
const SAME = 0.008; // how much the slopes of lines may differ from how the page lies
const FEWEST = 4; // lines that agree, before they're believed
const PASSES = 3;
const STRIP = 0.03; // the widest strip of table, as a part of the page's size
const VISIBLE = 0.0025; // less than this, as a part of the page's size, isn't worth a change

const transpose = (g, W, H) => {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[x * H + y] = g[y * W + x];
  return out;
};

// The middles of thin dark lines that go across, as lists of x and y. Handwriting has those too.
function findPoints(g, W, H) {
  const r = Math.max(2, Math.round(Math.max(W, H) / 350));
  for (let least = 10; ; least *= 1.5) {
    const xs = [], ys = [];
    for (let y = r; y < H - r; y++) {
      for (let x = 0, p = y * W; x < W; x++, p++) {
        const v = g[p], a = g[p - r * W], b = g[p + r * W];
        if (Math.min(a, b) - v > least && v <= g[p - W] && v <= g[p + W] && Math.abs(a - b) < 40) { xs.push(x); ys.push(y); }
      }
    }
    if (xs.length <= MOST_POINTS) return { xs: Int16Array.from(xs), ys: Int16Array.from(ys) };
  }
}

// The straight lines that go across, from top to bottom. Each has its height `at` the middle
// of the page, its slope, and where it starts and ends. Every point votes for all lines
// through it. The line with the most votes is taken out, and then the next. Most of the time
// would go to looking through all votes and all points again for each line. So votes are kept in
// blocks with the most in each, which only go down, and points by their row, as they are found.
function findLines(g, W, H) {
  const { xs, ys } = findPoints(g, W, H), n = xs.length, isLeft = new Uint8Array(n).fill(1);
  const most = Math.round(W * STEEPEST), tall = H + 2 * most, votes = new Int32Array((2 * most + 1) * tall);
  const tops = new Int32Array((votes.length >> BLOCK) + 1), isStale = new Uint8Array(tops.length);
  const vote = (i, by) => {
    const along = xs[i] / W - 0.5, y = ys[i] + most + 0.5;
    for (let s = -most, row = 0; s <= most; s++, row += tall) votes[row + ((y - s * along) | 0)] += by;
  };
  // Counts the most votes in a block: in one place together with the one before it.
  const count = (block) => {
    let top = 0;
    for (let q = Math.max(1, block << BLOCK), end = Math.min(votes.length, (block + 1) << BLOCK); q < end; q++) top = Math.max(top, votes[q] + votes[q - 1]);
    tops[block] = top;
    isStale[block] = 0;
  };
  const findBest = () => {
    let top = 0, block = 0;
    for (let b = 0; b < tops.length; b++) {
      if (tops[b] > top && isStale[b]) count(b);
      if (tops[b] > top) { top = tops[b]; block = b; }
    }
    let best = Math.max(1, block << BLOCK);
    while (top && votes[best] + votes[best - 1] !== top) best++;
    return [top, best];
  };
  for (let i = 0; i < n; i++) vote(i, 1);
  for (let b = 0; b < tops.length; b++) count(b);
  const firstIn = new Int32Array(H + 1); // the first point in each row, or after it
  for (let y = 0, i = 0; y <= H; y++) { while (i < n && ys[i] < y) i++; firstIn[y] = i; }
  // The points that can be this close to a line, from one to another.
  const near = (at, slope, reach) => {
    const far = Math.abs(slope) * (W / 2) + reach, row = (y) => firstIn[Math.max(0, Math.min(H, y))];
    return [row(Math.floor(at - far)), row(Math.ceil(at + far) + 1)];
  };
  const lines = [], gap = W * 0.03;
  for (let tries = 0; tries < MOST_LINES; tries++) {
    const [top, best] = findBest();
    if (top < SHORTEST * W) break;
    let slope = (Math.floor(best / tall) - most) / W, at = (best % tall) - most - 0.5;
    const seen = new Uint8Array(W);
    for (const reach of [3, 2, 1.5, 1.5]) {
      let c = 0, x1 = 0, x2 = 0, y1 = 0, xy = 0;
      const [first, end] = near(at, slope, reach);
      seen.fill(0);
      for (let i = first; i < end; i++) {
        const x = xs[i] - W / 2;
        if (!isLeft[i] || Math.abs(ys[i] - at - slope * x) > reach) continue;
        seen[xs[i]] = 1;
        c++; x1 += x; x2 += x * x; y1 += ys[i]; xy += x * ys[i];
      }
      const d = c * x2 - x1 * x1;
      if (!d) break;
      at = (y1 * x2 - xy * x1) / d;
      slope = (c * xy - x1 * y1) / d;
    }
    const [first, end] = near(at, slope, 3);
    for (let i = first; i < end; i++) if (isLeft[i] && Math.abs(ys[i] - at - slope * (xs[i] - W / 2)) <= 3) { isLeft[i] = 0; vote(i, -1); }
    // Its points were this far from its middle, for each slope.
    for (let s = -most, row = 0; s <= most; s++, row += tall) {
      const far = Math.abs(slope * W - s) / 2 + 5, q = row + at + most;
      for (let block = Math.max(0, q - far) >> BLOCK, end = Math.min(votes.length, q + far) >> BLOCK; block <= end; block++) isStale[block] = 1;
    }
    // Its longest stretch without a large gap.
    let from = 0, to = 0, start = 0, last = -Infinity, count = 0;
    for (let x = 0; x < W; x++) {
      if (!seen[x]) continue;
      if (x - last > gap) { start = x; count = 0; }
      last = x;
      count++;
      if (x - start > to - from && count > (x - start) * 0.5) { from = start; to = x; }
    }
    if (to - from >= SHORTEST * W) lines.push({ at, slope, from, to, length: to - from });
  }
  return lines.sort((a, b) => a.at - b.at);
}

// The straight line through most of the points [x, y, weight], as y = base + rate * x. What is
// further off than `reach` doesn't count. With points too close together, the rate is 0.
function fit(points, reach, apart) {
  const judge = (base, rate) => points.reduce((sum, [x, y, w]) => sum + w * Math.max(0, 1 - ((y - base - rate * x) / reach) ** 2), 0);
  let best = { score: 0, base: 0, rate: 0 };
  const consider = (base, rate) => { const score = judge(base, rate); if (score > best.score) best = { score, base, rate }; };
  for (const [x1, y1] of points) {
    consider(y1, 0);
    for (const [x2, y2] of points) if (x2 - x1 >= apart) consider(y1 - ((y2 - y1) / (x2 - x1)) * x1, (y2 - y1) / (x2 - x1));
  }
  const on = points.filter(([x, y]) => Math.abs(y - best.base - best.rate * x) < reach);
  const spread = Math.max(...on.map((p) => p[0])) - Math.min(...on.map((p) => p[0]));
  let c = 0, x1 = 0, x2 = 0, y1 = 0, xy = 0;
  for (const [x, y, w] of on) { c += w; x1 += w * x; x2 += w * x * x; y1 += w * y; xy += w * x * y; }
  const d = c * x2 - x1 * x1;
  if (!(spread >= apart) || !d) return { base: y1 / c, rate: 0, on };
  return { base: (y1 * x2 - xy * x1) / d, rate: (c * xy - x1 * y1) / d, on };
}

// Ruled lines often all start or end at one height of the page, or at a margin. Where they do
// is as good as a line. Not if they only end where the picture does.
function findEnds(lines, W, H) {
  return ['from', 'to'].flatMap((end) => {
    const points = lines.map((l) => [l.at + l.slope * (l[end] - W / 2), l[end], 1]);
    if (points.length < 6) return [];
    const { base, rate, on } = fit(points, Math.max(3, W * 0.004), H * 0.3);
    const inside = on.filter(([, x]) => x > 3 && x < W - 4), ys = on.map((p) => p[0]);
    const length = Math.max(...ys) - Math.min(...ys);
    if (inside.length < Math.max(6, lines.length * 0.35) || inside.length < on.length * 0.7 || length < H * 0.3 || Math.abs(rate) > STEEPEST) return [];
    return [{ at: base + rate * (H / 2), slope: rate, length }];
  });
}

// How far typed lines of text slope, or null if that isn't clear. At the right slope, rows
// are either full of ink or empty.
function textSlope(g, W, H) {
  const counts = new Uint32Array(256);
  for (let p = 0; p < g.length; p++) counts[g[p]]++;
  let paper = 255;
  for (let seen = 0; paper > 0; paper--) { seen += counts[paper]; if (seen > g.length * 0.3) break; }
  const xs = [], ys = [], margin = Math.round(Math.min(W, H) * 0.03); // edges can have shadows
  for (let y = margin; y < H - margin; y++) for (let x = margin; x < W - margin; x++) if (g[y * W + x] < paper * 0.6) { xs.push(x - W / 2); ys.push(y); }
  if (xs.length < 500 || xs.length > g.length * 0.3) return null;
  const most = Math.round(W * STEEPEST), rows = new Float64Array(H + 2 * most);
  const slopeOf = (start, end) => {
    const judge = (slope) => {
      rows.fill(0);
      for (let i = start; i < end; i++) rows[(ys[i] - slope * xs[i] + most) | 0]++;
      let sum = 0;
      for (let y = 1; y < rows.length; y++) sum += (rows[y] - rows[y - 1]) ** 2;
      return sum;
    };
    const tried = [];
    for (let s = -0.2; s <= 0.2001; s += 0.004) tried.push([judge(s), s]);
    const usual = tried.map((v) => v[0]).sort((a, b) => a - b)[tried.length >> 1];
    let [top, slope] = tried.reduce((a, b) => (b[0] > a[0] ? b : a));
    for (let step = 0.002; step > 0.0002; step /= 2) for (const s of [slope - step, slope + step]) { const v = judge(s); if (v > top) { top = v; slope = s; } }
    return top > usual * 2 && Math.abs(slope) < 0.19 ? slope : null;
  };
  // A drawing can have lines that look like one, but not the same above and below.
  const half = xs.length >> 1, slope = slopeOf(0, xs.length), parts = [slopeOf(0, half), slopeOf(half, xs.length)];
  return slope !== null && parts.every((s) => s !== null && Math.abs(s - slope) < SAME) ? slope : null;
}

// Matrices of 3 x 3, as lists of 9, that move points around in perspective.
export const move = ([a, b, c, d, e, f, g, h, i], x, y) => {
  const w = g * x + h * y + i;
  return [(a * x + b * y + c) / w, (d * x + e * y + f) / w];
};
export const multiply = (p, q) => p.map((_, k) => { const r = k - (k % 3), c = k % 3; return p[r] * q[c] + p[r + 1] * q[c + 3] + p[r + 2] * q[c + 6]; });
const invert = ([a, b, c, d, e, f, g, h, i]) => {
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
};
const shift = (x, y) => [1, 0, x, 0, 1, y, 0, 0, 1];
export const scale = (x, y) => [x, 0, 0, 0, y, 0, 0, 0, 1];

// From a rectangle of w x h to four corners: top left, top right, bottom right, bottom left.
function toCorners(w, h, [[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const d = dx1 * dy2 - dx2 * dy1, g = (dx3 * dy2 - dx2 * dy3) / d, k = (dx1 * dy3 - dx3 * dy1) / d;
  return multiply([x1 - x0 + g * x1, x3 - x0 + k * x3, x0, y1 - y0 + g * y1, y3 - y0 + k * y3, y0, g, k, 1], scale(1 / w, 1 / h));
}

// The table around the paper, as how much to take off each side of the straightened page. It
// has to be dark nearly all along that side, and lie outside everything that is ruled. A page can
// also have a dark band of its own, so more than a thin strip needs a table on three sides.
function findTable(g, W, H, toOld, w, h, inside) {
  const counts = new Uint32Array(256);
  for (let y = H >> 2; y < H - (H >> 2); y++) for (let x = W >> 2; x < W - (W >> 2); x++) counts[g[y * W + x]]++;
  let paper = 255;
  for (let seen = 0; paper > 0; paper--) { seen += counts[paper]; if (seen > W * H * 0.05) break; }
  const STEPS = 150;
  const isTable = (x0, y0, x1, y1, part) => {
    let dark = 0, all = 0;
    for (let i = 0; i < STEPS; i++) {
      const [x, y] = move(toOld, x0 + ((x1 - x0) * (i + 0.5)) / STEPS, y0 + ((y1 - y0) * (i + 0.5)) / STEPS);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      all++;
      if (g[(y | 0) * W + (x | 0)] < paper * 0.65) dark++;
    }
    return all < STEPS * 0.1 ? null : dark >= all * part; // null is outside the picture
  };
  const trim = (most, line) => {
    let cut = 0, started = false;
    for (let i = 0; i < most; i++) {
      const found = line(i + 0.5, started ? 0.7 : 0.85);
      if (found === null && !started) continue;
      if (!found) break;
      started = true;
      cut = i + 1;
    }
    return cut && Math.min(most, cut + Math.ceil(Math.max(w, h) * 0.002)); // the edge is a little blurred
  };
  const cut = {
    left: trim(inside.x0, (i, part) => isTable(i, 0, i, h, part)), right: trim(w - inside.x1, (i, part) => isTable(w - i, 0, w - i, h, part)),
    top: trim(inside.y0, (i, part) => isTable(0, i, w, i, part)), bottom: trim(h - inside.y1, (i, part) => isTable(0, h - i, w, h - i, part)),
  };
  if (Object.values(cut).filter(Boolean).length < 3) {
    for (const side in cut) if (cut[side] > (side === 'left' || side === 'right' ? w : h) * STRIP) cut[side] = 0;
  }
  return cut;
}

// The corners of the whole picture, and the box around them once they are moved.
const outlineOf = (W, H) => [[0, 0], [W, 0], [W, H], [0, H]];
function boxOf(toNew, W, H) {
  const spots = outlineOf(W, H).map(([x, y]) => move(toNew, x, y)), xs = spots.map((p) => p[0]), ys = spots.map((p) => p[1]);
  return { spots, left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

const spreadOf = (list) => Math.max(...list) - Math.min(...list);

// Looks once at how a page lies. Returns null if nothing on it shows that, or { toOld, ends }:
// a matrix from places on the straight page to this one, and where the lines it went by end.
function look(g, W, H) {
  const across = findLines(g, W, H), down = findLines(transpose(g, W, H), H, W);
  const lean = (lines, size) => fit(lines.map((l) => [l.at, l.slope, l.length]), SAME, size * 0.25);
  // On a flat page in perspective, the slope of lines changes evenly from one side to the other.
  // Enough lines that do so are what the page is ruled with.
  const ruledOf = (lines, size) => {
    const { on } = lines.length >= FEWEST ? lean(lines, size) : { on: [] };
    return on.length >= Math.max(FEWEST, lines.length * 0.3) && spreadOf(on.map(([at]) => at)) >= size * 0.3 ? lines.filter((l) => on.some(([at]) => at === l.at)) : [];
  };
  const ruled = ruledOf(across, H), upright = ruledOf(down, W);
  let rows, columns;
  if (ruled.length || upright.length) {
    // The other way, a single line will do, such as a margin. Without any, they are square.
    const level = [...(ruled.length ? ruled : across), ...findEnds(upright, H, W)], sides = [...(upright.length ? upright : down), ...findEnds(ruled, W, H)];
    rows = level.length ? lean(level, H) : null;
    columns = sides.length ? lean(sides, W) : null;
    // Lines on only a part of the page can belong to a picture, so clear lines of text beat them.
    if (Math.max(spreadOf(ruled.map((l) => l.at)) / H, spreadOf(upright.map((l) => l.at)) / W) < 0.6) {
      const slope = textSlope(g, W, H), middle = rows ? rows.base + rows.rate * (H / 2) : -(columns.base + columns.rate * (W / 2));
      if (slope !== null && Math.abs(slope - middle) > SAME) { rows = { base: slope, rate: 0 }; columns = null; }
    }
  } else {
    const slope = textSlope(g, W, H);
    if (slope === null) return null;
    rows = { base: slope, rate: 0 };
  }
  rows ??= { base: -(columns.base + columns.rate * (W / 2)), rate: 0 };
  columns ??= { base: -(rows.base + rows.rate * (H / 2)), rate: 0 };

  // Where a line across at height y meets one down at x. Both are given at the middle.
  const meet = (x, y) => {
    const s = rows.base + rows.rate * y, t = columns.base + columns.rate * x;
    const px = (x + t * (y - s * (W / 2) - H / 2)) / (1 - s * t);
    return [px, y + s * (px - W / 2)];
  };
  const x0 = W * 0.05, x1 = W * 0.95, y0 = H * 0.05, y1 = H * 0.95;
  const corners = [meet(x0, y0), meet(x1, y0), meet(x1, y1), meet(x0, y1)];
  const side = (a, b) => Math.hypot(corners[a][0] - corners[b][0], corners[a][1] - corners[b][1]);
  const ends = [
    ...ruled.flatMap((l) => [l.from, l.to].map((x) => [x, l.at + l.slope * (x - W / 2)])),
    ...upright.flatMap((l) => [l.from, l.to].map((y) => [l.at + l.slope * (y - H / 2), y])),
  ];
  return { toOld: toCorners((side(0, 1) + side(2, 3)) / 2, (side(1, 2) + side(3, 0)) / 2, corners), ends };
}

// Works out how to straighten a page. Returns null if nothing on it shows how it lies, or
// { width, height, toOld, toNew, isStraight }: the new size, and matrices from places on the
// new page to the old one and back, all in pixels of `g`.
export function findWarp(g, W, H) {
  let toOld = scale(1, 1), ends = [], now = g, w = W, h = H;
  // Lines are easier to tell from handwriting on a page that is nearly straight, so it looks
  // again at what came out. That also helps with paper that wasn't quite flat.
  for (let pass = 0; pass < PASSES; pass++) {
    const found = look(now, w, h);
    if (!found && !pass) return null;
    if (!found) break;
    const next = multiply(toOld, found.toOld), toNew = invert(next);
    // Lines that would blow up a part of the page out of proportion aren't what they seem.
    const depths = outlineOf(W, H).map(([x, y]) => toNew[6] * x + toNew[7] * y + toNew[8]);
    if (!(Math.min(...depths) > 0) || Math.max(...depths) > Math.min(...depths) * 2) { if (pass) break; return null; }
    const moved = Math.max(...outlineOf(w, h).map(([x, y]) => {
      const [[a, b], [c, d]] = [move(found.toOld, x, y), move(found.toOld, w / 2, h / 2)];
      return Math.hypot(a - c - x + w / 2, b - d - y + h / 2); // apart from where the whole page went
    }));
    // Everything that is on the old page has to be on the new one.
    const box = boxOf(toNew, W, H), back = multiply(invert(shift(box.left, box.top)), invert(found.toOld));
    toOld = multiply(next, shift(box.left, box.top));
    ends = found.ends.map(([x, y]) => move(back, x, y));
    w = Math.ceil(box.right - box.left);
    h = Math.ceil(box.bottom - box.top);
    if (moved < Math.max(W, H) * VISIBLE) break;
    if (pass < PASSES - 1) now = warp(g, W, H, toOld, w, h, 1);
  }

  // A table that shows around the paper goes.
  let cut = { left: 0, right: 0, top: 0, bottom: 0 };
  if (ends.length) {
    const xs = ends.map((p) => p[0]), ys = ends.map((p) => p[1]);
    cut = findTable(g, W, H, toOld, w, h, { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
  }
  const isCut = [cut.left / w, cut.right / w, cut.top / h, cut.bottom / h].some((v) => v > STRIP), { spots } = boxOf(invert(toOld), W, H);
  const furthest = Math.max(...outlineOf(W, H).map(([x, y], i) => Math.hypot(spots[i][0] - x, spots[i][1] - y)));
  toOld = multiply(toOld, shift(cut.left, cut.top));
  return {
    width: w - cut.left - cut.right, height: h - cut.top - cut.bottom, toOld, toNew: invert(toOld),
    isStraight: !isCut && furthest < Math.max(W, H) * VISIBLE,
  };
}

// The color of the paper in an image: the usual one among the lighter spots.
function paperColor(data, channels) {
  const colors = Math.min(3, channels), light = new Uint32Array(256), counts = Array.from({ length: colors }, () => new Uint32Array(256));
  const step = Math.max(1, Math.floor(data.length / channels / 50000)) * channels;
  const grayAt = (p) => (colors === 1 ? data[p] : (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8);
  let all = 0;
  for (let p = 0; p < data.length; p += step) { light[grayAt(p)]++; all++; }
  let least = 255;
  for (let seen = 0; least > 0; least--) { seen += light[least]; if (seen > all * 0.4) break; }
  let n = 0;
  for (let p = 0; p < data.length; p += step) if (grayAt(p) >= least) { n++; for (let c = 0; c < colors; c++) counts[c][data[p + c]]++; }
  return counts.map((list) => { let v = 0; for (let seen = list[0]; seen < n / 2 && v < 255;) seen += list[++v]; return v; });
}

// Draws the new page of w x h pixels from the image of the old one, in RGBA or gray. toOld goes
// from the pixels of one to those of the other. What was never in the picture gets the paper's
// color.
export function warp(data, W, H, toOld, w, h, channels = 4) {
  const out = new Uint8ClampedArray(w * h * channels).fill(255), paper = paperColor(data, channels), colors = paper.length;
  const [a, b, c, d, e, f, g, k, i] = toOld;
  for (let y = 0, q = 0; y < h; y++) {
    for (let x = 0; x < w; x++, q += channels) {
      const X = x + 0.5, Y = y + 0.5, z = g * X + k * Y + i;
      const px = (a * X + b * Y + c) / z - 0.5, py = (d * X + e * Y + f) / z - 0.5;
      if (px < -0.5 || py < -0.5 || px > W - 0.5 || py > H - 0.5) { for (let n = 0; n < colors; n++) out[q + n] = paper[n]; continue; }
      const x0 = Math.max(0, Math.floor(px)), y0 = Math.max(0, Math.floor(py)), u = Math.max(0, px - x0), v = Math.max(0, py - y0);
      const p = (y0 * W + x0) * channels, right = x0 < W - 1 ? channels : 0, below = y0 < H - 1 ? W * channels : 0;
      const s = 1 - u, t = 1 - v;
      out[q] = (data[p] * s + data[p + right] * u) * t + (data[p + below] * s + data[p + below + right] * u) * v;
      if (colors === 1) continue;
      out[q + 1] = (data[p + 1] * s + data[p + right + 1] * u) * t + (data[p + below + 1] * s + data[p + below + right + 1] * u) * v;
      out[q + 2] = (data[p + 2] * s + data[p + right + 2] * u) * t + (data[p + below + 2] * s + data[p + below + right + 2] * u) * v;
    }
  }
  return out;
}
