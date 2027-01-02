// Runs PDFium in a background thread so the window never freezes.
import { init } from './vendor/pdfium/index.browser.js';
import { clean } from './clean.js';
import { findWarp, warp, move, multiply, scale } from './straighten.js';
import { indexText, makePattern, findSpans } from './find-text.js';
import { toText } from './select-text.js';
import { findHeadings, tidyLevels, roundSize } from './headings.js';
import { PAD, LINE, fontOf, trace, shapePaths, readStamp, writeStamp } from './stamps.js';
import { LAYERS, attach, restore, tidyForm, addFilled, arrangePages } from './pdf-extras.js';

const FORMAT_GRAY = 1, FORMAT_BGRA = 4;
const GRAY_FLAGS = 0x01 | 0x08; // annotations | grayscale
const ANNOT_LINK = 2, ANNOT_STAMP = 13, ANNOT_POPUP = 16, ANNOT_WIDGET = 20;
const OBJ_TEXT = 1, OBJ_PATH = 2, OBJ_IMAGE = 3, OBJ_SHADING = 4, OBJ_FORM = 5, TEXT_INVISIBLE = 3, TEXT_CLIP = 7;
const MOST_BOOKMARKS = 20000, DEEPEST = 60; // damaged files can go round in circles
// In the names of fonts. CMB, SFB and SFSX are what TeX calls its bold ones.
const BOLD_NAME = /[Bb]old|BOLD|Black|Heavy|Demi(?![a-z])|[-,.]Bd|^(?:CMB|CMSSB|SFB|SFSX)/;
const TAG_TIME = 10000; // ms; reading the tags of every page of a very long file could take minutes
const GO_TO = 1, WEB = 3, MEDIA_BOX = 0, CROP_BOX = 1, FORCE_BOLD = 1 << 18; // action types, page boxes, font flag
const PRINT_DPI = 600, PHOTO_DPI = 200;
const MAX_CLEAN_PIXELS = 60e6; // posters are cleaned at a lower resolution
const LOOK_SIZE = 1400, MAX_SCAN_PIXELS = 30e6, SCAN_QUALITY = 0.9, MOST_DRAWN = 20; // for straightening: pixels to look for lines in, and to draw, and how many shapes a scan can have on it, such as a white background
const PRINTER_MARGIN = 12.25; // points (4.3 mm): most lasers can't print closer to the edge than this
const RENDER_FLAGS = 0x01 | 0x10; // annotations | RGBA byte order
const ERRORS = {
  2: 'This file could not be read.',
  3: 'This file is damaged or is not a PDF.',
  4: 'This file needs a password.',
  5: 'This file uses a type of security PDF View does not support.',
};

const NEEDS_PASSWORD = 4;
const MAY_PRINT = 4, MAY_CHANGE = 1 << 3, MAY_ARRANGE = 1 << 10, MAY_COMMENT = 1 << 5, MAY_FILL = 1 << 8; // permission flags

// Form fields: their types, some of their flags, and the event that works out their value.
const TICK_BOX = 2, RADIO = 3, COMBO = 4, LIST = 5, TEXT_FIELD = 6;
const READ_ONLY = 1, MULTILINE = 1 << 12, HIDDEN = 2 | 32;
const PRINTED = 4, STAMP_KEY = 'PDFView'; // a stamp's flag, and what it's known by
const ON_CALCULATE = 15, SPACE = 32;

// The file itself keeps its pages in place until it is saved. If the window has put them in
// another order, d.order has the place in the file of every page that is left. Everything here
// goes by the place in the file, and only what comes from the window or goes to it by the order.
const docs = new Map();
const countOf = (m, d) => d.order?.length ?? m.FPDF_GetPageCount(d.doc);
const inFile = (d, index) => (d.order ? d.order[index] ?? -1 : index);
const inWindow = (d, place) => (d.order ? d.order.findIndex((i) => i === place || d.straight?.get(i) === place) : place); // -1 if it was deleted
// A page that was straightened is a new one at the end of the file, and d.straight has the place
// of the page it was made from. So that can come back, until the file is saved without it.
// The same for where something leads. A file can use one page several times, and PDFium only
// gives the first place.
const leadsTo = (d, place) => {
  const at = place < 0 ? -1 : inWindow(d, place), object = d.objects?.[place];
  return at < 0 && object ? d.order.findIndex((i) => d.objects[i] === object) : at;
};
let built = null; // the new PDF, in a worker that makes one
// These are called for every letter, so they skip PDFium's wrapper, which takes longer than
// they do. It would only turn their 1 or 0 into true or false. Functions that take text need it.
const OFTEN = [
  'FPDFText_GetUnicode', 'FPDFText_GetMatrix', 'FPDFText_GetLooseCharBox', 'FPDFText_GetCharBox',
  'FPDFText_GetTextObject', 'FPDFText_GetFontSize', 'FPDF_PageToDevice',
];
const ready = init({
  locateFile: () => new URL('./vendor/pdfium/pdfium.wasm', import.meta.url).href,
}).then((m) => {
  for (const name of OFTEN) m[name] = m.pdfium.wasmExports[name];
  m.PDFiumExt_Init();
  return m;
});

function withText(m, d, index, use) {
  const page = m.FPDF_LoadPage(d.doc, index);
  if (!page) return null;
  const text = m.FPDFText_LoadPage(page);
  try { return text ? use(page, text) : null; } finally {
    if (text) m.FPDFText_ClosePage(text);
    m.FPDF_ClosePage(page);
  }
}

function readCodes(m, text) {
  const codes = new Uint32Array(Math.max(0, m.FPDFText_CountChars(text)));
  for (let i = 0; i < codes.length; i++) codes[i] = m.FPDFText_GetUnicode(text, i);
  return codes;
}

// Older files store passwords in an alphabet of their own, which PDFium doesn't try. These
// are the characters it has in other places than Latin-1, as [first code, characters].
const PDF_LETTERS = [[0x18, '˘ˇˆ˙˝˛˚˜'], [0x80, '•†‡…—–ƒ⁄‹›−‰„“”‘’‚™ﬁﬂŁŒŠŸŽıłœšž'], [0xa0, '€']];

// Returns the spelling of the password that works, or undefined.
function findPassword(password, works) {
  if (works(password)) return password;
  const older = password?.replace(/[^\0-\xff]/g, (c) => {
    const [first, letters] = PDF_LETTERS.find(([, list]) => list.includes(c)) ?? [];
    return letters ? String.fromCharCode(first + letters.indexOf(c)) : c;
  }) ?? null;
  return older !== password && works(older) ? older : undefined;
}

function openFile(m, buffer, typed = null) {
  const heap = m.pdfium.wasmExports;
  const ptr = heap.malloc(buffer.byteLength) >>> 0;
  if (!ptr) throw new Error('This file is too large to open.');
  m.pdfium.HEAPU8.set(new Uint8Array(buffer), ptr);
  let doc;
  const password = findPassword(typed, (p) => (doc = m.FPDF_LoadMemDocument(ptr, buffer.byteLength, p)));
  if (!doc) {
    const code = m.FPDF_GetLastError();
    heap.free(ptr);
    throw Object.assign(new Error(ERRORS[code] ?? 'This file could not be opened.'), { code });
  }
  const formInfo = m.PDFiumExt_OpenFormFillInfo();
  const form = m.PDFiumExt_InitFormFillEnvironment(doc, formInfo);
  if (form) m.FPDF_SetFormFieldHighlightAlpha(form, 0);

  return { ptr, size: buffer.byteLength, password, doc, form, formInfo, count: m.FPDF_GetPageCount(doc), text: [], edited: false };
}

function readRaw(m, get) {
  const heap = m.pdfium.wasmExports, size = get(0, 0);
  if (size <= 2) return '';
  const ptr = heap.malloc(size);
  get(ptr, size);
  const text = m.pdfium.UTF16ToString(ptr, size);
  heap.free(ptr);
  return text;
}

const readText = (m, get) => (get(0, 0) > 20000 ? '' : readRaw(m, get).replace(/[\s\0-\x1f]+/g, ' ').trim());

// Many programs fill in a file name, or nothing useful, as the title.
const NO_TITLE = /^(microsoft (office )?(word|excel|powerpoint|publisher|visio) -.*|untitled( (document|presentation|spreadsheet|design|page))?[ \d-]*|(document|presentation|book|slide) ?\d*|powerpoint presentation|.*\.(pdf|docx?|docm|dotx?|rtf|odt|txt|xlsx?|xlsm|csv|pptx?|od[sp]|md|jpe?g|png|gif|tiff?|bmp|pub|html?|tex|dvi|e?ps|indd|qxd|psd|cdr|wpd|pages|dwg|vsdx?|tmp))$/i;

function readTitle(m, doc) {
  const title = readText(m, (ptr, size) => m.FPDF_GetMetaText(doc, 'Title', ptr, size));
  return /[\p{L}\p{N}]/u.test(title) && !NO_TITLE.test(title) ? title : '';
}

// How far down a page a bookmark points, as a fraction of its height as seen.
function placeOnPage(m, doc, page, dest, mem) {
  const f = (i) => m.pdfium.getValue(mem + i * 4, 'float'), has = (i) => m.pdfium.getValue(mem + i * 4, 'i32') !== 0;
  const turned = m.EPDF_GetPageRotationByIndex(doc, page);
  let x = null, y = null;
  if (m.FPDFDest_GetLocationInPage(dest, mem, mem + 4, mem + 8, mem + 12, mem + 16, mem + 20)) {
    if (has(0)) x = f(3);
    if (has(1)) y = f(4);
  } else {
    // Other ways to point: 3 and 7 give the top, 4 and 8 the left, 5 a rectangle.
    const view = m.FPDFDest_GetView(dest, mem, mem + 4), count = m.pdfium.getValue(mem, 'i32');
    if ((view === 3 || view === 7) && count > 0) y = f(1);
    if ((view === 4 || view === 8) && count > 0) x = f(1);
    if (view === 5 && count > 3) { x = f(turned === 3 ? 3 : 1); y = f(turned === 2 ? 2 : 4); }
  }
  const boxes = [MEDIA_BOX, CROP_BOX].map((box) => (m.EPDF_GetPageBoxByIndex(doc, page, box, mem) ? [f(0), f(1), f(2), f(3)] : null)).filter(Boolean);
  if (!boxes.length) return 0;
  // What shows is where the two overlap.
  const edge = (i, pick) => pick(...boxes.map((b) => b[i]));
  const left = edge(0, Math.max), top = edge(1, Math.min), right = edge(2, Math.min), bottom = edge(3, Math.max);
  const at = [
    y !== null && (top - y) / (top - bottom), x !== null && (x - left) / (right - left),
    y !== null && (y - bottom) / (top - bottom), x !== null && (right - x) / (right - left),
  ][turned];
  // The bottom edge would show the next page. It usually comes from a place of 0, 0.
  return at > 0 && at < 0.97 ? at : 0;
}

// The levels of the parts of a page that are tagged as headings, by their number. Parts of
// one heading share an object.
function headingTags(m, page) {
  const tree = m.FPDF_StructTree_GetForPage(page), tags = new Map(), others = [];
  if (!tree) return tags;
  const visit = (part, inside, deep) => {
    if (!part || deep > DEEPEST) return;
    const type = readText(m, (ptr, size) => m.FPDF_StructElement_GetType(part, ptr, size));
    const level = type === 'Title' ? 0 : type === 'H' ? 1 : +(/^H([1-9])$/.exec(type)?.[1] ?? NaN);
    const heading = Number.isNaN(level) ? inside : { level };
    for (let i = 0, n = m.FPDF_StructElement_CountChildren(part); i < n; i++) {
      const content = m.FPDF_StructElement_GetChildMarkedContentID(part, i); // only if it's on this page
      if (content < 0) visit(m.FPDF_StructElement_GetChildAtIndex(part, i), heading, deep + 1);
      else if (heading) tags.set(content, heading);
      else others.push(content);
    }
  };
  for (let i = 0, n = m.FPDF_StructTree_CountChildren(tree); i < n; i++) visit(m.FPDF_StructTree_GetChildAtIndex(tree, i), null, 0);
  m.FPDF_StructTree_Close(tree);
  // Reusable parts of a page have numbers of their own, so one can stand for two things.
  for (const content of others) tags.delete(content);
  return tags;
}

