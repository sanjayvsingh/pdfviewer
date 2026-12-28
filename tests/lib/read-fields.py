import sys,json,fitz
from pypdf import PdfReader
f,pw=sys.argv[1:3];r=PdfReader(f);enc=r.is_encrypted
if enc:r.decrypt(pw)
o={}
for k,v in r.get_fields().items():
    x=v.get('/V');o[k]=[str(i) for i in x] if isinstance(x,list) else None if x is None else str(x)
c=r.trailer['/Root'];o['xfa']='/XFA' in c['/AcroForm'];o['perms']='/Perms' in c;o['encrypted']=enc
o['on']=sum(1 for p in r.pages for a in p.get('/Annots',[]) if str(a.get_object().get('/AS','/Off'))!='/Off')
try:
    d=fitz.open(f);d.needs_pass and d.authenticate(pw)
    for p in d:
        list(p.widgets());p.get_pixmap(dpi=40)
    o['mupdf']='repaired' if d.is_repaired else 'ok'
except Exception as e:o['mupdf']=repr(e)
print(json.dumps(o))
