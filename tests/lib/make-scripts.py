# Makes samples/script open.pdf, script hidden.pdf, script link.pdf, pattern gone.pdf and small.pdf:
# py -I tests/lib/make-scripts.py tests/samples
import sys, zlib

LINK = '/Annots[<</Type/Annot/Subtype/Link/Rect[20 90 200 130]/Border[0 0 0]/A<</S/URI/URI(https://example.com/Web/JavaScript)>>>>]'

def make(name, catalog, resources='', size='612 792', packed='', page=LINK):
    objs = [f'<</Type/Catalog/Pages 2 0 R {catalog}>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
            f'<</Type/Page/Parent 2 0 R/MediaBox[0 0 {size}]/Contents 4 0 R/Resources<</Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>{resources}>>{page}>>']
    text = b'BT /F 24 Tf 20 100 Td (Words on the page) Tj ET'
    objs = [o.encode() for o in objs] + [b'<</Length %d>>stream\n' % len(text) + text + b'\nendstream']
    if packed: # an object in a compressed stream
        data = zlib.compress(b'6 0 ' + packed.encode())
        objs.append(b'<</Type/ObjStm/N 1/First 4/Filter/FlateDecode/Length %d>>stream\n' % len(data) + data + b'\nendstream')
    out, at = b'%PDF-1.7\n', []
    for i, o in enumerate(objs): at.append(len(out)); out += b'%d 0 obj\n' % (i + 1) + o + b'\nendobj\n'
    end = len(out)
    if packed:
        rows = b'\0\0\0\0\0' + b''.join(b'\1' + a.to_bytes(3, 'big') + b'\0' for a in at) + b'\2\0\0\5\0' + b'\1' + end.to_bytes(3, 'big') + b'\0'
        out += b'7 0 obj\n<</Type/XRef/Size 8/W[1 3 1]/Root 1 0 R/Length %d>>stream\n' % len(rows) + rows + b'\nendstream\nendobj\n'
    else:
        out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % a for a in at) + b'trailer<</Size %d/Root 1 0 R>>\n' % (len(objs) + 1)
    open(f'{sys.argv[1]}/{name}.pdf', 'wb').write(out + b'startxref\n%d\n%%%%EOF\n' % end)

SCRIPT = '/JS(app.alert\\("from the file"\\);)'
make('script open', f'/OpenAction<</S/JavaScript{SCRIPT}>>')
make('script hidden', '/Open#41ction 6 0 R', packed=f'<</S/Java#53cript{SCRIPT}>>') # packed, and written in another way
make('script link', '') # not a script
make('pattern gone', '', '/Pattern<</P 99 0 R>>', size='300 300') # PDFium crashes when it has to move this
make('small', '', size='300 300')
