// Writes a PDF whose pages are black-and-white images with optional gray photos.
// Page: { width, height, mask: { data, w, h }, photos: [{ x, y, width, height, data, w, h }] }
// Positions are in points from the top left.
export function writePdf(pages) {
  const parts = [], offsets = [];
  let length = 0;
  const put = (part) => { parts.push(part); length += part.length; };
  const text = new TextEncoder();
  const write = (s) => put(text.encode(s));
  const object = (dict, stream) => {
    offsets.push(length);
    write(`${offsets.length} 0 obj\n`);
    if (stream) {
      write(`<<${dict}/Length ${stream.length}>>\nstream\n`);
      put(stream);
      write('\nendstream\nendobj\n');
    } else write(`<<${dict}>>\nendobj\n`);
    return offsets.length;
  };
  const n = (v) => +v.toFixed(3);

  write('%PDF-1.5\n%\u00e2\u00e3\u00cf\u00d3\n');
  object('/Type/Catalog/Pages 2 0 R');
  const treeAt = offsets.push(0) - 1; // object 2, written last
  const kids = [];
  for (const { width, height, mask, photos } of pages) {
    const names = [];
    let draw = '';
    for (const p of photos) {
      const id = object(`/Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, p.data);
      names.push(`/I${id} ${id} 0 R`);
      draw += `q ${n(p.width)} 0 0 ${n(p.height)} ${n(p.x)} ${n(height - p.y - p.height)} cm /I${id} Do Q\n`;
    }
    const id = object(`/Type/XObject/Subtype/Image/Width ${mask.w}/Height ${mask.h}/ImageMask true/BitsPerComponent 1/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 1/BitsPerComponent 1/Columns ${mask.w}>>`, mask.data);
    names.push(`/I${id} ${id} 0 R`);
    draw += `q 0 g ${n(width)} 0 0 ${n(height)} 0 0 cm /I${id} Do Q`;
    const content = object('', text.encode(draw));
    kids.push(object(`/Type/Page/Parent 2 0 R/MediaBox[0 0 ${n(width)} ${n(height)}]/Resources<</XObject<<${names.join('')}>>>>/Contents ${content} 0 R`));
  }
  offsets[treeAt] = length;
  write(`2 0 obj\n<</Type/Pages/Count ${kids.length}/Kids[${kids.map((k) => `${k} 0 R`).join(' ')}]>>\nendobj\n`);
  const start = length;
  write(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  write(offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join(''));
  write(`trailer\n<</Size ${offsets.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
