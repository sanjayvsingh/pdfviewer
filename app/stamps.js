// What can be added to a page: text, ticks and signatures. Both the window and the engine draw
// these, from the same measures. In the file they are PDF stamps, which other programs show,
// and which PDF View can change again.
//
// A stamp is { name, kind, x, y, w, h, color } on a page seen upright, in points from its top
// left corner. By kind, it also has:
//   text     text and size
//   ink      strokes, each a list [x, y, x, y, ...], and the width of the pen. The stamp is
//            1000 of these units wide.
//   picture  image: { width, height, alpha }, how much ink there is in each spot

export const PAD = 2; // points around the text
export const LINE = 1.2, BASE = 0.945; // the height of a line and where letters stand in it, in font sizes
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

const isNumber = (v) => typeof v === 'number' && Math.abs(v) < 1e6;

// What a file says about a stamp, or null if it isn't one of ours.
export function readStamp(json) {
  let s;
  try { s = JSON.parse(json); } catch { return null; }
  if (!s || !Array.isArray(s.color) || s.color.length !== 3 || !s.color.every((v) => Number.isInteger(v) && v >= 0 && v < 256)) return null;
  const { kind, color } = s;
  if (kind === 'text' && typeof s.text === 'string' && isNumber(s.size) && s.size > 0 && isNumber(s.h) && s.h > 0) return { kind, color, text: s.text, size: s.size, h: s.h };
  if (kind === 'ink' && isNumber(s.pen) && Array.isArray(s.strokes) && s.strokes.every((l) => Array.isArray(l) && l.length > 1 && l.length % 2 === 0 && l.every(isNumber))) {
    return { kind, color, strokes: s.strokes, pen: s.pen };
  }
  return kind === 'picture' ? { kind, color } : null;
}
export const writeStamp = ({ kind, color, text, size, h, strokes, pen }) => JSON.stringify({ kind, color, text, size, h, strokes, pen });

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
