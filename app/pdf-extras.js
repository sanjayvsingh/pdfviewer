// Looks after what PDFium loses when it copies pages into another file.
//
// Layers: it leaves out the document-wide list of which layers are switched off, so
// hidden ones would show up. Links and comments: making form fields part of the page
// deletes them. PDFium does copy anything a page points to, though. So before copying,
// `attach` hangs these things on the pages under names of our own, and afterwards
// `restore` moves them to where they belong. Both work by adding an update to the end
// of a file that PDFium has just written, which has a plain layout. So do `tidyForm`,
// which puts right what PDFium leaves in a filled-in form, `arrangePages`, and `addFilled`,
// which looks after signed files.

import { inflate } from './inflate.js';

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

// One byte for each character, as it was read.
const toBytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));

// Reads the table of where objects are, up to what comes after it.
function readTable(reader) {
  const offsets = new Map();
  let word;
  while ((word = reader.word()) !== 'trailer') {
    for (let n = +word, end = n + +reader.word(); n < end; n++) {
      const offset = +reader.word();
      reader.word();
      if (reader.word() === 'n') offsets.set(n, offset);
    }
  }
  return offsets;
}

function open(bytes) {
  const tail = Math.max(0, bytes.length - 2048);
  const start = +/startxref\s+(\d+)\s+%%EOF\s*$/.exec(chars(bytes.subarray(tail)))[1];
  const reader = new Reader(bytes, start);
  reader.word(); // xref
  const offsets = readTable(reader), trailer = reader.value();
  const read = (n) => {
    if (!offsets.has(n)) throw new Error('it has an unusual structure, so its layers or form can\'t be kept.');
    const r = new Reader(bytes, offsets.get(n));
    r.word(); r.word(); r.word(); // n 0 obj
    return r.value();
  };
  const follow = (v) => (v?.ref !== undefined ? (offsets.has(v.ref) ? read(v.ref) : undefined) : v);
  const list = (v) => { const l = follow(v); return Array.isArray(l) ? l : []; };
  // What is in a stream, unpacked. Throws if it's packed in a way that is rare for text.
  const unpack = (n) => {
    const r = new Reader(bytes, offsets.get(n));
    r.word(); r.word(); r.word();
    const about = r.value(), filter = follow(about.get('/Filter')), ways = Array.isArray(filter) ? filter.map(follow) : filter ? [filter] : [];
    if (r.word() !== 'stream' || ways.some((way) => !['/FlateDecode', '/Fl'].includes(way)) || (ways.length && about.has('/DecodeParms'))) throw new Error('it is packed in an unusual way.');
    const from = r.at + (bytes[r.at] === 13 ? 2 : 1);
    return ways.reduce(inflate, bytes.subarray(from, from + +follow(about.get('/Length'))));
  };
  return { bytes, start, trailer, offsets, read, follow, list, unpack };
}

