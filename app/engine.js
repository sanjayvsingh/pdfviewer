// Runs PDFium in a background thread so the window never freezes.
import { init } from './vendor/pdfium/index.browser.js';

const FORMAT_BGRA = 4;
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
    docs.set(id, { ptr, doc, form, formInfo });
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
    let writer = 0;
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
      writer = m.PDFiumExt_OpenFileWriter();
      if (!m.PDFiumExt_SaveAsCopy(doc, writer)) throw new Error('the print copy could not be made.');
      const size = m.PDFiumExt_GetFileWriterSize(writer);
      const out = heap.malloc(size) >>> 0;
      if (!out) throw new Error('not enough memory to make the print copy.');
      m.PDFiumExt_GetFileWriterData(writer, out, size);
      const bytes = m.pdfium.HEAPU8.slice(out, out + size);
      heap.free(out);
      return { result: bytes, transfer: [bytes.buffer] };
    } finally {
      if (writer) m.PDFiumExt_CloseFileWriter(writer);
      if (doc) m.FPDF_CloseDocument(doc);
      heap.free(matrix);
      heap.free(box);
      heap.free(ptr);
    }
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
