import sys,pypdf
from pypdf.generic import NameObject as N,DictionaryObject as D,StreamObject,ArrayObject as A,FloatObject as F
w=pypdf.PdfWriter(clone_from=sys.argv[1]);n=0
for a in w.pages[0]['/Annots']:
    a=a.get_object()
    if a.get('/Subtype')!='/Stamp':continue
    old=a['/AP'].raw_get('/N');o=old.get_object();new=StreamObject();new._data=b'q /Inner Do Q'
    new.update({N('/Type'):N('/XObject'),N('/Subtype'):N('/Form'),N('/BBox'):o['/BBox'],N('/Resources'):D({N('/XObject'):D({N('/Inner'):old})})})
    if '/Matrix' in o:
        new[N('/Matrix')]=o['/Matrix'];o[N('/Matrix')]=A([F(v) for v in (1,0,0,1,0,0)])
    a['/AP'][N('/N')]=w._add_object(new);n+=1
w.write(sys.argv[2]);print(n)
