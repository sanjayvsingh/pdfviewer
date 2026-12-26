// Runs PDFium in a background thread so the window never freezes.
import { init } from './vendor/pdfium/index.browser.js';
import { clean } from './clean.js';
import { indexText, makePattern, findSpans } from './find-text.js';
import { toText } from './select-text.js';

const FORMAT_GRAY = 1, FORMAT_BGRA = 4;
const GRAY_FLAGS = 0x01 | 0x08; // annotations | grayscale
const ANNOT_WIDGET = 20;
const OBJ_TEXT = 1, OBJ_IMAGE = 3, OBJ_FORM = 5, TEXT_INVISIBLE = 3, TEXT_CLIP = 7;
const PRINT_DPI = 600, PHOTO_DPI = 200;
const MAX_CLEAN_PIXELS = 60e6; // posters are cleaned at a lower resolution
const PRINTER_MARGIN = 12.25; // points (4.3 mm): most lasers can't print closer to the edge than this
const RENDER_FLAGS = 0x01 | 0x10; // annotations | RGBA byte order
const ERRORS = {
  2: 'This file could not be read.',
  3: 'This file is damaged or is not a PDF.',
  4: 'This file is password-protected, which PDF View does not support yet.',
  5: 'This file uses a type of security PDF View does not support.',
};

const docs = new Map();
const ready = init({
  locateFile: () => new URL('./vendor/pdfium/pdfium.wasm', import.meta.url).href,
}).then((m) => { m.PDFiumExt_Init(); return m; });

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

