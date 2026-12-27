// Works out which characters the mouse is on, and what to highlight and copy.
//
// Page text is { codes, boxes, dirs }: for each character its Unicode value, its box
// [x0, y0, x1, y1] in points as the page is seen (x1 < x0 if it has none), and the way
// its line runs: 0 right, 1 down, 2 left, 3 up, plus 4 if it is slanted. A caret is a position between characters.

// A box as [start, end] along the line's direction, and [near, far] across it.
const along = (b, o, dir) => (dir === 0 ? [b[o], b[o + 2]] : dir === 1 ? [b[o + 1], b[o + 3]] : dir === 2 ? [-b[o + 2], -b[o]] : [-b[o + 3], -b[o + 1]]);
const across = (b, o, dir) => (dir % 2 ? [b[o], b[o + 2]] : [b[o + 1], b[o + 3]]);
const outside = (v, [a, b]) => Math.max(a - v, v - b, 0);
const overlap = (p, q) => Math.min(p[1], q[1]) - Math.max(p[0], q[0]);
const size = ([a, b]) => b - a;

// Groups characters into lines, and lines that sit under each other into blocks.
export function arrange({ codes, boxes, dirs }) {
  const lines = [];
  let line = null, last = null;
  for (let i = 0; i < codes.length; i++) {
    const o = i * 4;
    if (codes[i] === 10 || codes[i] === 13) { line = null; continue; }
    if (boxes[o + 2] < boxes[o]) continue;
    const dir = dirs[i] & 3, slanted = dirs[i] > 3, a = along(boxes, o, dir), c = across(boxes, o, dir);
    const joins = line && line.dir === dir && line.slanted === slanted
      && overlap(c, line.across) > 0.3 * Math.min(size(c), size(line.across))
      && -overlap(a, last) < 1.5 * Math.max(size(c), size(line.across));
    if (joins) {
      line.end = i + 1;
      line.along = [Math.min(line.along[0], a[0]), Math.max(line.along[1], a[1])];
      line.across = [Math.min(line.across[0], c[0]), Math.max(line.across[1], c[1])];
    } else {
      line = { start: i, end: i + 1, dir, slanted, along: a, across: c, first: a };
      lines.push(line);
    }
    last = line.last = a;
  }

  const blocks = [];
  let block = null;
  for (const l of lines) {
    // Right-to-left scripts: characters are stored in reading order but step backwards.
    if (l.last[0] + l.last[1] < l.first[0] + l.first[1]) { l.dir = (l.dir + 2) % 4; l.along = [-l.along[1], -l.along[0]]; }
    // Spaces that aren't in the file, only implied by a gap, get the gap as their box.
    for (let i = l.start + 1; i < l.end; i++) {
      if (boxes[i * 4 + 2] >= boxes[i * 4]) continue;
      let next = i;
      while (boxes[next * 4 + 2] < boxes[next * 4]) next++;
      const from = along(boxes, (i - 1) * 4, l.dir)[1], to = Math.max(from, along(boxes, next * 4, l.dir)[0]);
      const [a, b] = l.dir > 1 ? [-to, -from] : [from, to], [c, d] = l.across;
      boxes.set(l.dir % 2 ? [c, a, d, b] : [a, c, b, d], i * 4);
    }
    const near = block && !l.slanted && !block.slanted && block.dir === l.dir && overlap(l.along, block.along) > 0
      && -overlap(l.across, block.lines.at(-1).across) < size(l.across);
    if (near) {
      block.lines.push(l);
      block.along = [Math.min(block.along[0], l.along[0]), Math.max(block.along[1], l.along[1])];
      block.across = [Math.min(block.across[0], l.across[0]), Math.max(block.across[1], l.across[1])];
    } else blocks.push(block = { dir: l.dir, slanted: l.slanted, lines: [l], along: [...l.along], across: [...l.across] });
  }
  return { codes, boxes, lines, blocks };
}