// Adds a page's tagged headings and its lines of text, for headings.js, to `found`.
function readLines(m, page, text, index, found) {
  const heap = m.pdfium.wasmExports, mem = heap.malloc(32), codes = readCodes(m, text);
  const started = performance.now(), tags = found.tagged ? headingTags(m, page) : new Map();
  found.tagTime += performance.now() - started;
  if (found.tagTime > TAG_TIME) found.tagged = null;
  const f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
  const width = m.FPDF_GetPageWidthF(page), height = m.FPDF_GetPageHeightF(page), SCALE = 20000;
  const seen = (x, y) => {
    m.FPDF_PageToDevice(page, 0, 0, SCALE, SCALE, 0, x, y, mem, mem + 4);
    return [m.pdfium.getValue(mem, 'i32'), m.pdfium.getValue(mem + 4, 'i32')];
  };
  // Where a character is, as fractions of the page: [left, top, right]
  const boxOf = (i) => {
    if (!m.FPDFText_GetLooseCharBox(text, i, mem)) return [0, 0, 0];
    const box = [f(0), f(1), f(2), f(3)], a = seen(box[0], box[1]), b = seen(box[2], box[3]);
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0])].map((v) => Math.min(1, Math.max(0, v / SCALE)));
  };
  // A word split over two lines is put together again, unless it looks like "Long-Term".
  const words = (from, to) => toText(codes, from, to).replace(/-\r\n(?=\p{Ll})/gu, '').replace(/-\r\n/g, '-').replace(/\s+/g, ' ').trim();
  const [ox, oy] = seen(0, 0), [ax, ay] = seen(1000, 0), [bx, by] = seen(0, 1000);
  // Reusable parts of a page number their contents separately, so their tags don't count.
  const own = new Set();
  if (tags.size) for (let i = 0, n = m.FPDFPage_CountObjects(page); i < n; i++) own.add(m.FPDFPage_GetObject(page, i));
  const looks = new Map(); // by text object: { bold, tag }
  const lookAt = (i) => {
    const obj = m.FPDFText_GetTextObject(text, i);
    if (!looks.has(obj)) {
      const font = obj && m.FPDFTextObj_GetFont(obj);
      let bold = false;
      if (font) {
        const size = m.FPDFFont_GetBaseFontName(font, 0, 0), ptr = heap.malloc(size + 1);
        m.FPDFFont_GetBaseFontName(font, ptr, size);
        const name = m.pdfium.UTF8ToString(ptr);
        heap.free(ptr);
        bold = BOLD_NAME.test(name.replace(/^[A-Z]{6}\+/, '')) || (m.FPDFFont_GetFlags(font) & FORCE_BOLD) !== 0 || m.FPDFFont_GetWeight(font) >= 600;
      }
      looks.set(obj, { bold, tag: own.has(obj) ? tags.get(m.FPDFPageObj_GetMarkedContentID(obj)) : undefined });
    }
    return looks.get(obj);
  };

  if (tags.size && found.tagged) {
    const headings = new Map(); // by tag: { page, level, y, spans }
    let last = null;
    for (let i = 0; i < codes.length; i++) {
      if (codes[i] <= 32) continue;
      const { tag } = lookAt(i);
      if (tag && tag === last) headings.get(tag).spans.at(-1)[1] = i + 1;
      else if (tag && headings.has(tag)) headings.get(tag).spans.push([i, i + 1]);
      else if (tag) headings.set(tag, { page: index, level: tag.level, y: boxOf(i)[1], spans: [[i, i + 1]] });
      last = tag;
    }
    // In the order of the tags, which can differ from the order things are drawn in.
    for (const tag of new Set(tags.values())) {
      if (!headings.has(tag)) continue;
      const { spans, ...h } = headings.get(tag);
      found.tagged.push({ ...h, title: spans.map((s) => words(...s)).join(' ') });
    }
  }

  for (let from = 0, to; from < codes.length; from = to + 1) {
    for (to = from; to < codes.length && codes[to] !== 10 && codes[to] !== 13;) to++;
    const ink = [];
    for (let i = from; i < to; i++) if (codes[i] > 32) ink.push(i);
    if (!ink.length) continue;
    found.chars += ink.length;
    // A few characters stand for the line, and all of them have to be bold.
    const samples = ink.length < 7 ? ink : [0, 0.2, 0.4, 0.6, 0.8, 1].map((at) => ink[Math.round(at * (ink.length - 1))]);
    if (!m.FPDFText_GetMatrix(text, samples[0], mem)) continue;
    const [a, b, c, d] = [f(0), f(1), f(2), f(3)];
    const across = (ax - ox) * a + (bx - ox) * b, down = (ay - oy) * a + (by - oy) * b;
    if (across <= 0 || Math.abs(down) > across * 0.05) continue; // only text that reads across the page
    const sizes = samples.map((i) => m.FPDFText_GetFontSize(text, i)).sort((p, q) => p - q);
    const size = roundSize(sizes[sizes.length >> 1] * Math.hypot(c, d)), bold = samples.every((i) => lookAt(i).bold);
    const usage = found.usage.get(size) ?? [0, 0];
    found.usage.set(size, [usage[0] + ink.length, usage[1] + (bold ? ink.length : 0)]);
    const first = boxOf(ink[0]), last = boxOf(ink.at(-1)), y = first[1];
    const left = Math.min(first[0], last[0]), right = Math.max(first[2], last[2]); // some languages run the other way
    // Long lines are kept without their text: they only show what is beside the others.
    found.lines.push({ page: index, y, end: last[1], left: left * width, right: right * width, height, size, bold, text: ink.length < 250 ? words(from, to) : '' });
  }
  heap.free(mem);
}

function closeFile(m, d) {
  if (d.form) m.PDFiumExt_ExitFormFillEnvironment(d.form);
  m.PDFiumExt_CloseFormFillInfo(d.formInfo);
  m.FPDF_CloseDocument(d.doc);
  m.pdfium.wasmExports.free(d.ptr);
}

// Ways to write a file: with its encryption, or without.
const AS_IT_WAS = 2, PLAIN = 3;

// Writes the document as a new PDF, a piece at a time, so the whole file never has to
// fit in PDFium's memory. Unless told otherwise, it won't need a password, even if the
// document did.
function writeFile(m, doc, use, how = PLAIN) {
  const heap = m.pdfium.wasmExports, writer = heap.malloc(8);
  const write = m.pdfium.addFunction((self, data, size) => {
    use(m.pdfium.HEAPU8.subarray(data >>> 0, (data >>> 0) + size));
    return 1;
  }, 'iiii');
  m.pdfium.setValue(writer, 1, 'i32');
  m.pdfium.setValue(writer + 4, write, 'i32');
  const written = m.FPDF_SaveAsCopy(doc, writer, how);
  m.pdfium.removeFunction(write);
  heap.free(writer);
  if (!written) throw new Error('the new file could not be made.');
}

// Adds pages, counted from 0, to the end of another document.
function copyPages(m, to, from, list) {
  const heap = m.pdfium.wasmExports, indexes = heap.malloc(list.length * 4), at = m.FPDF_GetPageCount(to);
  list.forEach((v, i) => m.pdfium.setValue(indexes + i * 4, v, 'i32'));
  const copied = m.FPDF_ImportPagesByIndex(to, from, indexes, list.length, at);
  heap.free(indexes);
  return copied && m.FPDF_GetPageCount(to) === at + list.length;
}

function join(chunks) {
  const all = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return all;
}

// Tells whether the pieces it is given contain a word, even if split between two. Words
// start with a slash. This goes through whole files, so it has to be fast.
function lookFor(word) {
  const wanted = Uint8Array.from(word, (c) => c.charCodeAt(0));
  let end = new Uint8Array(0);
  const within = (bytes) => {
    for (let at = bytes.indexOf(wanted[0]); at >= 0; at = bytes.indexOf(wanted[0], at + 1)) {
      let n = 1;
      while (n < wanted.length && bytes[at + n] === wanted[n]) n++;
      if (n === wanted.length) return true;
    }
    return false;
  };
  const look = (bytes) => {
    look.found ||= within(join([end, bytes.subarray(0, wanted.length)])) || within(bytes);
    end = join([end, bytes.subarray(-wanted.length)]).slice(1 - wanted.length);
  };
  look.found = false;
  return look;
}

// The browser's own viewer, which prints, runs the scripts in a file. They could show messages,
// or change what is in a form just before it's printed. So this writes the document with that
// type of action renamed to one nobody knows, and returns whether there were any. PDFium writes
// the type in one of two ways, however it was in the file: after its key, or as an object of its
// own. The word can also be in a text or an address, and that stays.
const SCRIPT = Uint8Array.from('/JavaScript', (c) => c.charCodeAt(0));
function writeSilent(m, doc, use) {
  const HELD = 32; // bytes that wait for the next piece, as the word can be split between two
  let held = new Uint8Array(0), found = false;
  const silence = (bytes) => {
    for (let at = bytes.indexOf(SCRIPT[0]); at >= 0; at = bytes.indexOf(SCRIPT[0], at + 1)) {
      if (!SCRIPT.every((c, i) => bytes[at + i] === c)) continue;
      const before = String.fromCharCode(...bytes.subarray(Math.max(0, at - 8), at)), after = bytes[at + SCRIPT.length];
      if (after === undefined || !/\/S\s*$|\bobj\s*$/.test(before) || /[^\s<>[\](){}/%]/.test(String.fromCharCode(after))) continue;
      bytes[at + 1] = 88; // X
      found = true;
    }
  };
  writeFile(m, doc, (c) => {
    const bytes = join([held, c]), end = Math.max(0, bytes.length - HELD);
    silence(bytes);
    use(bytes.subarray(0, end));
    held = bytes.slice(end);
  });
  use(held);
  return found;
}

function hasLayers(m, d, bytes) {
  const plain = lookFor(LAYERS), packed = lookFor('/ObjStm');
  plain(bytes);
  if (plain.found) return true;
  // Compressed objects can hide the word. Writing the file unpacks them.
  packed(bytes);
  if (packed.found) writeFile(m, d.doc, plain);
  return plain.found;
}

function hasAnnot(m, d, index, wanted) {
  for (let i = 0, n = m.EPDFPage_GetAnnotCountRaw(d.doc, index); i < n; i++) {
    const annot = m.EPDFPage_GetAnnotRaw(d.doc, index, i);
    if (!annot) continue;
    const type = m.FPDFAnnot_GetSubtype(annot);
    m.FPDFPage_CloseAnnot(annot);
    if (type === wanted) return true;
  }
  return false;
}

// Returns a copy of the file with what PDFium would lose attached to its pages, or null
// if there is nothing to lose.
function prepare(m, d, bytes, list, isForm) {
  if (isForm) for (const index of new Set(list)) drawForm(m, d, index);
  else if (!hasLayers(m, d, bytes)) return null;
  const chunks = [];
  writeFile(m, d.doc, (c) => chunks.push(c.slice()));
  const copy = join(chunks);
  const added = attach(copy, [...new Set(list)].map((i) => m.EPDFDoc_GetPageObjectNumberByIndex(d.doc, i)), isForm);
  return added && join([copy, added]);
}

function hasFields(m, page) {
  for (let i = 0, n = m.FPDFPage_GetAnnotCount(page); i < n; i++) {
    const annot = m.FPDFPage_GetAnnot(page, i), type = m.FPDFAnnot_GetSubtype(annot);
    m.FPDFPage_CloseAnnot(annot);
    if (type === ANNOT_WIDGET) return true;
  }
  return false;
}

// Some files store what was typed in a form without how it looks. Drawing the form
// makes PDFium work that out, so the values can be copied with the page.
function drawForm(m, d, index) {
  const page = m.FPDF_LoadPage(d.doc, index);
  if (!page) return;
  if (hasFields(m, page)) {
    const bitmap = m.FPDFBitmap_CreateEx(8, 8, FORMAT_BGRA, 0, 0);
    showForm(m, d, page);
    m.FPDF_FFLDraw(d.form, bitmap, page, 0, 0, 8, 8, 0, RENDER_FLAGS);
    m.FORM_OnBeforeClosePage(page, d.form);
    m.FPDFBitmap_Destroy(bitmap);
  }
  m.FPDF_ClosePage(page);
}

function isSigned(m, d) {
  for (let i = 0, n = m.FPDF_GetSignatureCount(d.doc); i < n; i++) {
    if (m.FPDFSignatureObj_GetContents(m.FPDF_GetSignatureObject(d.doc, i), 0, 0) > 0) return true;
  }
  return false;
}

