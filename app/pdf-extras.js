// Looks after what PDFium loses when it copies pages into another file.
//
// Layers: it leaves out the document-wide list of which layers are switched off, so
// hidden ones would show up. Links and comments: making form fields part of the page
// deletes them. PDFium does copy anything a page points to, though. So before copying,
// `attach` hangs these things on the pages under names of our own, and afterwards
// `restore` moves them to where they belong. Both work by adding an update to the end
// of a file that PDFium has just written, which has a plain layout.

const LAYERS_NOTE = '/PdfViewLayers', ANNOTS_NOTE = '/PdfViewAnnots';
const NOT_ON_SCREEN = 2 | 32; // field flags: hidden | no view
// One character for each byte. (TextDecoder's 'latin1' is really windows-1252, which changes some.)
function chars(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return text;
}
const isSpace = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
const isDelimiter = (c) => c === 47 || c === 60 || c === 62 || c === 91 || c === 93 || c === 40 || c === 41 || c === 37; // / < > [ ] ( ) %

// Dictionaries are read as Maps, arrays as Arrays, references as { ref }, and anything
// else as the text it was written with.
class Reader {
  constructor(bytes, at) { this.b = bytes; this.at = at; }

  skip() {
    const { b } = this;
    for (;;) {
      while (isSpace(b[this.at])) this.at++;
      if (b[this.at] !== 37) return;
      while (this.at < b.length && b[this.at] !== 10 && b[this.at] !== 13) this.at++;
    }
  }

  word() {
    this.skip();
    const start = this.at;
    if (this.b[this.at] === 47) this.at++;
    while (this.at < this.b.length && !isSpace(this.b[this.at]) && !isDelimiter(this.b[this.at])) this.at++;
    if (this.at === start) throw new Error('its contents could not be read.');
    return chars(this.b.subarray(start, this.at));
  }

  value() {
    this.skip();
    const { b } = this, start = this.at, c = b[start];
    if (c === 60 && b[start + 1] === 60) {
      this.at += 2;
      const dict = new Map();
      for (;;) {
        this.skip();
        if (b[this.at] === 62) { this.at += 2; return dict; }
        const key = this.word();
        dict.set(key, this.value());
      }
    }
    if (c === 91) {
      this.at++;
      const list = [];
      for (;;) {
        this.skip();
        if (b[this.at] === 93) { this.at++; return list; }
        list.push(this.value());
      }
    }
    if (c === 60) while (b[this.at++] !== 62 && this.at < b.length);
    else if (c === 40) {
      let depth = 0;
      do {
        const ch = b[this.at++];
        if (ch === 92) this.at++; else if (ch === 40) depth++; else if (ch === 41) depth--;
      } while (depth && this.at < b.length);
    } else {
      const word = this.word();
      if (/^\d+$/.test(word)) {
        const ref = /^\s+\d+\s+R(?![A-Za-z0-9])/.exec(chars(b.subarray(this.at, this.at + 16)));
        if (ref) { this.at += ref[0].length; return { ref: +word }; }
      }
      return word;
    }
    return chars(b.subarray(start, this.at));
  }
}

const print = (v) => (v instanceof Map ? `<<${[...v].map(([k, x]) => `${k} ${print(x)}`).join(' ')}>>`
  : Array.isArray(v) ? `[${v.map(print).join(' ')}]` : v.ref !== undefined ? `${v.ref} 0 R` : v);

function open(bytes) {
  const tail = Math.max(0, bytes.length - 2048);
  const start = +/startxref\s+(\d+)\s+%%EOF\s*$/.exec(chars(bytes.subarray(tail)))[1];
  const reader = new Reader(bytes, start), offsets = new Map();
  reader.word(); // xref
  let word;
  while ((word = reader.word()) !== 'trailer') {
    for (let n = +word, end = n + +reader.word(); n < end; n++) {
      const offset = +reader.word();
      reader.word();
      if (reader.word() === 'n') offsets.set(n, offset);
    }
  }
  const trailer = reader.value();
  const read = (n) => {
    if (!offsets.has(n)) throw new Error('it has an unusual structure, so its layers or form can\'t be kept.');
    const r = new Reader(bytes, offsets.get(n));
    r.word(); r.word(); r.word(); // n 0 obj
    return r.value();
  };
  const follow = (v) => (v?.ref !== undefined ? (offsets.has(v.ref) ? read(v.ref) : undefined) : v);
  const list = (v) => { const l = follow(v); return Array.isArray(l) ? l : []; };
  return { bytes, start, trailer, read, follow, list };
}

// The parts to add to the end of the file so that these objects replace the old ones.
function update({ bytes, start, trailer }, objects) {
  let text = '\n', table = 'xref\n';
  for (const [n, value] of objects) {
    table += `${n} 1\n${String(bytes.length + text.length).padStart(10, '0')} 00000 n \n`;
    text += `${n} 0 obj\n${print(value)}\nendobj\n`;
  }
  const end = new Map(trailer).set('/Prev', String(start));
  const all = `${text}${table}trailer\n${print(end)}\nstartxref\n${bytes.length + text.length}\n%%EOF\n`;
  return Uint8Array.from(all, (c) => c.charCodeAt(0)); // one byte a character, as it was read
}

