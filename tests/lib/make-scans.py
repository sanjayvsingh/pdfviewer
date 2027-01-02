# Makes samples/scans.pdf, scans odd.pdf, scans locked.pdf and scans signed.pdf: pages as a phone's scanner leaves them.
# py make-scans.py samples
import io, random, sys
import fitz
from PIL import Image, ImageDraw, ImageFilter, ImageFont
W, H = 900, 1400
random.seed(5)
font = lambda size: ImageFont.truetype('C:/Windows/Fonts/arial.ttf', size)
def ruled():
    im = Image.new('RGB', (W, H), (252, 251, 247)); d = ImageDraw.Draw(im)
    d.text((110, 60), 'Plain notebook', font=font(44), fill=(20, 90, 80))
    d.rectangle((100, 180, 840, 190), fill=(20, 90, 80))
    for y in range(230, 1330, 40): d.line((100, y, 840, y), fill=(150, 175, 170), width=2)
    d.line((100, 180, 100, 1310), fill=(60, 110, 100), width=3); d.line((180, 180, 180, 1310), fill=(60, 110, 100), width=2)
    for i, y in enumerate((222, 342, 462)): d.text((200, y - 30), ['first words', 'second words', 'third words'][i], font=font(30), fill=(15, 15, 20))
    return im
def typed():
    im = Image.new('RGB', (W, H), (250, 250, 250)); d = ImageDraw.Draw(im)
    for y in range(120, 1280, 34): d.text((90, y), ' '.join(random.choice(['paper', 'letter', 'about', 'the', 'matter', 'sent', 'on', 'Monday']) for _ in range(9))[:52], font=font(24), fill=(20, 20, 20))
    return im
def solve(a, b):
    n = len(b); m = [r[:] + [v] for r, v in zip(a, b)]
    for i in range(n):
        p = max(range(i, n), key=lambda r: abs(m[r][i])); m[i], m[p] = m[p], m[i]
        for r in range(n):
            if r != i: k = m[r][i] / m[i][i]; m[r] = [x - k * y for x, y in zip(m[r], m[i])]
    return [m[i][n] / m[i][i] for i in range(n)]
def skew(im, corners, size=(W, H), back=(252, 251, 247)): # where the page's corners end up
    a, b = [], []
    for (x, y), (u, v) in zip(corners, ((0, 0), (W, 0), (W, H), (0, H))):
        a += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]; b += [u, v]
    return im.transform(size, Image.PERSPECTIVE, solve(a, b), Image.BICUBIC, fillcolor=back)
def blank():
    im = Image.new('RGB', (W, H), (250, 250, 250)); d = ImageDraw.Draw(im)
    for _ in range(60): x, y = random.randrange(W), random.randrange(H); d.ellipse((x, y, x + 3, y + 3), fill=(200, 200, 200))
    return im
def spot(corners, x, y): # where a place on the page ends up, in points
    a, b = [], []
    for (u, v), (X, Y) in zip(((0, 0), (W, 0), (W, H), (0, H)), corners):
        a += [[u, v, 1, 0, 0, 0, -X * u, -X * v], [0, 0, 0, u, v, 1, -Y * u, -Y * v]]; b += [X, Y]
    c = solve(a, b); w = c[6] * x + c[7] * y + 1
    return (c[0] * x + c[1] * y + c[2]) / w / 2, (c[3] * x + c[4] * y + c[5]) / w / 2
FAN = ((40, 10), (880, 0), (860, 1290), (-60, 1420))
doc = fitz.open()
def add(im, turn=0):
    if turn: im = im.rotate(turn, expand=True)
    b = io.BytesIO(); im.save(b, 'JPEG', quality=60)
    p = doc.new_page(width=im.width / 2, height=im.height / 2); p.insert_image(p.rect, stream=b.getvalue()); return p
p = add(skew(ruled(), FAN))
# As a program that reads scans adds it, over what it says in the picture.
p.insert_text(spot(FAN, 200, 339), 'second words', fontsize=15, render_mode=3)
add(ruled())
table = Image.new('RGB', (1200, 1700), (70, 48, 38))
paper = skew(ruled(), ((180, 150), (1060, 190), (1030, 1560), (140, 1530)), (1200, 1700), (70, 48, 38))
add(paper)
doc.new_page(width=450, height=700).insert_text((60, 100), 'digital page')
add(blank())
add(typed().rotate(3, resample=Image.BICUBIC, fillcolor=(250, 250, 250)))
add(skew(ruled(), FAN), 90).set_rotation(90)
add(skew(ruled(), FAN)).insert_link({'kind': fitz.LINK_GOTO, 'from': fitz.Rect(50, 80, 150, 110), 'page': 0, 'to': fitz.Point(0, 0)})
doc.set_toc([[1, 'Fanned', 1], [1, 'Table', 3], [1, 'Typed', 6]])
doc[3].insert_link({'kind': fitz.LINK_GOTO, 'from': fitz.Rect(50, 80, 150, 110), 'page': 0, 'to': fitz.Point(0, 0)})
doc.save(f'{sys.argv[1]}/scans.pdf', garbage=4, deflate=True)
# Pages that are easy to get wrong
plain, doc = doc, fitz.open()
add(skew(ruled(), FAN), 90).set_rotation(90) # a bookmark leads to its third words
text = fitz.open(); text.new_page(width=450, height=700).insert_text(spot(FAN, 200, 339), 'second words', fontsize=15, render_mode=3)
add(skew(ruled(), FAN)).show_pdf_page(fitz.Rect(0, 0, 450, 700), text, 0) # its text is in a group
band = ruled(); d = ImageDraw.Draw(band); d.rectangle((0, 0, W, 110), fill=(20, 60, 50)); d.text((110, 30), 'Title', font=font(50), fill=(250, 250, 250))
add(band); add(skew(band, ((0, -30), (W, 0), (W, H), (0, H + 30))))
figure = typed(); d = ImageDraw.Draw(figure); d.rectangle((80, 500, 820, 800), fill=(250, 250, 250))
for i in range(5): d.line((100, 560 + i * 45, 800, 490 + i * 45), fill=(40, 40, 40), width=3)
add(figure)
p = add(skew(ruled(), FAN).resize((225, 350)).resize((450, 700))) # a slide: shapes on a blurry picture
for i in range(40): p.draw_line((60 + i * 8, 400), (64 + i * 8, 420))
x, y = spot(FAN, 200, 462)
doc.set_toc([[1, 'Third words', 1, {'kind': fitz.LINK_GOTO, 'page': 0, 'to': fitz.Point(x, y), 'zoom': 0}]])
doc.set_page_labels([{'startpage': 0, 'style': 'r', 'firstpagenum': 1}, {'startpage': 2, 'style': 'D', 'firstpagenum': 1}])
doc.save(f'{sys.argv[1]}/scans odd.pdf', garbage=4, deflate=True)
doc = plain
one = lambda d: d.insert_pdf(doc, from_page=0, to_page=0)
locked = fitz.open(); one(locked)
locked.save(f'{sys.argv[1]}/scans locked.pdf', garbage=4, deflate=True, encryption=fitz.PDF_ENCRYPT_AES_256, user_pw='u', owner_pw='o')
signed = fitz.open(f'{sys.argv[1]}/signed form.pdf'); one(signed)
signed.save(f'{sys.argv[1]}/scans signed.pdf', deflate=True)