// The file with what was filled in, and still with its password. Signed files are added to,
// so that what was signed is still in there as it was. Returns { bytes, breaks }, where
// `breaks` tells that this didn't work, and the signature is no longer valid.
function filledFile(m, d) {
  const write = (doc, how) => {
    const chunks = [];
    writeFile(m, doc, (c) => chunks.push(c.slice()), how);
    return join(chunks);
  };
  const all = Array.from({ length: m.FPDF_GetPageCount(d.doc) }, (_, i) => m.EPDFDoc_GetPageObjectNumberByIndex(d.doc, i));
  // A straightened page takes over the object of the page it was made from, as bookmarks and
  // links lead to that.
  const pages = d.order ? d.order.map((i) => all[d.straight?.get(i) ?? i]) : all, swaps = new Map();
  for (const i of d.order ?? []) if (d.straight?.has(i)) swaps.set(all[d.straight.get(i)], { from: all[i], ...d.placers.get(i) });
  const keepLabels = pages.length === d.count && pages.every((n, i) => n === all[i]);
  // What was added and deleted again is still in the document, though nothing shows it, and so
  // are deleted pages. It's gone once PDFium has opened the new file and written that.
  const writeTidy = (how) => {
    let bytes = write(d.doc, how);
    if (d.order) bytes = join([bytes, arrangePages(bytes, all, pages, () => write(d.doc, PLAIN), { swaps, keepLabels })]);
    else if (!d.leftovers) return bytes;
    let again = null, isRight = true;
    try {
      again = openFile(m, bytes.buffer, how === PLAIN ? null : d.password);
      isRight = m.FPDF_GetPageCount(again.doc) === pages.length;
      if (isRight) return write(again.doc, how);
    } catch (e) {
      if (all.some((n) => !pages.includes(n))) throw e; // deleted pages mustn't be left in it
    } finally { if (again) closeFile(m, again); }
    if (!isRight) throw new Error('its pages could not be put in order.');
    return bytes; // no room for two: saving matters more
  };
  const copy = writeTidy(AS_IT_WAS);
  if (isSigned(m, d)) {
    const original = m.pdfium.HEAPU8.slice(d.ptr, d.ptr + d.size);
    let blank = null;
    try {
      blank = openFile(m, original.buffer, d.password);
      return { bytes: join([original, ...addFilled(original, write(blank.doc, PLAIN), writeTidy(PLAIN), copy, pages)]), breaks: false };
    } catch { /* damaged or too large: the whole file anew is the best that can be done */ } finally { if (blank) closeFile(m, blank); }
  }
  let added = null;
  try { added = tidyForm(copy, pages); } catch { /* damaged, but what was filled in is there */ }
  return { bytes: added ? join([copy, added]) : copy, breaks: isSigned(m, d) };
}

// Gets the form ready on a page that was just loaded. PDFium makes looks for tick boxes that
// have none, but forgets that they were ticked, so that is put back.
function showForm(m, d, page) {
  const { form } = d, ticked = [];
  for (let i = 0, n = m.FPDFPage_GetAnnotCount(page); i < n; i++) {
    const annot = m.FPDFPage_GetAnnot(page, i);
    if (!annot) continue;
    if (m.FPDFAnnot_GetSubtype(annot) === ANNOT_WIDGET && !m.FPDFAnnot_HasKey(annot, 'AP') && !m.FPDFAnnot_HasKey(annot, 'AS')
      && m.FPDFAnnot_GetFormFieldType(form, annot) === TICK_BOX) {
      ticked.push([i, readText(m, (ptr, size) => m.FPDFAnnot_GetStringValue(annot, 'V', ptr, size))]);
    }
    m.FPDFPage_CloseAnnot(annot);
  }
  m.FORM_OnAfterLoadPage(page, form);
  for (const [i, own] of ticked) {
    const annot = m.FPDFPage_GetAnnot(page, i), value = own || fieldText(m, d, annot); // it can be on the parent
    if (value && value !== 'Off' && !m.FPDFAnnot_IsChecked(form, annot) && m.FORM_SetFocusedAnnot(form, annot)) {
      m.FORM_OnChar(form, page, SPACE, 0);
      m.FORM_ForceToKillFocus(form);
    }
    m.FPDFPage_CloseAnnot(annot);
  }
}

function withForm(m, d, index, use) {
  const page = d.form && m.FPDF_LoadPage(d.doc, index);
  if (!page) return null;
  showForm(m, d, page);
  try { return use(page); } finally {
    m.FORM_OnBeforeClosePage(page, d.form);
    m.FPDF_ClosePage(page);
  }
}

const fieldText = (m, d, annot) => readRaw(m, (ptr, size) => m.FPDFAnnot_GetFormFieldValue(d.form, annot, ptr, size)).replace(/\r\n?/g, '\n');
const choicesOf = (m, d, annot) => Array.from({ length: Math.max(0, m.FPDFAnnot_GetOptionCount(d.form, annot)) }, (_, i) => i);

const LOADED_AT_ONCE = 200; // pages, so memory doesn't run out

// The pages that a field is on, as one can be in many places.
function placesOf(m, d, field) {
  if (!d.places) {
    d.places = new Map();
    for (let i = 0, count = m.FPDF_GetPageCount(d.doc); i < count; i++) {
      if (!hasAnnot(m, d, i, ANNOT_WIDGET)) continue;
      withForm(m, d, i, (page) => eachWidget(m, d, page, (annot, group) => {
        if (!d.places.has(group)) d.places.set(group, new Set());
        d.places.get(group).add(i);
      }));
    }
  }
  return [...d.places.get(field) ?? []];
}

function eachWidget(m, d, page, use) {
  for (let i = 0, n = m.FPDFPage_GetAnnotCount(page); i < n; i++) {
    const annot = m.FPDFPage_GetAnnot(page, i);
    if (!annot) continue;
    if (m.FPDFAnnot_GetSubtype(annot) === ANNOT_WIDGET) use(annot, m.EPDFAnnot_GetFormFieldObjectNumber(d.form, annot));
    m.FPDFPage_CloseAnnot(annot);
  }
}

// Loads pages for as long as `use` runs. PDFium only draws a field anew on loaded pages.
function withForms(m, d, indexes, use) {
  const pages = [];
  try {
    for (const i of indexes) {
      const page = m.FPDF_LoadPage(d.doc, i);
      if (!page) continue;
      pages.push(page);
      showForm(m, d, page);
    }
    return use(pages);
  } finally {
    for (const page of pages) {
      m.FORM_OnBeforeClosePage(page, d.form);
      m.FPDF_ClosePage(page);
    }
  }
}

// Draws a field anew on a page, a little plainer than PDFium does while filling it in.
function redrawField(m, d, page, field) {
  eachWidget(m, d, page, (annot, group) => {
    if (group === field && m.FPDFAnnot_GetFormFieldType(d.form, annot) >= COMBO) m.EPDFAnnot_GenerateFormFieldAP(annot);
  });
}

// Leaves a list of choices without one, which PDFium's forms can't do, on all these pages.
function clearChoice(m, d, annot, field, pages) {
  withUtf16(m, '', (empty) => m.EPDFAnnot_SetFormFieldValue(d.form, annot, empty));
  for (const page of pages) redrawField(m, d, page, field);
}

// Scrolls a list so that the first option picked is in sight, or all of them if they fit, as
// PDFium draws it from its first option. Returns whether some are out of sight.
function scrollList(m, d, annot, picked, count) {
  const heap = m.pdfium.wasmExports, mem = heap.malloc(16), f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
  const size = (m.FPDFAnnot_GetFontSize(d.form, annot, mem) && f(0)) || 12;
  m.FPDFAnnot_GetRect(annot, mem);
  const rows = Math.max(1, Math.floor((Math.abs(f(1) - f(3)) - 1) / (size * 1.17)));
  heap.free(mem);
  // Where it starts belongs to the field, which can be shared by several places.
  const isOwn = m.EPDFAnnot_GetFormFieldObjectNumber(d.form, annot) === m.EPDFAnnot_GetObjectNumber(annot);
  const first = Math.min(...picked), last = Math.max(...picked);
  const top = isOwn && last >= rows ? Math.max(0, Math.min(first, count - rows)) : 0;
  if (isOwn) m.EPDFAnnot_SetNumberValue(annot, 'TI', top);
  return last >= top + rows;
}

// Whether text runs past the edge of its field, where it can't be seen. Its rectangle
// doesn't tell which way the field is turned, so the text only has to fit one way.
function isCut(m, annot, multiline) {
  const heap = m.pdfium.wasmExports, mem = heap.malloc(16), f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
  let left = 0, bottom = 0, right = 0;
  const visit = (obj, deep) => {
    const type = m.FPDFPageObj_GetType(obj);
    if (type === OBJ_FORM && deep < 8) for (let i = 0, n = m.FPDFFormObj_CountObjects(obj); i < n; i++) visit(m.FPDFFormObj_GetObject(obj, i), deep + 1);
    if (type !== OBJ_TEXT || !m.FPDFPageObj_GetBounds(obj, mem, mem + 4, mem + 8, mem + 12)) return;
    left = Math.min(left, f(0)); bottom = Math.min(bottom, f(1)); right = Math.max(right, f(2));
  };
  for (let i = 0, n = m.FPDFAnnot_GetObjectCount(annot); i < n; i++) visit(m.FPDFAnnot_GetObject(annot, i), 0);
  m.FPDFAnnot_GetRect(annot, mem);
  const w = Math.abs(f(2) - f(0)), h = Math.abs(f(1) - f(3));
  heap.free(mem);
  return left < -2 || right > Math.max(w, multiline ? 0 : h) + 2 || (multiline && bottom < -2);
}

// Turns places on a page seen upright, in points from its top left corner, into the page's
// own. `turn` has the first four numbers of a matrix that does the same.
function placer(m, page) {
  const W = m.FPDF_GetPageWidthF(page), H = m.FPDF_GetPageHeightF(page), FINE = 100;
  const at = (x, y) => {
    const mem = m.pdfium.wasmExports.malloc(16);
    m.FPDF_DeviceToPage(page, 0, 0, Math.round(W * FINE), Math.round(H * FINE), 0, Math.round(x * FINE), Math.round(y * FINE), mem, mem + 8);
    const spot = [m.pdfium.getValue(mem, 'double'), m.pdfium.getValue(mem + 8, 'double')];
    m.pdfium.wasmExports.free(mem);
    return spot;
  };
  const [x0, y0] = at(0, 0), [x1, y1] = at(100, 0), [x2, y2] = at(0, 100);
  return { at, turn: [(x1 - x0) / 100, (y1 - y0) / 100, (x0 - x2) / 100, (y0 - y2) / 100] };
}

const nameOf = (m, annot) => readText(m, (ptr, size) => m.FPDFAnnot_GetStringValue(annot, 'NM', ptr, size));

function withUtf16(m, text, use) {
  const size = text.length * 2 + 2, ptr = m.pdfium.wasmExports.malloc(size);
  m.pdfium.stringToUTF16(text, ptr, size);
  try { return use(ptr); } finally { m.pdfium.wasmExports.free(ptr); }
}

// Calls use(annot, about, i) for everything on a page that PDF View added. Once the page is
// turned, that lies on its side, and the window can't show it like that. So then it counts as
// a part of the page, until the page is turned back.
function eachStamp(m, page, use, isTurned = (about) => about.turn !== undefined && about.turn !== m.FPDFPage_GetRotation(page)) {
  for (let i = m.FPDFPage_GetAnnotCount(page) - 1; i >= 0; i--) {
    const annot = m.FPDFPage_GetAnnot(page, i);
    if (!annot) continue;
    const isOurs = m.FPDFAnnot_GetSubtype(annot) === ANNOT_STAMP && m.FPDFAnnot_HasKey(annot, STAMP_KEY);
    const about = isOurs && readStamp(readRaw(m, (ptr, size) => m.FPDFAnnot_GetStringValue(annot, STAMP_KEY, ptr, size)));
    if (about && !isTurned(about)) use(annot, about, i);
    m.FPDFPage_CloseAnnot(annot);
  }
}

// Moves a stamp that stays as it is otherwise, and returns whether it could. A new one takes
// more memory each time, because PDFium keeps the pictures of the old ones.
function moveStamp(m, page, annot, about, stamp) {
  if (writeStamp({ ...about, turn: 0 }) !== writeStamp({ ...readStamp(writeStamp(stamp)), turn: 0 })) return false;
  const mem = m.pdfium.wasmExports.malloc(16), { at, turn: [a, b, c, e] } = placer(m, page);
  try {
    if (!m.FPDFAnnot_GetRect(annot, mem)) return false;
    const [l, t, r, bottom] = [0, 1, 2, 3].map((i) => m.pdfium.getValue(mem + i * 4, 'float')), across = r - l, up = t - bottom;
    const isTurned = Math.abs(a) < Math.abs(b), [w, h] = isTurned ? [up, across] : [across, up], unit = Math.hypot(a, b);
    if (Math.abs(h - stamp.h * unit) > 0.1 || (stamp.kind !== 'text' && Math.abs(w - stamp.w * unit) > 0.1)) return false;
    // It goes right and down from here, on the page seen upright.
    const [x1, y1] = at(stamp.x, stamp.y), x2 = x1 + Math.sign(a - c) * across, y2 = y1 + Math.sign(b - e) * up;
    [Math.min(x1, x2), Math.max(y1, y2), Math.max(x1, x2), Math.min(y1, y2)].forEach((v, i) => m.pdfium.setValue(mem + i * 4, v, 'float'));
    return !!m.FPDFAnnot_SetRect(annot, mem);
  } finally { m.pdfium.wasmExports.free(mem); }
}