// The parts to add to the end of the file so that these objects replace the old ones.
function update({ bytes, start, trailer }, objects) {
  let text = '\n', table = 'xref\n';
  for (const [n, value] of objects) {
    table += `${n} 1\n${String(bytes.length + text.length).padStart(10, '0')} 00000 n \n`;
    text += `${n} 0 obj\n${print(value)}\nendobj\n`;
  }
  const end = new Map(trailer).set('/Prev', String(start));
  return toBytes(`${text}${table}trailer\n${print(end)}\nstartxref\n${bytes.length + text.length}\n%%EOF\n`);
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

const KINDS = ['/XObject', '/Pattern', '/Shading', '/ExtGState', '/Properties']; // what a page uses by name
const HANDED_DOWN = ['/Resources', '/MediaBox', '/CropBox', '/Rotate'];

// Returns what to add to a file so that it has only these pages, in this order. Both lists are
// object numbers. PDFium can move pages too, but they lose what they have from the group they
// are in, such as their size and fonts. What was on the other pages is replaced with nothing,
// and so are form fields and descriptions of what was there. It's gone once the file is written
// again. `plain` gives the file without a password, if it has one. `swaps` has pages that get
// what another one has, which isn't kept itself, as [number, { from, place, height }]. `place` turns
// places on the old page into places on the other, which is that high. Page labels only stay with `keepLabels`.
export function arrangePages(bytes, all, pages, plain, { swaps = new Map(), keepLabels = false } = {}) {
  const file = open(bytes), changed = new Map(), gone = new Set(), kept = new Set(pages);
  // Objects as they will be. One that was changed is read only once.
  const read = new Map();
  const follow = (v) => {
    if (v?.ref === undefined) return v;
    if (!read.has(v.ref)) read.set(v.ref, file.follow(v));
    return read.get(v.ref);
  };
  const list = (v) => { const l = follow(v); return Array.isArray(l) ? l : []; };
  const change = (ref) => changed.set(ref, read.get(ref));
  const annotsOf = (page) => list(page.get('/Annots')).map((v) => v.ref).filter((ref) => ref !== undefined);
  const { ref: rootAt } = file.trailer.get('/Root'), root = follow({ ref: rootAt }), top = root.get('/Pages');

  const topPages = follow(top), onKept = new Set(), moved = new Map(), shared = new Set();
  // The part of the tree that a page has something from, which can be the page.
  const holder = (ref, key) => {
    for (let deep = 0; deep < 60; deep++) {
      const at = follow({ ref });
      if (!(at instanceof Map)) break;
      if (at.has(key)) return { ref, at };
      ref = at.get('/Parent')?.ref;
    }
    return {};
  };
  for (const [n, { from }] of swaps) {
    const page = follow({ ref: n });
    const things = follow(holder(n, '/Resources').at?.get('/Resources')); // what it showed can be listed for others too
    if (things instanceof Map) for (const kind of KINDS) shared.add(follow(things.get(kind)));
    for (const key of ['/Group', '/Thumb', '/ArtBox', '/BleedBox', '/TrimBox']) page.delete(key);
    page.set('/Rotate', '0');
    for (const key of ['/Contents', '/Annots', ...HANDED_DOWN]) {
      const { at } = holder(from, key);
      if (at) page.set(key, at.get(key)); else if (key !== '/Rotate') page.delete(key);
    }
    for (const item of list(page.get('/Annots'))) {
      follow(item)?.set?.('/P', { ref: n });
      if (item.ref !== undefined) change(item.ref);
    }
  }
  for (const n of all) {
    if (kept.has(n)) continue;
    const things = follow(holder(n, '/Resources').at?.get('/Resources'));
    if (things instanceof Map) for (const kind of KINDS) shared.add(follow(things.get(kind)));
  }
  for (const n of kept) {
    const page = follow({ ref: n });
    if (!(page instanceof Map)) continue; // missing from a damaged file, and it stays that way
    for (const key of HANDED_DOWN) {
      const { ref, at } = holder(n, key);
      if (!at || at === page || at === topPages) continue;
      // Text in a file with a password only makes sense in the object it is in. So what was a
      // group of pages becomes what its pages had from it.
      if (at.get(key) instanceof Map) moved.set(ref, at.get(key));
      page.set(key, moved.has(ref) && at.get(key) === moved.get(ref) ? { ref } : at.get(key));
    }
    change(n);
    for (const ref of annotsOf(page)) onKept.add(ref);
  }
  for (const n of kept) follow({ ref: n })?.set?.('/Parent', top);
  for (const [ref, value] of moved) { read.set(ref, value); change(ref); }
  for (const n of all) {
    const page = kept.has(n) ? null : follow({ ref: n });
    if (!(page instanceof Map)) continue;
    for (const ref of annotsOf(page)) if (!onKept.has(ref)) gone.add(ref);
    gone.add(n);
  }
  follow(top).set('/Kids', pages.map((ref) => (ref ? { ref } : 'null'))).set('/Count', String(pages.length));
  change(top.ref);

  const blanks = new Map();
  if (gone.size) {
    dropFields({ follow, list, change }, root, gone, blanks, () => change(rootAt));
    try { dropTags({ follow, change }, root.get('/StructTreeRoot'), gone); } catch {
      root.delete('/StructTreeRoot'); // damaged
      change(rootAt);
    }
    shared.delete(undefined);
    if (shared.size) {
      try {
        const { unpack } = file.trailer.has('/Encrypt') ? open(plain()) : file;
        dropUnused({ follow, list, change, unpack }, { rootAt, top: top.ref, kept, gone, shared });
      } catch { /* it can't be told what the other pages need, so they keep everything */ }
    }
  }
  const settled = new Set(); // as several things can share one
  // Places given as the number of a page, or on a page that looks different now.
  const place = (value, owner, deep = 0) => {
    const v = follow(value), save = () => (value?.ref !== undefined ? change(value.ref) : owner());
    if (Array.isArray(v) && /^\d+$/.test(v[0])) {
      v[0] = kept.has(all[v[0]]) ? { ref: all[v[0]] } : 'null';
      save();
    }
    const swap = Array.isArray(v) && !settled.has(v) && swaps.get(v[0]?.ref);
    if (swap) {
      // Other ways to point than a spot only make sense on the old page, so they lead to the top.
      const [x, y] = [v[2], v[3]].map((n) => parseFloat(follow(n))), isSpot = follow(v[1]) === '/XYZ' && !Number.isNaN(x + y);
      const spot = isSpot ? swap.place(x, y).map((n) => String(Math.max(0, Math.round(n)))) : ['0', String(Math.ceil(swap.height))];
      v.splice(1, v.length, '/XYZ', ...spot, 'null');
      settled.add(v);
      save();
    } else if (v instanceof Map && deep < 3 && ['/GoTo', undefined].includes(follow(v.get('/S')))) place(v.get('/D'), save, deep + 1);
  };
  const placesOf = (item, owner) => { for (const key of ['/Dest', '/A']) if (item.has(key)) place(item.get(key), owner); };
  for (const n of kept) {
    const page = follow({ ref: n });
    if (!(page instanceof Map)) continue;
    const items = page.get('/Annots'), save = () => change(items?.ref ?? n);
    for (const item of list(items)) {
      const annot = follow(item);
      if (annot instanceof Map) placesOf(annot, () => (item.ref !== undefined ? change(item.ref) : save()));
    }
  }
  const seen = new Set(), next = [follow(root.get('/Outlines'))?.get?.('/First')];
  while (next.length) {
    const { ref } = next.pop() ?? {}, item = follow({ ref });
    if (ref === undefined || seen.has(ref) || !(item instanceof Map)) continue;
    seen.add(ref);
    placesOf(item, () => change(ref));
    next.push(item.get('/Next'), item.get('/First'));
  }
  // Names for places, in a tree. Older files have a plain list.
  const names = (value, owner) => {
    const group = follow(value), save = () => (value?.ref !== undefined ? change(value.ref) : owner());
    if (!(group instanceof Map) || seen.has(group)) return;
    seen.add(group);
    const pairs = group.get('/Names');
    list(pairs).forEach((v, i) => { if (i % 2) place(v, () => (pairs.ref !== undefined ? change(pairs.ref) : save())); });
    for (const part of list(group.get('/Kids'))) names(part, save);
  };
  const saveRoot = () => change(rootAt), trees = root.get('/Names'), older = root.get('/Dests');
  names(follow(trees)?.get?.('/Dests'), () => (trees.ref !== undefined ? change(trees.ref) : saveRoot()));
  if (follow(older) instanceof Map) for (const v of follow(older).values()) place(v, () => (older.ref !== undefined ? change(older.ref) : saveRoot()));
  place(root.get('/OpenAction'), saveRoot);

  // These number the pages by where they were.
  if (!keepLabels && root.delete('/PageLabels')) saveRoot();
  for (const ref of gone) changed.set(ref, blanks.get(ref) ?? 'null');
  return update(file, changed);
}

// Takes the fields out of a form that were only on pages that are gone. A field can have
// several boxes, and belong to a group of fields.
function dropFields({ follow, list, change }, root, gone, blanks, saveRoot) {
  const seen = new Set();
  const isLeft = ({ ref }) => {
    if (ref === undefined || seen.has(ref)) return !gone.has(ref);
    seen.add(ref);
    const field = follow({ ref }), parts = field instanceof Map ? list(field.get('/Kids')) : [], left = parts.filter(isLeft);
    if (!parts.length || left.length === parts.length) return !gone.has(ref);
    if (!left.length) gone.add(ref);
    // Each box can have a value in a list, by its place. Then something empty takes its place.
    else if (list(field.get('/Opt')).length === parts.length) {
      for (const part of parts) if (!left.includes(part)) blanks.set(part.ref, new Map([['/Type', '/Annot'], ['/Subtype', '/Widget'], ['/Parent', { ref }], ['/Rect', ['0', '0', '0', '0']], ['/F', '2'], ['/AS', '/Off']]));
    } else { field.set('/Kids', left); change(ref); }
    return left.length > 0;
  };
  const form = root.get('/AcroForm'), fields = follow(form);
  if (!(fields instanceof Map)) return;
  for (const key of ['/Fields', '/CO']) if (fields.has(key)) fields.set(key, list(fields.get(key)).filter(isLeft));
  fields.delete('/XFA'); // everything a second time
  if (form.ref !== undefined) change(form.ref); else saveRoot();
}

// Pages can share a list of the pictures and other things that they use, by name. Takes out
// what the pages that are left don't mention. `shared` has the lists of pages that are gone.
// Throws if it can't be told what is needed, before anything has changed.
function dropUnused({ follow, list, change, unpack }, { rootAt, top, kept, gone, shared }) {
  const plainName = (name) => name.replace(/#([0-9a-f]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
  const names = (refs) => refs.flatMap((ref) => chars(unpack(ref)).match(/\/[^\0\t\n\f\r <>[\](){}\/%]+/g) ?? []).map(plainName);
  const needed = new Map([...shared].map((things) => [things, new Set()])), owners = new Map(), loose = [];
  const uses = (value, owner, refs) => {
    const all = follow(value);
    if (!(all instanceof Map)) return;
    let found = null;
    for (const kind of KINDS) {
      const things = follow(all.get(kind));
      if (!needed.has(things)) continue;
      owners.set(things, all.get(kind).ref ?? value.ref ?? owner);
      for (const name of found ??= names(refs)) needed.get(things).add(name);
    }
  };
  uses(follow({ ref: top }).get('/Resources'), top, []);
  const seen = new Set(), next = [[{ ref: rootAt }, rootAt]];
  while (next.length) {
    const [value, owner] = next.pop();
    if (value?.ref !== undefined) {
      if (gone.has(value.ref) || seen.has(value.ref)) continue;
      seen.add(value.ref);
      next.push([follow(value), value.ref]);
    } else if (Array.isArray(value)) for (const v of value) { if (typeof v === 'object') next.push([v, owner]); }
    else if (value instanceof Map) {
      const contents = value.get('/Contents'), glyphs = follow(value.get('/CharProcs')), isPage = kept.has(owner) && value === follow({ ref: owner });
      const refs = isPage ? (Array.isArray(follow(contents)) ? list(contents) : [contents]).map((v) => v?.ref)
        : glyphs instanceof Map ? [...glyphs.values()].map((v) => v.ref) : owner === top ? [] : [owner];
      const from = isPage && !value.has('/Resources') ? follow({ ref: top }) : value;
      const drawn = refs.filter((ref) => ref !== undefined && follow({ ref }) !== undefined);
      if (from.has('/Resources')) uses(from.get('/Resources'), from === value ? owner : top, drawn);
      // What isn't in its own list can come from that of the page it's on.
      if (!isPage && (glyphs || follow(value.get('/PatternType')) === '1' || follow(value.get('/Subtype')) === '/Form')) loose.push(...drawn);
      for (const [key, v] of value) if (typeof v === 'object' && key !== '/StructTreeRoot' && key !== '/Outlines') next.push([v, owner]);
    }
  }
  const anywhere = new Set(names(loose));
  for (const [things, used] of needed) {
    if (!owners.has(things)) continue; // only on pages that are gone
    const extra = [...things.keys()].filter((name) => !used.has(plainName(name)) && !anywhere.has(plainName(name)));
    for (const name of extra) things.delete(name);
    if (extra.length) change(owners.get(things));
  }
}

// Takes out the tags of what was only on pages that are gone, as they can hold its text or
// describe its pictures. Tags can point to a page, or leave that to the one they are in.
function dropTags({ follow, change }, treeAt, gone) {
  const tree = follow(treeAt), seen = new Set();
  if (!(tree instanceof Map)) return;
  const isGone = (v) => v?.ref !== undefined && gone.has(v.ref);
  // Whether something is left of a part of the tree.
  const visit = (value, page, owner, deep) => {
    const part = follow(value);
    if (!(part instanceof Map)) return !isGone(page); // the number of something on the page
    if (deep > 400 || (value.ref !== undefined && seen.has(value.ref))) throw new Error('it goes round in circles.');
    if (value.ref !== undefined) seen.add(value.ref);
    const own = part.get('/Pg') ?? page, kids = follow(part.get('/K')), isRoot = part === tree;
    if (part.has('/MCID') || part.has('/Obj')) return !isGone(own) && !isGone(part.get('/Obj'));
    const save = () => (value.ref !== undefined ? change(value.ref) : owner());
    const parts = Array.isArray(kids) ? kids : part.has('/K') && kids !== 'null' ? [part.get('/K')] : [];
    const left = parts.filter((v) => visit(v, own, save, deep + 1));
    if (!isRoot && (parts.length ? !left.length : isGone(own))) {
      if (value.ref !== undefined) gone.add(value.ref);
      return false;
    }
    if (left.length < parts.length || isGone(part.get('/Pg'))) {
      part.set('/K', left);
      if (isGone(part.get('/Pg'))) part.delete('/Pg');
      save();
    }
    return true;
  };
  visit(treeAt, undefined, () => {}, 0);
}

// Finds what has to change in a filled-in file, as a Map of objects by number. pages are
// object numbers.
//
// Some forms hold everything a second time, in a format called XFA. That copy still has the
// old values, and Adobe Reader would show those. It also locks a form whose permission to be
// filled in, a kind of signature, no longer matches. And PDFium writes the state of tick
// boxes that had no looks of their own as text, which other programs can't read.
function untidy(file, pages, isSigned) {
  const { follow, list } = file, changed = new Map();
  const rootAt = file.trailer.get('/Root').ref, root = file.read(rootAt), form = root.get('/AcroForm'), fields = follow(form);
  if (fields instanceof Map && fields.delete('/XFA')) {
    if (form.ref !== undefined) changed.set(form.ref, fields); else changed.set(rootAt, root);
  }
  const rights = follow(root.get('/Perms'));
  if (rights instanceof Map) {
    // What the author of a signed file allows is there too, and stays.
    const others = isSigned ? [...rights].filter(([key]) => !key.startsWith('/UR')) : [];
    if (others.length) root.set('/Perms', new Map(others)); else root.delete('/Perms');
    if (others.length < rights.size) changed.set(rootAt, root);
  }
  for (const n of pages) {
    if (!file.offsets.has(n)) continue; // missing from a damaged file
    const page = file.read(n), annots = list(page.get('/Annots'));
    for (const item of annots) {
      const annot = follow(item), state = annot instanceof Map ? follow(annot.get('/AS')) : undefined;
      if (typeof state !== 'string' || state.startsWith('/')) continue;
      annot.set('/AS', '/Off');
      if (item.ref !== undefined) changed.set(item.ref, annot); else changed.set(n, page.set('/Annots', annots));
    }
  }
  return changed;
}

// Returns what to add to a filled-in file, or null if nothing needs to change.
export function tidyForm(bytes, pages) {
  const file = open(bytes), changed = untidy(file, pages, false);
  return changed.size ? update(file, changed) : null;
}

// The objects of a file that PDFium has written, by number, as they are in the file.
function objectsOf({ bytes, start, offsets }) {
  const inOrder = [...offsets].sort((a, b) => a[1] - b[1]);
  return new Map(inOrder.map(([n, at], i) => [n, bytes.subarray(at, inOrder[i + 1]?.[1] ?? start)]));
}

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// The numbers of objects that took the place of deleted ones. Those have a second number,
// which everything that points to them has as well.
function reused(bytes) {
  const found = new Set(), isDigit = (c) => c >= 48 && c <= 57;
  for (let i = bytes.indexOf(111); i !== -1; i = bytes.indexOf(111, i + 1)) {
    if (bytes[i + 1] !== 98 || bytes[i + 2] !== 106 || !isSpace(bytes[i - 1])) continue; // obj
    const words = /(\d+)\s+0*([1-9]\d*)\s+$/.exec(chars(bytes.subarray(Math.max(0, i - 24), i)));
    if (words && isDigit(bytes[i - 2])) found.add(+words[1]);
  }
  return found;
}

// Returns what to add to a signed file so that it's filled in, leaving what was signed as it
// was. PDFium can do this itself, but other programs can't read all of what it makes.
// `before` and `after` are the file without and with what was filled in, both written by
// PDFium without a password. `filled` is like `after`, but with the password.
export function addFilled(original, before, after, filled, pages) {
  const old = objectsOf(open(before)), last = open(filled), all = objectsOf(last), tidied = untidy(last, pages, true);
  const objects = new Map();
  for (const [n, data] of objectsOf(open(after))) if (!old.has(n) || !same(old.get(n), data)) objects.set(n, all.get(n));
  for (const [n, value] of tidied) objects.set(n, toBytes(`${n} 0 obj\n${print(value)}\nendobj\n`));

  const end = chars(original.subarray(Math.max(0, original.length - 2048)));
  const start = +[...end.matchAll(/startxref\s+(\d+)/g)].at(-1)[1], reader = new Reader(original, start);
  const isTable = reader.word() === 'xref';
  if (isTable) readTable(reader); else { reader.word(); reader.word(); } // n 0 obj
  const trailer = reader.value(), kept = ['/Root', '/Info', '/ID', '/Encrypt'].filter((key) => trailer.has(key));
  if (trailer.get('/Root').ref !== last.trailer.get('/Root').ref) throw new Error('its parts are numbered differently.');
  const replaced = reused(original);
  if ([...objects.keys(), ...kept.map((key) => trailer.get(key).ref)].some((n) => replaced.has(n))) throw new Error('its parts have been replaced before.');

  const parts = [toBytes('\n')], places = [];
  let at = original.length + 1;
  for (const [n, data] of [...objects].sort((a, b) => a[0] - b[0])) {
    places.push([n, at]);
    parts.push(data, toBytes('\n'));
    at += data.length + 1;
  }
  const size = Math.max(+trailer.get('/Size'), ...objects.keys(), 0) + 1;
  const about = new Map([['/Size', String(isTable ? size : size + 1)], ...kept.map((key) => [key, trailer.get(key)]), ['/Prev', String(start)]]);
  if (isTable) {
    parts.push(toBytes(`xref\n${places.map(([n, p]) => `${n} 1\n${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n${print(about)}\n`));
  } else {
    // A file has to go on with the kind of table it has: here, one that is an object itself.
    places.push([size, at]);
    const rows = Uint8Array.from(places.flatMap(([, p]) => [1, p >>> 24, (p >>> 16) & 255, (p >>> 8) & 255, p & 255, 0]));
    about.set('/Type', '/XRef').set('/W', ['1', '4', '1']).set('/Index', places.flatMap(([n]) => [String(n), '1'])).set('/Length', String(rows.length));
    parts.push(toBytes(`${size} 0 obj\n${print(about)}\nstream\n`), rows, toBytes('\nendstream\nendobj\n'));
  }
  parts.push(toBytes(`startxref\n${at}\n%%EOF\n`));
  return parts;
}