export const LAYERS = '/OCProperties';
const LAYER_LISTS = ['/ON', '/OFF', '/Order', '/AS', '/Locked', '/RBGroups'];

// The parts of the layer settings that matter, without references to things that don't
// exist: PDFium drops a whole list because of a single one, and hidden layers would show.
function layerSettings({ follow, list }, layers) {
  const tidy = (v, depth = 0) => {
    const at = follow(v);
    if (at === undefined || at === 'null' || depth > 20) return undefined;
    if (Array.isArray(at)) return at.map((x) => tidy(x, depth + 1)).filter((x) => x !== undefined);
    if (v instanceof Map) return new Map([...v].map(([k, x]) => [k, tidy(x, depth + 1)]).filter(([, x]) => x !== undefined));
    return v;
  };
  const config = follow(layers.get('/D')), settings = new Map();
  if (config instanceof Map) {
    if (follow(config.get('/BaseState')) === '/OFF') settings.set('/BaseState', '/OFF');
    for (const key of LAYER_LISTS) if (config.has(key)) settings.set(key, tidy(list(config.get(key))));
  }
  return new Map([['/OCGs', tidy(list(layers.get('/OCGs')))], ['/D', settings]]);
}

// Returns what to add to the file before pages are copied from it, or null if nothing
// needs looking after. pages are object numbers, the first one copied coming first.
export function attach(bytes, pages, isForm) {
  const file = open(bytes), { follow, list } = file, changed = new Map();
  const layers = follow(file.read(file.trailer.get('/Root').ref).get(LAYERS));
  if (layers instanceof Map) changed.set(pages[0], file.read(pages[0]).set(LAYERS_NOTE, layerSettings(file, layers)));
  for (const n of isForm ? pages : []) {
    const page = changed.get(n) ?? file.read(n), fields = [], others = [];
    let found = false;
    for (const item of list(page.get('/Annots'))) {
      const annot = follow(item);
      if (!(annot instanceof Map)) continue;
      const isField = follow(annot.get('/Subtype')) === '/Widget';
      found ||= isField;
      if (isField && +(follow(annot.get('/F')) ?? 0) & NOT_ON_SCREEN) continue;
      // A field on a layer stays a field, or it would show when its layer is off.
      (isField && !annot.has('/OC') ? fields : others).push(item);
    }
    if (found) changed.set(n, page.set('/Annots', fields).set(ANNOTS_NOTE, others));
  }
  return changed.size ? update(file, changed) : null;
}

// PDFium leaves the way back from a comment's pop-up, or a field, to what it belongs to as
// it was in the old file, where it now points to something unrelated.
function reconnect({ follow, list }, annots, changed) {
  const owners = new Map(), items = list(annots).filter((v) => v.ref !== undefined && follow(v) instanceof Map);
  for (const v of items) {
    const popup = follow(v).get('/Popup');
    if (popup?.ref !== undefined) owners.set(popup.ref, v);
  }
  for (const ref of new Set([...items.map((v) => v.ref), ...owners.keys()])) {
    const annot = follow({ ref });
    if (!(annot instanceof Map) || !annot.has('/Parent')) continue;
    annot.delete('/Parent');
    if (owners.has(ref)) annot.set('/Parent', owners.get(ref));
    changed.set(ref, annot);
  }
}

// Returns what to add to the new file, or null if nothing needs to change.
// pages are the object numbers of the copied pages.
export function restore(bytes, pages) {
  const file = open(bytes), { follow, list } = file, changed = new Map();
  const all = [], off = [], extra = new Map([['/Order', []], ['/AS', []], ['/Locked', []], ['/RBGroups', []]]);
  for (const n of pages) {
    const page = file.read(n), layers = follow(page.get(LAYERS_NOTE)), annots = page.get(ANNOTS_NOTE);
    reconnect(file, annots ?? page.get('/Annots'), changed);
    if (!layers && !annots) continue;
    page.delete(LAYERS_NOTE);
    page.delete(ANNOTS_NOTE);
    if (annots) page.set('/Annots', annots);
    changed.set(n, page);
    if (!layers) continue;
    const groups = list(layers.get('/OCGs')), config = follow(layers.get('/D')), settings = config instanceof Map ? config : new Map();
    const on = new Set(list(settings.get('/ON')).map((g) => g.ref));
    all.push(...groups);
    off.push(...(follow(settings.get('/BaseState')) === '/OFF' ? groups.filter((g) => !on.has(g.ref)) : list(settings.get('/OFF'))));
    for (const [key, items] of extra) items.push(...list(settings.get(key)));
  }
  if (all.length) {
    const settings = new Map([['/OFF', off], ...[...extra].filter(([, items]) => items.length)]);
    const root = file.trailer.get('/Root').ref;
    changed.set(root, file.read(root).set(LAYERS, new Map([['/OCGs', all], ['/D', settings]])));
  }
  return changed.size ? update(file, changed) : null;
}
