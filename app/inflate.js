// Unpacks what was packed with zlib, all at once. (The browser's own way is asynchronous,
// and the engine can't let anything else happen halfway through writing a file.)

const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const BACK = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// How many codes there are of each length, and what they stand for, in order.
function codes(lengths) {
  const counts = new Uint16Array(16), starts = new Uint16Array(16), symbols = new Uint16Array(lengths.length);
  for (const l of lengths) counts[l]++;
  counts[0] = 0;
  for (let i = 1; i < 16; i++) starts[i] = starts[i - 1] + counts[i - 1];
  lengths.forEach((l, symbol) => { if (l) symbols[starts[l]++] = symbol; });
  return { counts, symbols };
}
const FIXED = codes(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)));
const FIXED_BACK = codes(Array(30).fill(5));

const MOST = 5e8; // bytes, about as much as can be read as text. A small file can unpack to far more

export function inflate(data) {
  if ((data[0] & 15) !== 8 || ((data[0] << 8) | data[1]) % 31 || data[1] & 32) throw new Error('not packed with zlib');
  let at = 2, held = 0, count = 0, out = new Uint8Array(Math.max(1024, Math.min(MOST, data.length * 4))), size = 0;
  const bits = (n) => {
    while (count < n) {
      if (at >= data.length) throw new Error('cut short');
      held |= data[at++] << count;
      count += 8;
    }
    const value = held & ((1 << n) - 1);
    held >>>= n;
    count -= n;
    return value;
  };
  const symbol = ({ counts, symbols }) => {
    for (let l = 1, code = 0, first = 0, index = 0; l < 16; l++) {
      code |= bits(1);
      const n = counts[l];
      if (code - n < first) return symbols[index + code - first];
      index += n;
      first = (first + n) << 1;
      code <<= 1;
    }
    throw new Error('damaged');
  };
  const room = (n) => {
    if (size + n <= out.length) return;
    if (size + n > MOST) throw new Error('too large');
    const more = new Uint8Array(Math.max(out.length * 2, size + n));
    more.set(out);
    out = more;
  };
  for (let isLast = false; !isLast;) {
    isLast = bits(1) === 1;
    const type = bits(2);
    if (type === 3) throw new Error('damaged');
    if (type === 0) {
      held = count = 0;
      const n = data[at] | (data[at + 1] << 8);
      at += 4;
      if (!(at + n <= data.length)) throw new Error('cut short');
      room(n);
      out.set(data.subarray(at, at + n), size);
      size += n;
      at += n;
      continue;
    }
    let main = FIXED, back = FIXED_BACK;
    if (type === 2) {
      const mains = bits(5) + 257, backs = bits(5) + 1, some = bits(4) + 4, first = Array(19).fill(0), lengths = [];
      for (let i = 0; i < some; i++) first[ORDER[i]] = bits(3);
      const table = codes(first);
      while (lengths.length < mains + backs) {
        const s = symbol(table);
        if (s < 16) { lengths.push(s); continue; }
        const value = s === 16 ? lengths.at(-1) ?? 0 : 0, times = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7);
        for (let i = 0; i < times; i++) lengths.push(value);
      }
      main = codes(lengths.slice(0, mains));
      back = codes(lengths.slice(mains, mains + backs));
    }
    for (;;) {
      const s = symbol(main);
      if (s === 256) break;
      if (s < 256) { room(1); out[size++] = s; continue; }
      const n = LENGTHS[s - 257] + bits(LENGTH_BITS[s - 257]), b = symbol(back), from = size - BACK[b] - bits(b < 4 ? 0 : (b >> 1) - 1);
      if (!(from >= 0)) throw new Error('damaged');
      room(n);
      for (let i = 0; i < n; i++) out[size++] = out[from + i];
    }
  }
  return out.subarray(0, size);
}
