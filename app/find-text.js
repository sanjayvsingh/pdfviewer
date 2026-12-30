// Text matching for search. Page text and queries are simplified the same way, so
// case, accents, ligatures, curly quotes and line breaks don't hide a match.
const BREAK = '\u0002'; // a hyphen that only splits a word across two lines

const cache = new Map();
function simplify(code) {
  let s = cache.get(code);
  if (s === undefined) {
    if (code === 0x02 || code === 0xad || code === 0xfffe) s = BREAK;
    else if (code < 0x20 || code === 0x7f) s = code >= 9 && code <= 13 ? ' ' : '';
    else {
      s = String.fromCodePoint(code).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
        .replace(/[\u2018\u2019\u201a\u2032]/g, "'").replace(/[\u201c\u201d\u201e\u2033]/g, '"')
        .replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ');
    }
    cache.set(code, s);
  }
  return s;
}

// Returns the simplified text, and for each of its characters the original position.
export function indexText(codes) {
  let text = '', last = ''; // looking up the last character in the text itself is slow
  const from = [];
  for (let i = 0; i < codes.length; i++) {
    for (const c of simplify(codes[i])) {
      if (c === ' ' && (last === ' ' || last === BREAK || !text)) continue;
      text += c;
      last = c;
      for (let k = 0; k < c.length; k++) from.push(i);
    }
  }
  return { text, from: Uint32Array.from(from) };
}

// Returns a pattern for the query, or null if there is nothing to look for.
export function makePattern(query) {
  const { text } = indexText([...query.trim()].map((c) => c.codePointAt(0)));
  if (!text) return null;
  const chars = [...text].map((c) => (c === '-' ? `(?:-|${BREAK})` : c.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')));
  return new RegExp(chars.join(`${BREAK}?`), 'gu');
}

// Returns [start, length, start, length, ...] in original character positions.
export function findSpans({ text, from }, pattern) {
  const spans = [];
  for (const hit of text.matchAll(pattern)) {
    const start = from[hit.index], end = from[hit.index + hit[0].length - 1];
    spans.push(start, end - start + 1);
  }
  return spans;
}