function addStamp(m, d, page, stamp) {
  const heap = m.pdfium.wasmExports, { at, turn } = placer(m, page), [a, b, c, e] = turn;
  const { name, kind, x, y, h, color, image } = stamp, isText = kind === 'text';
  const annot = m.EPDFPage_CreateAnnot(page, ANNOT_STAMP); // an object of its own: some programs skip others
  if (!annot) throw new Error('This could not be added to the page.');
  const objects = [], mem = heap.malloc(16);
  let { w } = stamp;
  try {
    if (image) {
      const { width, height, alpha } = image, bitmap = m.FPDFBitmap_CreateEx(width, height, FORMAT_BGRA, 0, 0);
      if (!bitmap) throw new Error('Not enough memory to add this.');
      const start = m.FPDFBitmap_GetBuffer(bitmap) >>> 0, pixels = new Uint32Array(m.pdfium.HEAPU8.buffer, start, width * height);
      const ink = (color[0] << 16) | (color[1] << 8) | color[2], own = image.pixels;
      for (let i = 0; i < alpha.length; i++) pixels[i] = (alpha[i] << 24) | (own ? (own[i * 4] << 16) | (own[i * 4 + 1] << 8) | own[i * 4 + 2] : ink);
      const picture = m.FPDFPageObj_NewImageObj(d.doc);
      m.FPDFImageObj_SetBitmap(0, 0, picture, bitmap);
      m.FPDFBitmap_Destroy(bitmap);
      m.FPDFPageObj_Transform(picture, a * w, b * w, c * h, e * h, ...at(x, y + h));
      objects.push(picture);
    } else if (isText) {
      const { pdf, base } = fontOf(stamp), font = (d.fonts ??= {})[pdf] ??= m.FPDFText_LoadStandardFont(d.doc, pdf);
      stamp.text.split('\n').forEach((line, i) => {
        if (!line.trim()) return;
        const text = m.FPDFPageObj_CreateTextObj(d.doc, font, stamp.size);
        withUtf16(m, line, (ptr) => m.FPDFText_SetText(text, ptr));
        // Other programs cut off what is outside the box, and letters can be a little wider there.
        if (m.FPDFPageObj_GetBounds(text, mem, mem + 4, mem + 8, mem + 12)) w = Math.max(w, m.pdfium.getValue(mem + 8, 'float') + PAD * 2);
        m.FPDFPageObj_Transform(text, a, b, c, e, ...at(x + PAD, y + PAD + (i * LINE + base) * stamp.size));
        m.FPDFPageObj_SetFillColor(text, ...color, 255);
        objects.push(text);
      });
    } else if (kind === 'shape') {
      const { line, head } = shapePaths(stamp);
      for (const steps of head ? [line, head] : [line]) {
        const [[, ...from], ...rest] = steps, path = m.FPDFPageObj_CreateNewPath(...at(x + from[0], y + from[1]));
        for (const [how, ...to] of rest) {
          const spots = []; // in twos
          for (let i = 0; i < to.length; i += 2) spots.push(...at(x + to[i], y + to[i + 1]));
          if (how === 'Z') m.FPDFPath_Close(path); else if (how === 'L') m.FPDFPath_LineTo(path, ...spots); else m.FPDFPath_BezierTo(path, ...spots);
        }
        m.FPDFPath_SetDrawMode(path, steps === head ? 2 : 0, steps === head ? 0 : 1); // 2 fills it
        m.FPDFPageObj_SetFillColor(path, ...color, 255);
        m.FPDFPageObj_SetStrokeColor(path, ...color, 255);
        m.FPDFPageObj_SetStrokeWidth(path, stamp.pen * Math.hypot(a, b));
        m.FPDFPageObj_SetLineCap(path, stamp.shape === 'arrow' ? 1 : 0);
        objects.push(path);
      }
    } else {
      const unit = w / 1000, spot = (px, py) => at(x + px * unit, y + py * unit);
      for (const stroke of stamp.strokes) {
        let path = 0;
        trace(stroke, (px, py) => { path = m.FPDFPageObj_CreateNewPath(...spot(px, py)); },
          (x1, y1, x2, y2, x3, y3) => m.FPDFPath_BezierTo(path, ...spot(x1, y1), ...spot(x2, y2), ...spot(x3, y3)));
        m.FPDFPath_SetDrawMode(path, 0, 1);
        m.FPDFPageObj_SetStrokeColor(path, ...color, 255);
        m.FPDFPageObj_SetStrokeWidth(path, stamp.pen * unit * Math.hypot(a, b));
        m.FPDFPageObj_SetLineCap(path, 1); // round
        m.FPDFPageObj_SetLineJoin(path, 1);
        objects.push(path);
      }
    }
    const [x1, y1] = at(x, y), [x2, y2] = at(x + w, y + h);
    [Math.min(x1, x2), Math.max(y1, y2), Math.max(x1, x2), Math.min(y1, y2)].forEach((v, i) => m.pdfium.setValue(mem + i * 4, v, 'float'));
    m.FPDFAnnot_SetRect(annot, mem);
    m.FPDFAnnot_SetFlags(annot, PRINTED);
    for (const [key, value] of [['NM', name], [STAMP_KEY, writeStamp({ ...stamp, turn: m.FPDFPage_GetRotation(page) })], ['Contents', isText ? stamp.text : '']]) {
      withUtf16(m, value, (ptr) => m.FPDFAnnot_SetStringValue(annot, key, ptr));
    }
    for (const object of objects) if (!m.FPDFAnnot_AppendObject(annot, object)) throw new Error('This could not be added to the page.');
  } finally {
    heap.free(mem);
    m.FPDFPage_CloseAnnot(annot);
  }
}

// The ink of a picture that was added earlier.
function stampImage(m, d, page, annot) {
  const heap = m.pdfium.wasmExports, mem = heap.malloc(8), picture = m.FPDFAnnot_GetObject(annot, 0);
  let bitmap = 0;
  try {
    if (!picture || m.FPDFPageObj_GetType(picture) !== OBJ_IMAGE || !m.FPDFImageObj_GetImagePixelSize(picture, mem, mem + 4)) return null;
    const width = m.pdfium.getValue(mem, 'i32'), height = m.pdfium.getValue(mem + 4, 'i32');
    if (width * height > 2e7) return null;
    m.FPDFImageObj_SetMatrix(picture, width, 0, 0, height, 0, 0); // only in this loaded copy
    bitmap = m.FPDFImageObj_GetRenderedBitmap(d.doc, page, picture);
    if (!bitmap || m.FPDFBitmap_GetFormat(bitmap) !== FORMAT_BGRA || m.FPDFBitmap_GetWidth(bitmap) !== width || m.FPDFBitmap_GetHeight(bitmap) !== height) return null;
    const start = m.FPDFBitmap_GetBuffer(bitmap) >>> 0, stride = m.FPDFBitmap_GetStride(bitmap), alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) alpha[y * width + x] = m.pdfium.HEAPU8[start + y * stride + x * 4 + 3];
    return { width, height, alpha };
  } finally {
    if (bitmap) m.FPDFBitmap_Destroy(bitmap);
    heap.free(mem);
  }
}

function drawGray(m, d, page, W, H) {
  const bitmap = m.FPDFBitmap_CreateEx(W, H, FORMAT_GRAY, 0, 0);
  if (!bitmap) throw new Error('Not enough memory to clean this page.');
  try {
    m.FPDFBitmap_FillRect(bitmap, 0, 0, W, H, 0xffffffff);
    m.FPDF_RenderPageBitmap(bitmap, page, 0, 0, W, H, 0, GRAY_FLAGS);
    if (d.form) m.FPDF_FFLDraw(d.form, bitmap, page, 0, 0, W, H, 0, GRAY_FLAGS);
    const start = m.FPDFBitmap_GetBuffer(bitmap) >>> 0, stride = m.FPDFBitmap_GetStride(bitmap);
    if (stride === W) return m.pdfium.HEAPU8.slice(start, start + W * H);
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) out.set(m.pdfium.HEAPU8.subarray(start + y * stride, start + y * stride + W), y * W);
    return out;
  } finally { m.FPDFBitmap_Destroy(bitmap); }
}

// Draws the page without what was added to it, and calls `use` with the RGBA image, which can be
// large. It's still in PDFium's memory, so `use` can't ask PDFium for anything.
function drawColor(m, page, W, H, use) {
  const bitmap = m.FPDFBitmap_CreateEx(W, H, FORMAT_BGRA, 0, 0);
  if (!bitmap) throw new Error('Not enough memory to straighten this page.');
  try {
    m.FPDFBitmap_FillRect(bitmap, 0, 0, W, H, 0xffffffff);
    m.FPDF_RenderPageBitmap(bitmap, page, 0, 0, W, H, 0, 0x10); // RGBA byte order
    const start = m.FPDFBitmap_GetBuffer(bitmap) >>> 0;
    return use(m.pdfium.HEAPU8.subarray(start, start + W * H * 4));
  } finally { m.FPDFBitmap_Destroy(bitmap); }
}

// Makes a page's text invisible in this loaded copy only, and finds its images.
function hideText(m, page, W, H) {
  const heap = m.pdfium.wasmExports, mem = heap.malloc(24);
  const f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
  const images = [];
  let hidden = 0;
  const visit = (obj, chain) => {
    const type = m.FPDFPageObj_GetType(obj);
    if (type === OBJ_TEXT) {
      const mode = m.FPDFTextObj_GetTextRenderMode(obj);
      if (mode !== TEXT_INVISIBLE && mode !== TEXT_CLIP && m.FPDFTextObj_SetTextRenderMode(obj, TEXT_INVISIBLE)) hidden++;
    } else if (type === OBJ_IMAGE && m.FPDFPageObj_GetBounds(obj, mem, mem + 4, mem + 8, mem + 12)) {
      const [l, b, r, t] = [f(0), f(1), f(2), f(3)];
      const corners = [[l, b], [r, b], [l, t], [r, t]].map((c) => {
        const [x, y] = chain.reduceRight(([px, py], [A, B, C, D, E, F]) => [A * px + C * py + E, B * px + D * py + F], c);
        m.FPDF_PageToDevice(page, 0, 0, W, H, 0, x, y, mem, mem + 4);
        return [m.pdfium.getValue(mem, 'i32'), m.pdfium.getValue(mem + 4, 'i32')];
      });
      const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
      const rect = { x0: Math.max(0, Math.min(...xs)), y0: Math.max(0, Math.min(...ys)), x1: Math.min(W, Math.max(...xs)), y1: Math.min(H, Math.max(...ys)) };
      if (rect.x1 > rect.x0 && rect.y1 > rect.y0) images.push(rect);
    } else if (type === OBJ_FORM && chain.length < 8) {
      const matrix = m.FPDFPageObj_GetMatrix(obj, mem) ? [0, 1, 2, 3, 4, 5].map(f) : [1, 0, 0, 1, 0, 0];
      for (let i = 0, n = m.FPDFFormObj_CountObjects(obj); i < n; i++) visit(m.FPDFFormObj_GetObject(obj, i), [...chain, matrix]);
    }
  };
  for (let i = 0, n = m.FPDFPage_CountObjects(page); i < n; i++) visit(m.FPDFPage_GetObject(page, i), []);
  heap.free(mem);
  return { hidden, images };
}

function cleanPage(m, d, index, W, H, dpi, { mode, strength }) {
  const page = m.FPDF_LoadPage(d.doc, index);
  if (!page) throw new Error(`Page ${inWindow(d, index) + 1} is damaged and can't be cleaned.`);
  try {
    if (d.form) showForm(m, d, page);
    const gray = drawGray(m, d, page, W, H);
    const { hidden, images } = hideText(m, page, W, H);
    const rest = hidden ? drawGray(m, d, page, W, H) : null;
    return { gray, ...clean({ page: gray, rest, images, W, H, dpi, mode, strength }) };
  } finally {
    if (d.form) m.FORM_OnBeforeClosePage(page, d.form);
    m.FPDF_ClosePage(page);
  }
}

// Averages k x k blocks of an area into an RGBA image.
function shrink(k, w, h, at) {
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) sum += at(x * k + i, y * k + j);
      const q = (y * w + x) * 4;
      rgba[q] = rgba[q + 1] = rgba[q + 2] = sum / (k * k);
    }
  }
  return new ImageData(rgba, w, h);
}

function rights(m, doc) {
  const flags = m.FPDF_GetDocPermissions(doc);
  const arrange = m.FPDF_GetSecurityHandlerRevision(doc) > 2 ? MAY_ARRANGE : 0; // means nothing in the oldest kind
  return { mayPrint: (flags & MAY_PRINT) !== 0, mayAdd: (flags & MAY_COMMENT) !== 0, mayFill: (flags & (MAY_COMMENT | MAY_FILL)) !== 0, mayArrange: (flags & (MAY_CHANGE | arrange)) !== 0 };
}

