import sys,pypdf
from pypdf.generic import NameObject as N,DictionaryObject as D,ArrayObject as A,FloatObject as F
w=pypdf.PdfWriter(clone_from=sys.argv[1]);an=w.pages[0]['/Annots'];o=an[0].get_object();c=D(o);c[N('/Rect')]=A([F(float(v)+(80 if i%2==0 else 0)) for i,v in enumerate(o['/Rect'])]);an.append(w._add_object(c));w.write(sys.argv[2])