// The document as the bytes of a new PDF file.
function saveCopy(m, doc) {
  const heap = m.pdfium.wasmExports, writer = m.PDFiumExt_OpenFileWriter();
  try {
    if (!m.PDFiumExt_SaveAsCopy(doc, writer)) throw new Error('the new file could not be made.');
    const size = m.PDFiumExt_GetFileWriterSize(writer), out = heap.malloc(size) >>> 0;
    if (!out) throw new Error('there is not enough memory to make the new file.');
    m.PDFiumExt_GetFileWriterData(writer, out, size);
    const bytes = m.pdfium.HEAPU8.slice(out, out + size);
    heap.free(out);
    return bytes;
  } finally { m.PDFiumExt_CloseFileWriter(writer); }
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
    m.FORM_OnAfterLoadPage(page, d.form);
    m.FPDF_FFLDraw(d.form, bitmap, page, 0, 0, 8, 8, 0, RENDER_FLAGS);
    m.FORM_OnBeforeClosePage(page, d.form);
    m.FPDFBitmap_Destroy(bitmap);
  }
  m.FPDF_ClosePage(page);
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
  if (!page) throw new Error(`Page ${index + 1} is damaged and can't be cleaned.`);
  try {
    if (d.form) m.FORM_OnAfterLoadPage(page, d.form);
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

const handlers = {
  open(m, { id, buffer }) {
    const heap = m.pdfium.wasmExports;
    const ptr = heap.malloc(buffer.byteLength) >>> 0;
    if (!ptr) throw new Error('This file is too large to open.');
    m.pdfium.HEAPU8.set(new Uint8Array(buffer), ptr);
    const doc = m.FPDF_LoadMemDocument(ptr, buffer.byteLength, null);
    if (!doc) {
      const code = m.FPDF_GetLastError();
      heap.free(ptr);
      throw new Error(ERRORS[code] ?? 'This file could not be opened.');
    }
    const formInfo = m.PDFiumExt_OpenFormFillInfo();
    const form = m.PDFiumExt_InitFormFillEnvironment(doc, formInfo);
    if (form) m.FPDF_SetFormFieldHighlightAlpha(form, 0);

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
    docs.set(id, { ptr, doc, form, formInfo, text: [] });
    return { result: { count, sizes }, transfer: [sizes.buffer] };
  },

  async render(m, { id, index, width, height }) {
    const d = docs.get(id);
    if (!d) return { result: null };
    const page = m.FPDF_LoadPage(d.doc, index);
    if (!page) throw new Error(`Page ${index + 1} is damaged and can't be shown.`);
    const bitmap = m.FPDFBitmap_CreateEx(width, height, FORMAT_BGRA, 0, 0);
    if (!bitmap) { m.FPDF_ClosePage(page); throw new Error('Not enough memory to show this page.'); }
    let image;
    try {
      m.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
      if (d.form) m.FORM_OnAfterLoadPage(page, d.form);
      m.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, RENDER_FLAGS);
      if (d.form) m.FPDF_FFLDraw(d.form, bitmap, page, 0, 0, width, height, 0, RENDER_FLAGS);
      const start = m.FPDFBitmap_GetBuffer(bitmap) >>> 0;
      const pixels = m.pdfium.HEAPU8.slice(start, start + width * height * 4);
      image = new ImageData(new Uint8ClampedArray(pixels.buffer), width, height);
    } finally {
      if (d.form) m.FORM_OnBeforeClosePage(page, d.form);
      m.FPDFBitmap_Destroy(bitmap);
      m.FPDF_ClosePage(page);
    }
    const result = await createImageBitmap(image);
    return { result, transfer: [result] };
  },

  // Returns a copy whose pages are all the paper's size, with the original pages
  // centred on them. Returns null if every page already fits exactly.
  layout(m, { buffer, paper, mode }) {
    const heap = m.pdfium.wasmExports;
    const num = (ptr, i) => m.pdfium.getValue(ptr + i * 4, 'float');
    const put = (ptr, values) => values.forEach((v, i) => m.pdfium.setValue(ptr + i * 4, v, 'float'));
    const ptr = heap.malloc(buffer.byteLength) >>> 0;
    if (!ptr) throw new Error('this file is too large to rearrange for printing.');
    m.pdfium.HEAPU8.set(new Uint8Array(buffer), ptr);
    const doc = m.FPDF_LoadMemDocument(ptr, buffer.byteLength, null);
    const matrix = heap.malloc(24), box = heap.malloc(16);
    try {
      if (!doc) throw new Error(ERRORS[m.FPDF_GetLastError()] ?? 'the file could not be read.');
      let changed = false;
      for (let i = 0, count = m.FPDF_GetPageCount(doc); i < count; i++) {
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
      if (!changed) return { result: null };
      const bytes = saveCopy(m, doc);
      return { result: bytes, transfer: [bytes.buffer] };
    } finally {
      if (doc) m.FPDF_CloseDocument(doc);
      heap.free(matrix);
      heap.free(box);
      heap.free(ptr);
    }
  },

  // Makes a new PDF from pages of open files, in the order given. Each part is
  // { id, name, pages }, with pages counted from 0, or missing for the whole file.
  assemble(m, { parts }) {
    const heap = m.pdfium.wasmExports, out = m.FPDF_CreateNewDocument();
    try {
      for (const { id, name, pages } of parts) {
        const d = docs.get(id);
        if (!d) throw new Error(`${name} was closed.`);
        const list = pages ?? Array.from({ length: m.FPDF_GetPageCount(d.doc) }, (_, i) => i);
        const isForm = d.form && m.FPDF_GetFormType(d.doc) > 0;
        if (isForm) for (const index of new Set(list)) drawForm(m, d, index);
        const at = m.FPDF_GetPageCount(out), indexes = heap.malloc(list.length * 4);
        list.forEach((v, i) => m.pdfium.setValue(indexes + i * 4, v, 'i32'));
        const copied = m.FPDF_ImportPagesByIndex(out, d.doc, indexes, list.length, at);
        heap.free(indexes);
        if (!copied || m.FPDF_GetPageCount(out) !== at + list.length) throw new Error(`the pages of ${name} could not be copied.`);
        if (!isForm) continue;
        // Fields don't work outside their form, so what they show becomes part of the page.
        for (let i = at; i < at + list.length; i++) {
          const page = m.FPDF_LoadPage(out, i);
          if (!page) continue;
          if (hasFields(m, page)) m.FPDFPage_Flatten(page, 0);
          m.FPDF_ClosePage(page);
        }
      }
      const bytes = saveCopy(m, out);
      return { result: bytes, transfer: [bytes.buffer] };
    } finally { m.FPDF_CloseDocument(out); }
  },

  // Searches pages from `from` up to `to`, but stops after a moment so pages can be
  // drawn in between. The caller continues at `next`.
  search(m, { id, query, from, to }) {
    const d = docs.get(id), pattern = makePattern(query);
    const found = [];
    let chars = 0, next = from;
    if (!d || !pattern) return { result: { found, chars, next: to } };
    for (const stop = performance.now() + 30; next < to && performance.now() < stop; next++) {
      d.text[next] ??= withText(m, d, next, (page, text) => indexText(readCodes(m, text))) ?? indexText([]);
      chars += d.text[next].from.length;
      const spans = findSpans(d.text[next], pattern);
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
      texts.push(withText(m, d, next, (page, text) => {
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
    if (d.form) m.PDFiumExt_ExitFormFillEnvironment(d.form);
    m.PDFiumExt_CloseFormFillInfo(d.formInfo);
    m.FPDF_CloseDocument(d.doc);
    m.pdfium.wasmExports.free(d.ptr);
    return { result: null };
  },
};

self.onmessage = async ({ data: { call, type, args } }) => {
  try {
    const m = await ready;
    const { result, transfer = [] } = await handlers[type](m, args);
    self.postMessage({ call, result }, transfer);
  } catch (e) {
    self.postMessage({ call, error: e?.message || String(e) });
  }
};