// Turns a page, given in quarter turns.
function turnPage(m, d, place, turn) {
  delete d.text[place]; // it can come in another order now
  const page = m.FPDF_LoadPage(d.doc, place);
  if (!page) return;
  const before = m.FPDFPage_GetRotation(page);
  if (before !== turn) {
    // Older versions didn't write down which way up the page was.
    eachStamp(m, page, (annot, about) => {
      withUtf16(m, writeStamp({ ...about, turn: before }), (ptr) => m.FPDFAnnot_SetStringValue(annot, STAMP_KEY, ptr));
    }, (about) => about.turn !== undefined);
    m.FPDFPage_SetRotation(page, turn);
  }
  m.FPDF_ClosePage(page);
}

// Puts a JPEG in a new picture, as it is.
function loadJpeg(m, d, jpeg) {
  const heap = m.pdfium.wasmExports, ptr = heap.malloc(jpeg.length) >>> 0;
  if (!ptr) throw new Error('Not enough memory to straighten this page.');
  m.pdfium.HEAPU8.set(jpeg, ptr);
  const picture = m.FPDFPageObj_NewImageObj(d.doc), isLoaded = m.EPDFImageObj_SetJpeg(0, 0, picture, ptr, jpeg.length);
  heap.free(ptr);
  if (!isLoaded) { m.FPDFPageObj_Destroy(picture); throw new Error('This page could not be straightened.'); }
  return picture;
}

// What is on a scanned page: how many pixels its picture has for each point, and whether it has
// text, which is invisible and lies over the picture. Returns null for other pages.
function readScan(m, page) {
  const mem = m.pdfium.wasmExports.malloc(24), f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
  const W = m.FPDF_GetPageWidthF(page), H = m.FPDF_GetPageHeightF(page);
  let covered = 0, density = 0, hasText = false, isScan = true, drawn = 0;
  const visit = (obj, unit, deep) => {
    const type = m.FPDFPageObj_GetType(obj);
    if (type === OBJ_TEXT) {
      if (m.FPDFTextObj_GetTextRenderMode(obj) === TEXT_INVISIBLE) hasText = true; else isScan = false;
    } else if (type === OBJ_PATH || type === OBJ_SHADING) drawn++;
    else if (type === OBJ_FORM && deep < 8) {
      const inner = m.FPDFPageObj_GetMatrix(obj, mem) ? unit * Math.sqrt(Math.abs(f(0) * f(3) - f(1) * f(2))) : unit;
      for (let i = 0, n = m.FPDFFormObj_CountObjects(obj); i < n; i++) visit(m.FPDFFormObj_GetObject(obj, i), inner, deep + 1);
    } else if (type === OBJ_IMAGE && m.FPDFPageObj_GetMatrix(obj, mem)) {
      const area = Math.abs(f(0) * f(3) - f(1) * f(2)) * unit * unit; // in points
      if (!area || !m.FPDFImageObj_GetImagePixelSize(obj, mem, mem + 4)) return;
      covered += area;
      density = Math.max(density, Math.sqrt((m.pdfium.getValue(mem, 'i32') * m.pdfium.getValue(mem + 4, 'i32')) / area));
    }
  };
  for (let i = 0, n = m.FPDFPage_CountObjects(page); i < n; i++) visit(m.FPDFPage_GetObject(page, i), 1, 0);
  m.pdfium.wasmExports.free(mem);
  return isScan && drawn <= MOST_DRAWN && covered >= W * H * 0.5 ? { density, hasText } : null;
}

// Draws a scanned page straight. `found` is from findWarp, for the page drawn in lw x lh pixels.
// Returns the RGBA image, its width and height, and the size in points.
function drawStraight(m, page, { density }, found, lw, lh) {
  const pw = m.FPDF_GetPageWidthF(page), ph = m.FPDF_GetPageHeightF(page), most = Math.sqrt(MAX_SCAN_PIXELS / (pw * ph));
  // The old page is drawn larger than its picture, so that doing this twice, once by PDFium and
  // once here, doesn't make it less sharp.
  const fine = Math.min(density * 2, most), W = Math.max(1, Math.round(pw * fine)), H = Math.max(1, Math.round(ph * fine));
  const width = (found.width * pw) / lw, height = (found.height * ph) / lh;
  const [w, h] = [width, height].map((v) => Math.max(1, Math.round(v * Math.min(density, most))));
  const toOld = multiply(scale(W / lw, H / lh), multiply(found.toOld, scale(found.width / w, found.height / h)));
  return { pixels: drawColor(m, page, W, H, (image) => warp(image, W, H, toOld, w, h)), w, h, width, height };
}

// Returns what turns places on a page, in its own units, into places on the straight one.
function straightPlacer(m, page, found, lw, lh, height) {
  const FINE = 100, mem = m.pdfium.wasmExports.malloc(8);
  const seen = (x, y) => {
    m.FPDF_PageToDevice(page, 0, 0, lw * FINE, lh * FINE, 0, x, y, mem, mem + 4);
    return [m.pdfium.getValue(mem, 'i32') / FINE, m.pdfium.getValue(mem + 4, 'i32') / FINE];
  };
  const [ox, oy] = seen(0, 0), [ax, ay] = seen(1000, 0), [bx, by] = seen(0, 1000), unit = height / found.height;
  const across = m.FPDF_GetPageWidthF(page) / lw;
  m.pdfium.wasmExports.free(mem);
  return (x, y) => {
    const [X, Y] = move(found.toNew, ox + ((ax - ox) * x + (bx - ox) * y) / 1000, oy + ((ay - oy) * x + (by - oy) * y) / 1000);
    return [X * across, height - Y * unit];
  };
}

// The invisible text of a scan, so that it can still be found and copied. `place` turns places on
// the old page, in its own units, into places on the new one. Perspective can't be had in text, but
// for a word or a line on its own it's as good as a turn and a stretch. Returns the new page.
function bringText(m, d, from, place) {
  const heap = m.pdfium.wasmExports, index = m.FPDF_GetPageCount(d.doc);
  if (!copyPages(m, d.doc, d.doc, [from])) return 0;
  const copy = m.FPDF_LoadPage(d.doc, index), mem = heap.malloc(16), f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
  const own = [], loose = []; // text on the page itself, and what was in groups
  // Takes text out of a group, such as the one some programs put all of it in.
  const empty = (group, deep) => {
    const matrix = m.FPDFPageObj_GetMatrix(group, mem) ? [0, 1, 2, 3, 4, 5].map(f) : [1, 0, 0, 1, 0, 0], found = [];
    for (let i = m.FPDFFormObj_CountObjects(group) - 1; i >= 0; i--) {
      const obj = m.FPDFFormObj_GetObject(group, i), type = m.FPDFPageObj_GetType(obj);
      if (type === OBJ_FORM && deep < 8) found.push(...empty(obj, deep + 1));
      else if (type === OBJ_TEXT && m.FPDFFormObj_RemoveObject(group, obj)) found.push(obj);
    }
    for (const obj of found) m.FPDFPageObj_Transform(obj, ...matrix);
    return found;
  };
  for (let i = m.FPDFPage_CountObjects(copy) - 1; i >= 0; i--) {
    const obj = m.FPDFPage_GetObject(copy, i), type = m.FPDFPageObj_GetType(obj);
    if (type === OBJ_TEXT) { own.push(obj); continue; }
    if (type === OBJ_FORM) loose.push(...empty(obj, 0));
    m.FPDFPage_RemoveObject(copy, obj);
    m.FPDFPageObj_Destroy(obj);
  }
  for (const obj of loose.reverse()) m.FPDFPage_InsertObject(copy, obj);
  for (const obj of [...own, ...loose]) {
    if (!m.FPDFPageObj_GetBounds(obj, mem, mem + 4, mem + 8, mem + 12)) continue;
    const x = (f(0) + f(2)) / 2, y = (f(1) + f(3)) / 2, [X, Y] = place(x, y);
    const [[a, b], [c, e]] = [place(x + 1, y), place(x, y + 1)].map(([p, q]) => [p - X, q - Y]);
    m.FPDFPageObj_Transform(obj, a, b, c, e, X - a * x - c * y, Y - b * x - e * y);
  }
  heap.free(mem);
  return copy;
}