// The text nearest to a point: its line, the character there and the caret beside it.
// `on` tells whether the point is really on the line. Returns null if there is no text.
export function hit({ boxes, blocks }, x, y) {
  let best = null, bestBlock = Infinity, bestLine = Infinity;
  for (const block of blocks) {
    const [pa, pc] = [[x, y, -x, -y][block.dir], block.dir % 2 ? x : y];
    let far = Math.hypot(outside(pa, block.along), outside(pc, block.across)), own = null;
    if (block.slanted) {
      // A watermark's outline covers half the page, so measure to its letters, and
      // let ordinary text nearby win.
      own = Infinity;
      for (let i = block.lines[0].start; i < block.lines[0].end; i++) {
        own = Math.min(own, Math.hypot(outside(pa, along(boxes, i * 4, block.dir)), outside(pc, across(boxes, i * 4, block.dir))));
      }
      far = own + 30;
    }
    if (far > bestBlock) continue;
    for (const line of block.lines) {
      // Inside a block, being level with a line matters more than being close to its end.
      const cost = own ?? outside(pa, line.along) + 50 * outside(pc, line.across);
      if (far < bestBlock || cost < bestLine) { best = { line, pa }; bestBlock = far; bestLine = cost; }
    }
  }
  if (!best) return null;
  const { line, pa } = best;
  let char = line.end - 1, caret = line.end;
  for (let i = line.start; i < line.end; i++) {
    const [a, b] = along(boxes, i * 4, line.dir);
    if (pa >= b && i < line.end - 1) continue;
    char = i;
    caret = pa < (a + b) / 2 ? i : i + 1;
    break;
  }
  return { line, char, caret, on: bestLine === 0 };
}

const words = new Intl.Segmenter(undefined, { granularity: 'word' });

// The [from, to] that a click selects: nothing, a word (2 clicks) or a line (3 clicks).
export function unitAt({ codes }, { line, char, caret }, clicks) {
  if (clicks < 2) return [caret, caret];
  if (clicks > 2) return [line.start, line.end];
  let text = '';
  for (let i = line.start; i < line.end; i++) text += codes[i] < 0xd800 ? String.fromCharCode(codes[i]) : '\u4e00';
  const word = words.segment(text).containing(char - line.start);
  return [line.start + word.index, line.start + word.index + word.segment.length];
}

// Highlight rectangles [x, y, width, height] for characters from..to: one per line, or
// one per letter if it is slanted.
export function highlight({ boxes, lines }, from, to) {
  const rects = [];
  for (const line of lines) {
    const start = Math.max(line.start, from), end = Math.min(line.end, to);
    if (start >= end) continue;
    if (line.slanted) {
      for (let o = start * 4; o < end * 4; o += 4) rects.push([boxes[o], boxes[o + 1], boxes[o + 2] - boxes[o], boxes[o + 3] - boxes[o + 1]]);
      continue;
    }
    let lo = Infinity, hi = -Infinity;
    for (let i = start; i < end; i++) {
      const [a, b] = along(boxes, i * 4, line.dir);
      if (a < lo) lo = a;
      if (b > hi) hi = b;
    }
    if (line.dir > 1) [lo, hi] = [-hi, -lo];
    const [c, d] = line.across;
    rects.push(line.dir % 2 ? [c, lo, d - c, hi - lo] : [lo, c, hi - lo, d - c]);
  }
  return rects;
}

// Where characters from..to begin and end, on the page. x and y are where a grip goes, below
// the line, and `up` is how far above that the middle of the line is. Null if there are none.
export function ends({ boxes, lines }, from, to) {
  const inside = lines.filter((line) => Math.max(line.start, from) < Math.min(line.end, to));
  if (!inside.length) return null;
  return [inside[0], inside.at(-1)].map((line, n) => {
    const { dir, across: [near, far] } = line;
    let edge = n ? -Infinity : Infinity;
    for (let i = Math.max(line.start, from); i < Math.min(line.end, to); i++) {
      edge = n ? Math.max(edge, along(boxes, i * 4, dir)[1]) : Math.min(edge, along(boxes, i * 4, dir)[0]);
    }
    if (dir > 1) edge = -edge; // read from right to left, or upwards
    return dir % 2 ? { x: (near + far) / 2, y: edge, up: 0, height: 0, dir } : { x: edge, y: far, up: (far - near) / 2, height: far - near, dir };
  });
}

// Characters as text for the clipboard, with a line break wherever the page has one.
export function toText(codes, from, to) {
  let text = '';
  for (let i = from; i < to; i++) {
    const c = codes[i];
    // PDFium marks a hyphen that splits a word, and leaves out the line break after it.
    if (c === 0x02 || c === 0xfffe) text += i < to - 1 ? '-\r\n' : '-';
    else if (c >= 0xfb00 && c <= 0xfb06) text += String.fromCharCode(c).normalize('NFKC'); // ligatures
    else if ((c >= 32 && c !== 0x7f && c !== 0xffff) || c === 9 || c === 10 || c === 13) text += String.fromCodePoint(c);
  }
  return text.replace(/[ \t]+(?=\r?\n)/g, '');
}
