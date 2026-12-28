import sys,fitz,re
d=fitz.open(sys.argv[1]);k=float(sys.argv[3]);n=0
for a in list(d[0].annots()):
    v=[float(x) for x in re.findall(r'[-\d.]+',d.xref_get_key(a.xref,'Rect')[1])];x=min(v[0],v[2]);y=min(v[1],v[3]);w=abs(v[2]-v[0])*k;h=abs(v[3]-v[1])*k
    d.xref_set_key(a.xref,'Rect',f'[{x} {y} {x+w} {y+h}]');n+=1
d.save(sys.argv[2]);print(n)
