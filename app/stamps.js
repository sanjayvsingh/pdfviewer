// What can be added to a page: text, ticks, shapes and signatures. Both the window and the engine draw
// these, from the same measures. In the file they are PDF stamps, which other programs show,
// and which PDF View can change again.
//
// A stamp is { name, kind, x, y, w, h, color } on a page seen upright, in points from its top
// left corner. By kind, it also has:
//   text     text, size, and font: a name in FONTS, or none for the first
//   shape    shape: rect, oval or arrow, and pen, the width of its line in points. An arrow also
//            has its start: the corner it starts in, [0, 0] for top left to [1, 1].
//   ink      strokes, each a list [x, y, x, y, ...], and the width of the pen. The stamp is
//            1000 of these units wide.
//   picture  image: { width, height, alpha }, how much ink there is in each spot

export const PAD = 2; // points around the text
export const LINE = 1.2; // the height of a line, in font sizes
// The fonts every PDF program has, and `base`: where letters stand in a line, in font sizes.
export const FONTS = {
  sans: { pdf: 'Helvetica', css: 'Helvetica, Arial, "Liberation Sans", sans-serif', base: 0.945 },
  serif: { pdf: 'Times-Roman', css: '"Times New Roman", "Liberation Serif", Tinos, serif', base: 0.938 },
  mono: { pdf: 'Courier', css: '"Courier New", "Liberation Mono", Cousine, monospace', base: 0.867 },
};
export const fontOf = (stamp) => FONTS[stamp.font] ?? FONTS.sans;
export const TICK = { strokes: [[60, 560, 370, 880], [370, 880, 940, 120]], pen: 120, ratio: 1 };