const handlers = {
  // If the password is missing or wrong, `locked` is the file, to try again with.
  open(m, { id, buffer, password }) {
    let d;
    try { d = openFile(m, buffer, password); } catch (e) {
      if (e.code !== NEEDS_PASSWORD) throw e;
      return { result: { locked: buffer }, transfer: [buffer] };
    }
    const { doc } = d, heap = m.pdfium.wasmExports;
    const count = m.FPDF_GetPageCount(doc);
    const sizes = new Float32Array(count * 2);
    const out = heap.malloc(8);
    for (let i = 0; i < count; i++) {
      const ok = m.FPDF_GetPageSizeByIndexF(doc, i, out);
      const w = ok ? m.pdfium.getValue(out, 'float') : 0;
      const h = ok ? m.pdfium.getValue(out + 4, 'float') : 0;
      sizes[i * 2] = w > 0 ? w : 612;
      sizes[i * 2 + 1] = h > 0 ? h : 792;
    }
    heap.free(out);
    docs.set(id, d);
    const isForm = d.form !== 0 && m.FPDF_GetFormType(doc) > 0;
    return { result: { count, sizes, title: readTitle(m, doc), isForm, ...rights(m, doc), hasPassword: d.password !== null }, transfer: [sizes.buffer] };
  },

  // Tries the author's password on an open file. Returns what may be done with it now, or
  // null if the password is wrong.
  unlock(m, { id, password }) {
    const d = docs.get(id);
    const works = d && findPassword(password, (p) => m.EPDF_UnlockOwnerPermissions(d.doc, p));
    if (!works) return { result: null };
    d.password = works; // opens the file as well as the one before did
    return { result: rights(m, d.doc) };
  },

  // `bare` leaves out what PDF View added, while the window shows that itself.
  async render(m, { id, index, width, height, bare = false }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const page = m.FPDF_LoadPage(d.doc, index);
    if (!page) throw new Error(`Page ${inWindow(d, index) + 1} is damaged and can't be shown.`);
    const bitmap = m.FPDFBitmap_CreateEx(width, height, FORMAT_BGRA, 0, 0);
    if (!bitmap) { m.FPDF_ClosePage(page); throw new Error('Not enough memory to show this page.'); }
    let image;
    const shown = [];
    const showAgain = () => {
      for (const [i, flags] of shown.splice(0)) {
        const annot = m.FPDFPage_GetAnnot(page, i);
        m.FPDFAnnot_SetFlags(annot, flags);
        m.FPDFPage_CloseAnnot(annot);
      }
    };
    try {
      m.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
      if (d.form) showForm(m, d, page);
      if (bare) {
        eachStamp(m, page, (annot, about, i) => {
          if (about.kind === 'picture' && !stampImage(m, d, page, annot)) return; // the window has no box for it
          shown.push([i, m.FPDFAnnot_GetFlags(annot)]);
          m.FPDFAnnot_SetFlags(annot, HIDDEN);
        });
      }
      m.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, RENDER_FLAGS);
      showAgain();
      if (d.form) m.FPDF_FFLDraw(d.form, bitmap, page, 0, 0, width, height, 0, RENDER_FLAGS);
      const start = m.FPDFBitmap_GetBuffer(bitmap) >>> 0;
      const pixels = m.pdfium.HEAPU8.slice(start, start + width * height * 4);
      image = new ImageData(new Uint8ClampedArray(pixels.buffer), width, height);
    } finally {
      showAgain(); // or they would be left out of the file as well
      if (d.form) m.FORM_OnBeforeClosePage(page, d.form);
      m.FPDFBitmap_Destroy(bitmap);
      m.FPDF_ClosePage(page);
    }
    const result = await createImageBitmap(image);
    return { result, transfer: [result] };
  },

  // Returns a copy whose pages are all the paper's size, with the original pages
  // centred on them, and without scripts. Returns null if nothing has to change. A file with a
  // password is always copied, or the browser would ask for it before printing.
  layout(m, { buffer, password, paper, mode }) {
    const heap = m.pdfium.wasmExports;
    const num = (ptr, i) => m.pdfium.getValue(ptr + i * 4, 'float');
    const put = (ptr, values) => values.forEach((v, i) => m.pdfium.setValue(ptr + i * 4, v, 'float'));
    let d = openFile(m, buffer, password);
    const { doc } = d, isForm = d.form && m.FPDF_GetFormType(doc) > 0;
    const matrix = heap.malloc(24), box = heap.malloc(16);
    try {
      let changed = d.password !== null;
      for (let i = 0, count = m.FPDF_GetPageCount(doc); i < count; i++) {
        if (isForm) drawForm(m, d, i);
        const page = m.FPDF_LoadPage(doc, i);
        if (!page) continue;
        // PDFium's rectangle order is left, top, right, bottom.
        if (m.FPDF_GetPageBoundingBox(page, box)) {
          const left = num(box, 0), bottom = num(box, 3);
          const w = num(box, 2) - left, h = num(box, 1) - bottom;
          const sideways = m.FPDFPage_GetRotation(page) % 2 === 1;
          const [short, long] = [Math.min(...paper), Math.max(...paper)];
          // Paper turns to match the page as seen; W and H are before the page's own rotation.
          const landscape = sideways ? h > w : w > h;
          const [W, H] = landscape !== sideways ? [long, short] : [short, long];
          if (mode === 'fit' || Math.abs(W - w) > 1 || Math.abs(H - h) > 1) {
            const scale = mode === 'fit' ? Math.min((W - 2 * PRINTER_MARGIN) / w, (H - 2 * PRINTER_MARGIN) / h) : 1;
            const x = (W - w * scale) / 2, y = (H - h * scale) / 2;
            const move = [scale, 0, 0, scale, x - left * scale, y - bottom * scale];
            // Make form values and comments part of the page, so they move with it.
            const flattened = m.FPDFPage_Flatten(page, 1);
            put(matrix, move);
            put(box, [x, y + h * scale, x + w * scale, y]);
            m.FPDFPage_TransFormWithClip(page, matrix, box);
            if (!flattened) m.FPDFPage_TransformAnnots(page, ...move);
            m.FPDFPage_SetMediaBox(page, 0, 0, W, H);
            m.FPDFPage_SetCropBox(page, 0, 0, W, H);
            changed = true;
          }
        }
        m.FPDF_ClosePage(page);
      }
      if (!changed) {
        // Drawing the form has changed it a little, so this starts again from the file.
        closeFile(m, d);
        d = null;
        let hasScripts;
        try {
          d = openFile(m, buffer, password);
          hasScripts = writeSilent(m, d.doc, () => {});
        } catch (e) {
          // Damaged or too large to write anew. It can go as it is if nothing in it looks like a
          // script, or is packed so that it can't be told.
          d = null; // closing it could fail too, and this engine is only for printing
          for (const word of ['/JavaScript', '/ObjStm']) {
            const look = lookFor(word);
            look(new Uint8Array(buffer));
            if (look.found) throw e;
          }
          return { result: null };
        }
        if (!hasScripts) return { result: null };
      }
      const chunks = [];
      writeSilent(m, d.doc, (c) => chunks.push(c));
      return { result: new Blob(chunks) };
    } finally {
      if (d) closeFile(m, d);
      heap.free(matrix);
      heap.free(box);
    }
  },

  // The open file with what was filled in, or as it was opened, and its password if it has
  // one. `breaks` tells that its signature is no longer valid.
  bytes(m, { id, original = false }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const { bytes, breaks } = d.edited && !original ? filledFile(m, d) : { bytes: m.pdfium.HEAPU8.slice(d.ptr, d.ptr + d.size), breaks: false };
    return { result: { buffer: bytes.buffer, password: d.password, breaks }, transfer: [bytes.buffer] };
  },

  // Which pages have form fields on them, and whether the file has been signed.
  form(m, { id }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const pages = [];
    for (let i = 0, count = countOf(m, d); i < count; i++) if (hasAnnot(m, d, inFile(d, i), ANNOT_WIDGET)) pages.push(i);
    return { result: { pages, signed: isSigned(m, d) } };
  },

  // Which object each page of the file is. In a few files, one is used for several pages.
  pageObjects(m, { id }) {
    const d = docs.get(id);
    return { result: d ? Array.from({ length: m.FPDF_GetPageCount(d.doc) }, (_, i) => m.EPDFDoc_GetPageObjectNumberByIndex(d.doc, i)) : null };
  },

  // Puts the pages in another order, turned or not. `order` is the place in the file of each
  // one that is kept. `turns` is how far each page in the file is turned from how it was
  // opened, in quarters.
  arrange(m, { id, order, turns }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    d.objects ??= handlers.pageObjects(m, { id }).result;
    d.turns ??= turns.map((_, i) => ({ from: m.EPDF_GetPageRotationByIndex(d.doc, i), by: 0 }));
    d.turns.forEach((t, i) => {
      if (t.by === (turns[i] ?? t.by)) return;
      t.by = turns[i];
      turnPage(m, d, i, (t.from + t.by) % 4);
    });
    d.order = order.length === m.FPDF_GetPageCount(d.doc) && order.every((v, i) => v === i) ? null : order;
    d.edited = true;
    return { result: null };
  },

  // Makes a straightened copy of a scanned page, which the window can put in its place. Returns
  // { place, size }: its place in the file, and its size in points while it isn't turned further
  // than it was opened. Or { why }, if it stays as it is: 'straight', or a reason it can't be done.
  async straighten(m, { id, index }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const page = m.FPDF_LoadPage(d.doc, index);
    if (!page) return { result: { why: 'damaged' } };
    // The window can turn it while the picture is made.
    const by = d.turns?.[index].by ?? 0;
    let drawn, place, hasText;
    try {
      const scan = readScan(m, page), objects = handlers.pageObjects(m, { id }).result;
      if (!scan) return { result: { why: 'digital' } };
      if (m.EPDFPage_GetAnnotCountRaw(d.doc, index) > 0) return { result: { why: 'added' } };
      const done = [...d.straight ?? []].find(([, old]) => old === index)?.[0];
      if (done !== undefined) return { result: { place: done, size: d.sizes.get(done) } };
      if (objects.filter((n) => n === objects[index]).length > 1) return { result: { why: 'shared' } };
      const w = m.FPDF_GetPageWidthF(page), h = m.FPDF_GetPageHeightF(page), small = LOOK_SIZE / Math.max(w, h);
      const lw = Math.round(w * small), lh = Math.round(h * small), found = Math.min(lw, lh) > 100 ? findWarp(drawGray(m, d, page, lw, lh), lw, lh) : null;
      if (!found || found.isStraight) return { result: { why: found ? 'straight' : 'unclear' } };
      ({ hasText } = scan);
      drawn = drawStraight(m, page, scan, found, lw, lh);
      place = straightPlacer(m, page, found, lw, lh, drawn.height);
    } finally { m.FPDF_ClosePage(page); }
    const { pixels, w, h, width, height } = drawn, canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').putImageData(new ImageData(pixels, w, h), 0, 0);
    const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: SCAN_QUALITY })).arrayBuffer());
    if (docs.get(id) !== d) return { result: null }; // closed meanwhile

    d.turns ??= Array.from({ length: m.FPDF_GetPageCount(d.doc) }, (_, i) => ({ from: m.EPDF_GetPageRotationByIndex(d.doc, i), by: 0 }));
    const picture = loadJpeg(m, d, jpeg), at = m.FPDF_GetPageCount(d.doc);
    const straight = (hasText && bringText(m, d, index, place)) || m.FPDFPage_New(d.doc, at, width, height);
    m.FPDFPage_SetRotation(straight, 0);
    m.FPDFPage_SetMediaBox(straight, 0, 0, width, height);
    m.FPDFPage_SetCropBox(straight, 0, 0, width, height);
    m.FPDFPageObj_Transform(picture, width, 0, 0, height, 0, 0);
    m.FPDFPage_InsertObject(straight, picture);
    const isMade = m.FPDFPage_GenerateContent(straight);
    m.FPDF_ClosePage(straight);
    // It was made the way up that the old page is now.
    const size = by % 2 ? [height, width] : [width, height];
    d.turns[at] = { from: (4 - by) % 4, by };
    d.objects = null;
    d.order ??= Array.from({ length: at }, (_, i) => i); // it isn't one of the pages yet
    if (!isMade) throw new Error('This page could not be straightened.');
    (d.straight ??= new Map()).set(at, index);
    (d.sizes ??= new Map()).set(at, size);
    (d.placers ??= new Map()).set(at, { place, height });
    return { result: { place: at, size } };
  },

  // The links on a page that lead to another page, as { boxes, page, y }, or to a website, as
  // { boxes, url }. Addresses in the text count too, unless they are already part of a link.
  // Each box is [x, y, width, height], as fractions of the page.
  links(m, { id, index }) {
    const d = docs.get(id), SCALE = 20000, heap = m.pdfium.wasmExports, mem = heap.malloc(32);
    const f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
    const result = d && withText(m, d, index, (page, text) => {
      const found = [];
      const box = (l, t, r, b) => {
        const [[x0, y0], [x1, y1]] = [[l, t], [r, b]].map(([x, y]) => {
          m.FPDF_PageToDevice(page, 0, 0, SCALE, SCALE, 0, x, y, mem, mem + 4);
          return [m.pdfium.getValue(mem, 'i32') / SCALE, m.pdfium.getValue(mem + 4, 'i32') / SCALE];
        });
        return [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)];
      };
      // A link that runs over several lines can have a box for each, if they are inside its own.
      const boxesOf = (annot, link) => {
        if (!m.FPDFAnnot_GetRect(annot, mem)) return [];
        const [l, t, r, b] = [f(0), f(1), f(2), f(3)], parts = [];
        for (let i = 0, n = m.FPDFLink_CountQuadPoints(link); i < n; i++) {
          if (!m.FPDFLink_GetQuadPoints(link, i, mem)) return [box(l, t, r, b)];
          const xs = [0, 2, 4, 6].map(f), ys = [1, 3, 5, 7].map(f), part = [Math.min(...xs), Math.max(...ys), Math.max(...xs), Math.min(...ys)];
          if (part[0] < l - 1 || part[1] > t + 1 || part[2] > r + 1 || part[3] < b - 1 || part[2] - part[0] < 1 || part[1] - part[3] < 1) return [box(l, t, r, b)];
          parts.push(part);
        }
        return parts.length ? parts.map((part) => box(...part)) : [box(l, t, r, b)];
      };
      for (let i = 0, n = m.FPDFPage_GetAnnotCount(page); i < n; i++) {
        const annot = m.FPDFPage_GetAnnot(page, i);
        if (!annot) continue;
        const link = m.FPDFAnnot_GetSubtype(annot) === ANNOT_LINK && !(m.FPDFAnnot_GetFlags(annot) & HIDDEN) ? m.FPDFAnnot_GetLink(annot) : 0;
        if (link) {
          // An action can also lead to another file, which has places too.
          const action = m.FPDFLink_GetAction(link), type = action ? m.FPDFAction_GetType(action) : 0;
          const dest = !action ? m.FPDFLink_GetDest(d.doc, link) : type === GO_TO ? m.FPDFAction_GetDest(d.doc, action) : 0;
          let url = '';
          if (type === WEB) {
            const size = m.FPDFAction_GetURIPath(d.doc, action, 0, 0), ptr = heap.malloc(size + 1);
            m.FPDFAction_GetURIPath(d.doc, action, ptr, size);
            url = size ? m.pdfium.UTF8ToString(ptr, size) : '';
            heap.free(ptr);
          }
          const place = dest ? m.FPDFDest_GetDestPageIndex(d.doc, dest) : -1, to = leadsTo(d, place);
          if (url) found.push({ boxes: boxesOf(annot, link), url });
          else if (to >= 0 && to < countOf(m, d)) found.push({ boxes: boxesOf(annot, link), page: to, y: placeOnPage(m, d.doc, place, dest, mem) });
          else found.push({ boxes: boxesOf(annot, link) }); // leads nowhere, or to something PDF View doesn't open
        }
        m.FPDFPage_CloseAnnot(annot);
      }
      const taken = found.flatMap(({ boxes }) => boxes), web = m.FPDFLink_LoadWebLinks(text);
      for (let i = 0, n = web ? m.FPDFLink_CountWebLinks(web) : 0; i < n; i++) {
        const boxes = [];
        for (let k = 0, count = m.FPDFLink_CountRects(web, i); k < count; k++) {
          if (m.FPDFLink_GetRect(web, i, k, mem, mem + 8, mem + 16, mem + 24)) boxes.push(box(...[0, 8, 16, 24].map((at) => m.pdfium.getValue(mem + at, 'double'))));
        }
        const isTaken = boxes.some(([x, y, w, h]) => taken.some(([X, Y, W, H]) => x + w / 2 > X && x + w / 2 < X + W && y + h / 2 > Y && y + h / 2 < Y + H));
        if (isTaken) continue;
        const size = m.FPDFLink_GetURL(web, i, 0, 0), ptr = heap.malloc(size * 2 + 2);
        m.FPDFLink_GetURL(web, i, ptr, size);
        found.push({ boxes, url: m.pdfium.UTF16ToString(ptr, size * 2) });
        heap.free(ptr);
      }
      if (web) m.FPDFLink_CloseWebLinks(web);
      return found.filter(({ url, page: to }) => url || to !== undefined);
    });
    heap.free(mem);
    return { result: result ?? null };
  },

  // The fields on a page that can be filled in. `at` is what setField needs. The box is
  // [x, y, width, height], as fractions of the page. `size` is in points, 0 if it depends on
  // the text. `works` tells that a script works out the value in other programs: these can
  // be filled in even if they're locked, or they would stay wrong.
  fields(m, { id, index }) {
    const d = docs.get(id), SCALE = 20000, heap = m.pdfium.wasmExports, mem = heap.malloc(16);
    const f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
    const result = d && withForm(m, d, index, (page) => {
      const seen = (x, y) => {
        m.FPDF_PageToDevice(page, 0, 0, SCALE, SCALE, 0, x, y, mem, mem + 4);
        return [m.pdfium.getValue(mem, 'i32') / SCALE, m.pdfium.getValue(mem + 4, 'i32') / SCALE];
      };
      const read = (annot, at) => {
        const { form } = d, type = m.FPDFAnnot_GetSubtype(annot) === ANNOT_WIDGET ? m.FPDFAnnot_GetFormFieldType(form, annot) : 0;
        if (type < TICK_BOX || type > TEXT_FIELD || m.FPDFAnnot_GetFlags(annot) & HIDDEN) return null;
        const flags = m.FPDFAnnot_GetFormFieldFlags(form, annot);
        const works = type === TEXT_FIELD && m.FPDFAnnot_GetFormAdditionalActionJavaScript(form, annot, ON_CALCULATE, 0, 0) > 2;
        if ((flags & READ_ONLY && !works) || !m.FPDFAnnot_GetRect(annot, mem)) return null;
        const [l, t, r, b] = [f(0), f(1), f(2), f(3)], [x0, y0] = seen(l, t), [x1, y1] = seen(r, b);
        const get = (name, ...which) => readText(m, (ptr, size) => m[name](form, annot, ...which, ptr, size));
        return {
          at, type, flags, works,
          box: [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)],
          group: m.EPDFAnnot_GetFormFieldObjectNumber(form, annot),
          label: get('FPDFAnnot_GetFormFieldAlternateName') || get('FPDFAnnot_GetFormFieldName'),
          value: type === TEXT_FIELD || type === COMBO ? fieldText(m, d, annot) : '',
          checked: type <= RADIO && m.FPDFAnnot_IsChecked(form, annot),
          options: type === COMBO || type === LIST ? choicesOf(m, d, annot).map((i) => ({
            label: get('FPDFAnnot_GetOptionLabel', i), selected: m.FPDFAnnot_IsOptionSelected(form, annot, i),
          })) : [],
          size: m.FPDFAnnot_GetFontSize(form, annot, mem) ? f(0) : 0,
          max: m.FPDFAnnot_GetNumberValue(annot, 'MaxLen', mem) ? f(0) : 0,
          align: m.EPDFAnnot_GetTextAlignment(annot),
        };
      };
      const items = [];
      for (let i = 0, n = m.FPDFPage_GetAnnotCount(page); i < n; i++) {
        const annot = m.FPDFPage_GetAnnot(page, i);
        if (!annot) continue;
        const item = read(annot, i);
        if (item) items.push(item);
        m.FPDFPage_CloseAnnot(annot);
      }
      return items;
    });
    heap.free(mem);
    return { result: result ?? null };
  },

  // Fills in a field: value is text, or whether it's ticked, or a list of the options picked.
  // Text can't have characters beyond U+FFFF, which PDFium turns into others.
  // Returns the text it holds now, whether some of what it holds is `cut` off, and whether fields
  // `elsewhere`, on any page, may have changed with it.
  setField(m, { id, index, at, value }) {
    const d = docs.get(id), heap = m.pdfium.wasmExports;
    const fill = (page, others) => {
      const { form } = d, annot = m.FPDFPage_GetAnnot(page, at), type = m.FPDFAnnot_GetFormFieldType(form, annot);
      const labelOf = (i) => readText(m, (ptr, size) => m.FPDFAnnot_GetOptionLabel(form, annot, i, ptr, size));
      // What is typed in a list with suggestions can be one of those.
      const known = type === COMBO && typeof value === 'string' && value ? choicesOf(m, d, annot).find((i) => labelOf(i) === value) : undefined;
      if (known !== undefined) value = [known];
      const clear = type === COMBO && !value.length;
      let isHidden = false;
      try {
        if (type === LIST && value.length) isHidden = scrollList(m, d, annot, value, choicesOf(m, d, annot).length);
        if (clear) clearChoice(m, d, annot, m.EPDFAnnot_GetFormFieldObjectNumber(form, annot), [page, ...others]);
        else if (!m.FORM_SetFocusedAnnot(form, annot)) throw new Error('This field could not be filled in.');
        if (clear) { /* done */ } else if (typeof value === 'boolean') {
          if (m.FPDFAnnot_IsChecked(form, annot) !== value) m.FORM_OnChar(form, page, SPACE, 0);
        } else if (typeof value === 'string') {
          if (type === COMBO) m.FORM_OnChar(form, page, SPACE, 0); // or it keeps the option that was picked
          const size = value.length * 2 + 2, ptr = heap.malloc(size);
          m.pdfium.stringToUTF16(value, ptr, size);
          m.FORM_SelectAllText(form, page);
          m.FORM_ReplaceSelection(form, page, ptr);
          heap.free(ptr);
        } else {
          for (const i of choicesOf(m, d, annot)) {
            const wanted = value.includes(i);
            if (m.FPDFAnnot_IsOptionSelected(form, annot, i) !== wanted && (wanted || type === LIST)) m.FORM_SetIndexSelected(form, page, i, wanted);
          }
        }
        m.FORM_ForceToKillFocus(form); // this stores it
        d.edited = true;
        const isText = type === TEXT_FIELD || type === COMBO;
        return {
          value: isText ? fieldText(m, d, annot) : '',
          cut: isHidden || isText && isCut(m, annot, (m.FPDFAnnot_GetFormFieldFlags(form, annot) & MULTILINE) !== 0),
          elsewhere: m.FPDFAnnot_GetFormControlCount(form, annot) > 1,
        };
      } finally { m.FPDFPage_CloseAnnot(annot); }
    };
    if (!d) return { result: null };
    // Looking for the other pages loads them all, so it can't be done while this one is.
    const field = withForm(m, d, index, (page) => {
      const annot = m.FPDFPage_GetAnnot(page, at), isShared = m.FPDFAnnot_GetFormControlCount(d.form, annot) > 1;
      const n = m.EPDFAnnot_GetFormFieldObjectNumber(d.form, annot);
      m.FPDFPage_CloseAnnot(annot);
      return isShared ? n : 0;
    });
    const others = field ? placesOf(m, d, field).filter((i) => i !== index) : [];
    const result = withForm(m, d, index, (page) => withForms(m, d, others.slice(0, LOADED_AT_ONCE), (pages) => fill(page, pages)));
    if (!result) throw new Error('This page could not be loaded.');
    for (const i of others.slice(LOADED_AT_ONCE)) withForm(m, d, i, (page) => redrawField(m, d, page, field));
    return { result };
  },

  // What PDF View added to a page, from bottom to top.
  stamps(m, { id, index }) {
    const d = docs.get(id), page = d && m.FPDF_LoadPage(d.doc, index);
    if (!page) return { result: null };
    const FINE = 20, found = [], names = new Set(), heap = m.pdfium.wasmExports, mem = heap.malloc(16);
    const W = Math.round(m.FPDF_GetPageWidthF(page) * FINE), H = Math.round(m.FPDF_GetPageHeightF(page) * FINE), f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
    const seen = (x, y) => {
      m.FPDF_PageToDevice(page, 0, 0, W, H, 0, x, y, mem, mem + 4);
      return [m.pdfium.getValue(mem, 'i32') / FINE, m.pdfium.getValue(mem + 4, 'i32') / FINE];
    };
    eachStamp(m, page, (annot, about, i) => {
      if (!m.FPDFAnnot_GetRect(annot, mem)) return;
      const [l, t, r, b] = [f(0), f(1), f(2), f(3)], [x1, y1] = seen(l, t), [x2, y2] = seen(r, b);
      const stamp = { ...about, name: nameOf(m, annot), x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
      if (about.kind === 'text') stamp.size *= stamp.h / about.h; // another program may have resized it
      if (about.kind === 'shape') {
        const larger = Math.sqrt((stamp.w * stamp.h) / (about.w * about.h));
        if (Math.abs(larger - 1) > 0.02) stamp.pen *= larger;
      }
      if (about.kind === 'picture' && !(stamp.image = stampImage(m, d, page, annot))) return;
      if (!stamp.name || names.has(stamp.name)) { // copied by another program, perhaps
        stamp.name = `pdf-view-${crypto.randomUUID()}`;
        withUtf16(m, stamp.name, (ptr) => m.FPDFAnnot_SetStringValue(annot, 'NM', ptr));
      }
      names.add(stamp.name);
      found.unshift(stamp);
    });
    heap.free(mem);
    m.FPDF_ClosePage(page);
    return { result: found };
  },

  // Adds something to a page, in place of what has the same name. Without `stamp`, it only
  // takes that away. Returns { alsoOn, isMoved }: the other pages that changed because they
  // share one list of what's on them with this one, and whether it kept its place among the
  // others. If not, it now lies on top.
  setStamp(m, { id, index, name, stamp }) {
    const d = docs.get(id);
    if (!d) return { result: {} };
    const page = m.FPDF_LoadPage(d.doc, index);
    if (!page) throw new Error('This page could not be loaded.');
    d.sharing ??= new Map();
    let isMoved;
    try {
      const older = [];
      isMoved = false;
      eachStamp(m, page, (annot, about, i) => {
        if (nameOf(m, annot) !== name) return;
        if (stamp && !isMoved && d.sharing.has(index) && moveStamp(m, page, annot, about, stamp)) isMoved = true; else older.push(i);
      });
      const count = m.FPDFPage_GetAnnotCount(page), isNew = !d.sharing.has(index);
      const counts = () => Array.from({ length: m.FPDF_GetPageCount(d.doc) }, (_, i) => m.EPDFPage_GetAnnotCountRaw(d.doc, i));
      const before = isNew && counts();
      try {
        if (stamp && !isMoved) addStamp(m, d, page, stamp); // at the end, so the others keep their places
        if (!stamp) for (const i of older.splice(0)) { m.FPDFPage_RemoveAnnot(page, i); d.leftovers = true; }
        if (isNew) d.sharing.set(index, counts().flatMap((n, i) => (n !== before[i] && i !== index ? [i] : [])));
      } catch (e) {
        if (m.FPDFPage_GetAnnotCount(page) > count) m.FPDFPage_RemoveAnnot(page, count);
        throw e;
      }
      for (const i of older) m.FPDFPage_RemoveAnnot(page, i);
      d.edited = true;
      if (older.length) d.leftovers = true;
    } finally { m.FPDF_ClosePage(page); }
    return { result: { alsoOn: d.sharing.get(index).map((i) => inWindow(d, i)).filter((i) => i >= 0), isMoved } };
  },

  // Making a new PDF happens in a worker of its own: `append` once for each file, then
  // `finish`. pages are counted from 0, in the order wanted, or missing for the whole file.
  append(m, { buffer, password, name, pages }) {
    built ??= { doc: m.FPDF_CreateNewDocument(), repair: [] };
    const out = built.doc, at = m.FPDF_GetPageCount(out);
    let d = openFile(m, buffer, password);
    const list = pages ?? Array.from({ length: m.FPDF_GetPageCount(d.doc) }, (_, i) => i);
    const isForm = d.form !== 0 && m.FPDF_GetFormType(d.doc) > 0;
    const repair = [...new Set(list)].some((i) => hasAnnot(m, d, i, ANNOT_POPUP));
    let prepared;
    try { prepared = prepare(m, d, new Uint8Array(buffer), list, isForm); } catch (e) { throw new Error(`${name}: ${e.message}`); }
    if (prepared) { closeFile(m, d); d = openFile(m, prepared); }
    let copied;
    if (isForm) {
      // Fields don't work outside their form, so the ones on show become part of the page.
      // This is done in a document in between, so that nothing of the form itself, such as
      // what hidden fields hold, ends up in the new file.
      const between = m.FPDF_CreateNewDocument();
      copied = copyPages(m, between, d.doc, list);
      for (let i = 0; copied && i < list.length; i++) {
        const page = m.FPDF_LoadPage(between, i);
        if (!page) continue;
        if (hasFields(m, page)) m.FPDFPage_Flatten(page, 0);
        m.FPDF_ClosePage(page);
      }
      copied &&= copyPages(m, out, between, list.map((_, i) => i));
      m.FPDF_CloseDocument(between);
    } else copied = copyPages(m, out, d.doc, list);
    closeFile(m, d);
    if (!copied) throw new Error(`the pages of ${name} could not be copied.`);
    if (prepared || repair) for (let i = at; i < at + list.length; i++) built.repair.push(m.EPDFDoc_GetPageObjectNumberByIndex(out, i));
    return { result: null };
  },

  finish(m) {
    const chunks = [];
    writeFile(m, built.doc, (c) => chunks.push(c.slice()));
    if (built.repair.length) {
      const all = join(chunks);
      const added = restore(all, built.repair);
      chunks.splice(0, chunks.length, all, ...(added ? [added] : []));
    }
    return { result: new Blob(chunks, { type: 'application/pdf' }) };
  },

  // The file's own bookmarks, as [{ title, level, page, y }]. page is null for ones that
  // don't lead to a page.
  bookmarks(m, { id }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const { doc } = d, mem = m.pdfium.wasmExports.malloc(32), count = countOf(m, d);
    const items = [], seen = new Set();
    const visit = (parent, level) => {
      for (let mark = m.FPDFBookmark_GetFirstChild(doc, parent); mark; mark = m.FPDFBookmark_GetNextSibling(doc, mark)) {
        if (seen.has(mark) || items.length >= MOST_BOOKMARKS) return;
        seen.add(mark);
        // An action can also lead to another file.
        const action = m.FPDFBookmark_GetAction(mark);
        const dest = !action ? m.FPDFBookmark_GetDest(doc, mark) : m.FPDFAction_GetType(action) === GO_TO ? m.FPDFAction_GetDest(doc, action) : 0;
        const place = dest ? m.FPDFDest_GetDestPageIndex(doc, dest) : -1, page = leadsTo(d, place), leads = page >= 0 && page < count;
        items.push({
          title: readText(m, (ptr, size) => m.FPDFBookmark_GetTitle(mark, ptr, size)) || (leads ? `Page ${page + 1}` : '(No name)'),
          level, page: leads ? page : null, y: leads ? placeOnPage(m, doc, place, dest, mem) : 0,
        });
        if (level < DEEPEST) visit(mark, level + 1);
      }
    };
    visit(0, 0);
    m.pdfium.wasmExports.free(mem);
    return { result: items };
  },

  // Looks for headings in the pages from `from` on, but stops after a moment, like search;
  // the caller continues at `next`. After the last page, `items` is what bookmarks gives,
  // `guessed` tells whether they were worked out, and `chars` is 0 if there is no text.
  headings(m, { id, from }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    if (from === 0) d.found = { tagged: [], tagTime: 0, lines: [], usage: new Map(), chars: 0 };
    const count = countOf(m, d), { found } = d;
    let next = from;
    for (const stop = performance.now() + 30; next < count && performance.now() < stop; next++) {
      withText(m, d, inFile(d, next), (page, text) => readLines(m, page, text, next, found));
    }
    if (next < count) return { result: { next } };
    d.found = null;
    const tagged = tidyLevels((found.tagged ?? []).filter((t) => /[\p{L}\p{N}]/u.test(t.title)));
    const guessed = findHeadings(found.lines, found.usage, count);
    // Some files only tag a few of their headings.
    const useTags = tagged.length > 0 && (!guessed.length || (tagged.length > 1 && tagged.length * 5 >= guessed.length));
    return { result: { next, items: useTags ? tagged : guessed, guessed: !useTags, chars: found.chars } };
  },

  // Searches pages from `from` up to `to`, but stops after a moment so pages can be
  // drawn in between. The caller continues at `next`.
  search(m, { id, query, from, to }) {
    const d = docs.get(id), pattern = makePattern(query);
    const found = [];
    let chars = 0, next = from;
    if (!d || !pattern) return { result: { found, chars, next: to } };
    for (const stop = performance.now() + 30; next < to && performance.now() < stop; next++) {
      const place = inFile(d, next);
      d.text[place] ??= withText(m, d, place, (page, text) => indexText(readCodes(m, text))) ?? indexText([]);
      chars += d.text[place].from.length;
      const spans = findSpans(d.text[place], pattern);
      if (spans.length) found.push([next, spans]);
    }
    return { result: { found, chars, next } };
  },

  // Where matches are on the page. For each one, a list of [x, y, width, height]
  // as fractions of the page size: more than one if it runs over a line break.
  locate(m, { id, index, spans }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const SCALE = 20000, heap = m.pdfium.wasmExports, mem = heap.malloc(32);
    const at = (page, x, y) => {
      m.FPDF_PageToDevice(page, 0, 0, SCALE, SCALE, 0, x, y, mem, mem + 4);
      return [m.pdfium.getValue(mem, 'i32') / SCALE, m.pdfium.getValue(mem + 4, 'i32') / SCALE];
    };
    const result = withText(m, d, index, (page, text) => {
      const all = [];
      for (let s = 0; s < spans.length; s += 2) {
        const rects = [];
        for (let i = 0, n = m.FPDFText_CountRects(text, spans[s], spans[s + 1]); i < n; i++) {
          if (!m.FPDFText_GetRect(text, i, mem, mem + 8, mem + 16, mem + 24)) continue;
          const [left, top, right, bottom] = [0, 8, 16, 24].map((o) => m.pdfium.getValue(mem + o, 'double'));
          const [x0, y0] = at(page, left, top), [x1, y1] = at(page, right, bottom);
          rects.push([Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)]);
        }
        all.push(rects);
      }
      return all;
    });
    heap.free(mem);
    return { result };
  },

  // Every character on a page and where it is, in the form select-text.js uses.
  characters(m, { id, index, width, height }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const heap = m.pdfium.wasmExports, mem = heap.malloc(32);
    const f = (i) => m.pdfium.getValue(mem + i * 4, 'float');
    const result = withText(m, d, index, (page, text) => {
      // Page units to points as seen, worked out from three corners.
      const corner = (x, y) => {
        m.FPDF_PageToDevice(page, 0, 0, Math.round(width * 100), Math.round(height * 100), 0, x, y, mem, mem + 4);
        return [m.pdfium.getValue(mem, 'i32') / 100, m.pdfium.getValue(mem + 4, 'i32') / 100];
      };
      const [ox, oy] = corner(0, 0), [ax, ay] = corner(1000, 0), [bx, by] = corner(0, 1000);
      const [A, B, C, D] = [(ax - ox) / 1000, (ay - oy) / 1000, (bx - ox) / 1000, (by - oy) / 1000];
      const codes = readCodes(m, text), boxes = new Float32Array(codes.length * 4), dirs = new Uint8Array(codes.length);
      for (let i = 0; i < codes.length; i++) {
        const o = i * 4;
        const [a, b] = m.FPDFText_GetMatrix(text, i, mem) ? [f(0), f(1)] : [1, 0];
        const dx = A * a + C * b, dy = B * a + D * b;
        dirs[i] = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 2 : 0) : (dy < 0 ? 3 : 1);
        if (Math.min(Math.abs(dx), Math.abs(dy)) > 0.05 * Math.max(Math.abs(dx), Math.abs(dy))) dirs[i] += 4; // over 3 degrees
        // The loose box is as tall as the font, but only right for text that isn't turned.
        // Rectangle order is left, top, right, bottom.
        let box = null;
        if (a > 0 && Math.abs(b) < a * 0.01 && m.FPDFText_GetLooseCharBox(text, i, mem)) box = [f(0), f(1), f(2), f(3)];
        if (!(box && box[2] > box[0] && box[1] > box[3])) {
          m.FPDFText_GetCharBox(text, i, mem, mem + 8, mem + 16, mem + 24);
          const [left, right, bottom, top] = [0, 8, 16, 24].map((at) => m.pdfium.getValue(mem + at, 'double'));
          box = right > left && top > bottom ? [left, top, right, bottom] : null;
        }
        if (!box) { boxes[o + 2] = -1; continue; }
        const x0 = ox + A * box[0] + C * box[1], y0 = oy + B * box[0] + D * box[1];
        const x1 = ox + A * box[2] + C * box[3], y1 = oy + B * box[2] + D * box[3];
        boxes[o] = Math.min(x0, x1); boxes[o + 1] = Math.min(y0, y1);
        boxes[o + 2] = Math.max(x0, x1); boxes[o + 3] = Math.max(y0, y1);
      }
      return { codes, boxes, dirs };
    });
    heap.free(mem);
    return { result, transfer: result ? [result.codes.buffer, result.boxes.buffer, result.dirs.buffer] : [] };
  },

  // Text from one caret to another, as { page, i }. Stops after a moment, like search;
  // the caller continues at `next`. Returns null if the file was closed.
  copyText(m, { id, from, to, next }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const texts = [];
    for (const stop = performance.now() + 30; next <= to.page && performance.now() < stop; next++) {
      texts.push(withText(m, d, inFile(d, next), (page, text) => {
        const codes = readCodes(m, text);
        return toText(codes, next === from.page ? from.i : 0, next === to.page ? Math.min(to.i, codes.length) : codes.length);
      }) ?? '');
    }
    return { result: { texts, next } };
  },

  // The cleaned page as it will look, for the screen. dpi is the screen image's resolution.
  async cleanPreview(m, { id, index, width, height, dpi, options }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const k = dpi >= 300 ? 1 : Math.min(4, Math.max(2, Math.ceil(250 / dpi)));
    const W = width * k, H = height * k;
    const { gray, ink, photos } = cleanPage(m, d, index, W, H, dpi * k, options);
    const look = ink.map((v) => (v ? 0 : 255));
    for (const r of photos) for (let y = r.y0; y < r.y1; y++) look.set(gray.subarray(y * W + r.x0, y * W + r.x1), y * W + r.x0);
    const result = await createImageBitmap(shrink(k, width, height, (x, y) => look[y * W + x]));
    return { result, transfer: [result] };
  },

  // The cleaned page at print resolution, ready for pdf-writer.js. Sizes are in points.
  async cleanForPrint(m, { id, index, width, height, options }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const dpi = Math.min(PRINT_DPI, Math.sqrt(MAX_CLEAN_PIXELS / ((width / 72) * (height / 72))));
    const px = dpi / 72, W = Math.max(1, Math.round(width * px)), H = Math.max(1, Math.round(height * px));
    const { gray, ink, photos } = cleanPage(m, d, index, W, H, dpi, options);

    // One bit per pixel, 0 = black. Each row is stored as its difference from the
    // one above (PNG "Up"), which compresses much better.
    const stride = Math.ceil(W / 8), packed = new Uint8Array((stride + 1) * H);
    let above = new Uint8Array(stride), row = new Uint8Array(stride);
    for (let y = 0; y < H; y++) {
      row.fill(255);
      for (let x = 0, p = y * W; x < W; x++, p++) if (ink[p]) row[x >> 3] &= ~(128 >> (x & 7));
      const at = y * (stride + 1);
      packed[at] = 2;
      for (let i = 0; i < stride; i++) packed[at + 1 + i] = row[i] - above[i];
      [above, row] = [row, above];
    }
    const zipped = new Response(new Blob([packed]).stream().pipeThrough(new CompressionStream('deflate')));
    const mask = { data: new Uint8Array(await zipped.arrayBuffer()), w: W, h: H };

    const k = Math.max(1, Math.round(dpi / PHOTO_DPI));
    const pictures = [];
    for (const r of photos) {
      const w = Math.floor((r.x1 - r.x0) / k), h = Math.floor((r.y1 - r.y0) / k);
      if (!w || !h) continue;
      const canvas = new OffscreenCanvas(w, h);
      canvas.getContext('2d').putImageData(shrink(k, w, h, (x, y) => gray[(r.y0 + y) * W + r.x0 + x]), 0, 0);
      const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
      pictures.push({ x: r.x0 / px, y: r.y0 / px, width: (w * k) / px, height: (h * k) / px, w, h, data: new Uint8Array(await jpeg.arrayBuffer()) });
    }
    return { result: { width, height, mask, photos: pictures }, transfer: [mask.data.buffer, ...pictures.map((p) => p.data.buffer)] };
  },

  close(m, { id }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    docs.delete(id);
    closeFile(m, d);
    return { result: null };
  },
};

self.onmessage = async ({ data: { call, type, args = {} } }) => {
  try {
    const m = await ready, d = docs.get(args.id);
    // `index` is the page in the window, and `place` the same page in the file.
    if (d && args.index !== undefined) args.index = inFile(d, args.index);
    if (args.place !== undefined) args.index = args.place;
    const { result, transfer = [] } = await handlers[type](m, args);
    self.postMessage({ call, result }, transfer);
  } catch (e) {
    self.postMessage({ call, error: e?.message || String(e) });
  }
};
