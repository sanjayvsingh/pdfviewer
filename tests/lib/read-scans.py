# How straight the ruled lines of each page are, and what else has to survive straightening.
# `off` is how much higher or lower lines are on the right than on the left, at most, in points.
import sys, json, fitz
from PIL import Image
d = fitz.open(sys.argv[1]); locked = bool(d.needs_pass)
if locked: d.authenticate(sys.argv[2])
def look(p):
    x = p.get_pixmap(dpi=144, colorspace=fitz.csGRAY); im = Image.frombytes('L', (x.width, x.height), x.samples); g = im.load()
    def lines(at): # heights of thin lines in one column
        found, y = [], 4
        while y < x.height - 4:
            if g[at, y] < 225 and g[at, y - 4] > 235 and g[at, y + 4] > 235: found.append(y); y += 8
            y += 1
        return found
    a, b = lines(int(x.width * .5)), lines(int(x.width * .85))
    near = [min((v - w for w in b), key=abs, default=99) for v in a]
    dark = [im.crop(box).resize((1, 1), Image.BOX).getpixel((0, 0)) < 130 for box in ((0, 0, x.width, 6), (0, 0, 6, x.height), (x.width - 6, 0, x.width, x.height), (0, x.height - 6, x.width, x.height))]
    return dict(size=[round(p.rect.width), round(p.rect.height)], rot=p.rotation, lines=len(a), off=max(map(abs, near), default=0) / 2, table=any(dark),
        words=[[w[4], *(round(v) for v in w[:4])] for w in p.get_text('words')], links=[l.get('page') for l in p.get_links()], label=p.get_label(),
        notes=[[a.type[1], a.info['content'], *(round(v) for v in a.rect), d.xref_get_key(a.xref, 'P')[1] == f'{p.xref} 0 R'] for a in p.annots()])
def is_image(i):
    try: return d.xref_get_key(i, 'Subtype')[1] == '/Image'
    except Exception: return False # a number that isn't used
print(json.dumps(dict(pages=[look(p) for p in d], toc=[t[1:3] for t in d.get_toc()], spots=[[t[3]['to'].x, t[3]['to'].y] for t in d.get_toc(False) if 'to' in t[3]], locked=locked, repaired=d.is_repaired,
    images=sum(map(is_image, range(1, d.xref_length()))), bytes=len(open(sys.argv[1], 'rb').read()))))