// Whether every program has these letters in its standard font. Others are drawn as a picture.
export const isPlain = (text) => /^[\n -~\xa0-\xac\xae-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/.test(text);

// Goes along a stroke in smooth curves: calls move(x, y), and then curve() with the two
// control points and the end of each.
export function trace(stroke, move, curve) {
  const at = (i) => [stroke[i * 2], stroke[i * 2 + 1]], count = stroke.length >> 1;
  const mid = ([a, b], [c, d]) => [(a + c) / 2, (b + d) / 2];
  const towards = ([a, b], [c, d]) => [a + (c - a) * 2 / 3, b + (d - b) * 2 / 3];
  let from = at(0);
  move(...from);
  if (count < 2) { const [x, y] = from; curve(x, y, x + 1, y, x + 1, y); return; } // a dot
  const bend = (by, to) => { curve(...towards(from, by), ...towards(to, by), ...to); from = to; };
  for (let i = 1; i < count - 1; i++) bend(at(i), mid(at(i), at(i + 1)));
  bend(mid(from, at(count - 1)), at(count - 1));
}

// ---------- shapes ----------
const headOf = (pen) => ({ long: pen * 5, half: pen * 2.25 }); // an arrow's
// How far a shape's line stays from the edge of its box, so that all of it is inside.
export const marginOf = ({ shape, pen }) => (shape === 'arrow' ? headOf(pen).half : pen / 2);

// The place and size of a shape that goes from one point to another.
export function between(about, [x1, y1], [x2, y2]) {
  const m = marginOf(about), box = { x: Math.min(x1, x2) - m, y: Math.min(y1, y2) - m, w: Math.abs(x2 - x1) + m * 2, h: Math.abs(y2 - y1) + m * 2 };
  return { ...about, ...box, ...(about.shape === 'arrow' ? { start: [+(x1 > x2), +(y1 > y2)] } : null) };
}
// The two points it goes between, from the top left corner of its box.
export function endsOf(stamp) {
  const m = marginOf(stamp), start = stamp.start ?? [0, 0], sides = [Math.max(0, stamp.w - m * 2), Math.max(0, stamp.h - m * 2)];
  return [start.map((s, i) => m + s * sides[i]), start.map((s, i) => m + (1 - s) * sides[i])];
}

// A shape's line, and the head of an arrow, which is filled. They are lists of steps, as in
// an SVG path, from the top left corner of its box.
export function shapePaths(stamp) {
  const [[x1, y1], [x2, y2]] = endsOf(stamp);
  if (stamp.shape === 'rect') return { line: [['M', x1, y1], ['L', x2, y1], ['L', x2, y2], ['L', x1, y2], ['Z']] };
  if (stamp.shape === 'oval') {
    const x = (x1 + x2) / 2, y = (y1 + y2) / 2, a = (x2 - x1) * 0.27614, b = (y2 - y1) * 0.27614;
    return { line: [['M', x2, y], ['C', x2, y + b, x + a, y2, x, y2], ['C', x - a, y2, x1, y + b, x1, y], ['C', x1, y - b, x - a, y1, x, y1], ['C', x + a, y1, x2, y - b, x2, y], ['Z']] };
  }
  const length = Math.hypot(x2 - x1, y2 - y1) || 1, u = (x2 - x1) / length, v = (y2 - y1) / length, { half, long: full } = headOf(stamp.pen), long = Math.min(full, length);
  const x = x2 - u * long, y = y2 - v * long; // the middle of the back of its head
  return { line: [['M', x1, y1], ['L', x + u * long * 0.2, y + v * long * 0.2]], head: [['M', x2, y2], ['L', x - v * half, y + u * half], ['L', x + v * half, y - u * half], ['Z']] };
}

const isNumber = (v) => typeof v === 'number' && Math.abs(v) < 1e6;

// What a file says about a stamp, or null if it isn't one of ours. `turn` is how far the page
// was turned when it was added.
export function readStamp(json) {
  let s;
  try { s = JSON.parse(json); } catch { return null; }
  const about = check(s);
  return about && [0, 1, 2, 3].includes(s.turn) ? { ...about, turn: s.turn } : about;
}
function check(s) {
  if (!s || !Array.isArray(s.color) || s.color.length !== 3 || !s.color.every((v) => Number.isInteger(v) && v >= 0 && v < 256)) return null;
  const { kind, color, start } = s;
  if (kind === 'text' && typeof s.text === 'string' && isNumber(s.size) && s.size > 0 && isNumber(s.h) && s.h > 0) return { kind, color, text: s.text, size: s.size, h: s.h, ...(Object.hasOwn(FONTS, s.font) ? { font: s.font } : null) };
  if (kind === 'ink' && isNumber(s.pen) && Array.isArray(s.strokes) && s.strokes.every((l) => Array.isArray(l) && l.length > 1 && l.length % 2 === 0 && l.every(isNumber))) {
    return { kind, color, strokes: s.strokes, pen: s.pen };
  }
  if (kind === 'shape' && ['rect', 'oval', 'arrow'].includes(s.shape) && [s.pen, s.w, s.h].every((v) => isNumber(v) && v > 0)) {
    const shape = { kind, color, shape: s.shape, pen: s.pen, w: s.w, h: s.h };
    if (s.shape !== 'arrow') return shape;
    return Array.isArray(start) && start.length === 2 && start.every((v) => v === 0 || v === 1) ? { ...shape, start } : null;
  }
  return kind === 'picture' ? { kind, color } : null;
}
export const writeStamp = ({ kind, color, text, size, font, w, h, strokes, shape, start, pen, turn }) => JSON.stringify({ kind, color, text, size, font, w: shape && w, h: text || shape ? h : undefined, strokes, shape, start, pen, turn });

// Draws ink or a picture on a canvas that shows nothing else, `width` pixels wide.
export function paint(canvas, { kind, color, strokes, pen, image, w, h }, width) {
  const draw = canvas.getContext('2d');
  if (kind === 'picture') {
    const pixels = new ImageData(image.width, image.height);
    Object.assign(canvas, { width: image.width, height: image.height });
    for (let i = 0; i < image.alpha.length; i++) pixels.data.set([...color, image.alpha[i]], i * 4);
    draw.putImageData(pixels, 0, 0);
    return;
  }
  Object.assign(canvas, { width, height: Math.max(1, Math.round((width * h) / w)) });
  const unit = width / 1000;
  Object.assign(draw, { strokeStyle: `rgb(${color})`, lineWidth: pen * unit, lineCap: 'round', lineJoin: 'round' });
  for (const stroke of strokes) {
    draw.beginPath();
    trace(stroke, (x, y) => draw.moveTo(x * unit, y * unit), (...to) => draw.bezierCurveTo(...to.map((v) => v * unit)));
    draw.stroke();
  }
}
