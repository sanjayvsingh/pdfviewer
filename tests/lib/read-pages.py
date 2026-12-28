# what MuPDF makes of a file, and which secrets are anywhere in it, unpacked
import sys,json,fitz,re,zlib
fitz.TOOLS.mupdf_display_errors(False)
d=fitz.open(sys.argv[1]);enc=bool(d.needs_pass)
if enc: d.authenticate(sys.argv[2])
raw=open(sys.argv[1],'rb').read();allb=raw
for x in range(1,d.xref_length()):
    try:
        allb+=d.xref_object(x).encode('utf8','ignore')
        if d.xref_is_stream(x): allb+=d.xref_stream(x)
    except Exception: pass
for mm in re.finditer(rb'stream\r?\n',raw):
    try: allb+=zlib.decompressobj().decompress(raw[mm.end():])
    except Exception: pass
o=[dict(t=p.get_text().strip()[:7],rot=p.rotation,r=[round(p.rect.width),round(p.rect.height)],f=sorted({f[3] for f in p.get_fonts()}),l=[(l['kind'],l.get('page',l.get('uri'))) for l in p.get_links()],w=[(w.field_name,w.field_value) for w in p.widgets()]) for p in d]
print(json.dumps(dict(pages=o,toc=[t[1:] for t in d.get_toc()],repaired=d.is_repaired,enc=enc,secrets=[s for s in ['SECRET%d'%i for i in range(1,8)]+['VALUE3','VALUE5','VALUE6','VALUEBOTH'] if s.encode() in allb],size=len(raw))))
