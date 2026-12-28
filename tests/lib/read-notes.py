# ink of each stamp's box per page as MuPDF draws it, and what the annots say. py ims.py file pw
import sys,json,fitz
d=fitz.open(sys.argv[1]);d.needs_pass and d.authenticate(sys.argv[2]);o=[]
for p in d:
    dl=[]
    for a in p.annots() or []:
        r=(a.rect*p.rotation_matrix).normalize();pm=p.get_pixmap(clip=r,dpi=72);n=pm.n;s=pm.samples;dl.append([a.type[1],a.info.get('content',''),[round(v) for v in r],sum(1 for i in range(0,len(s),n) if s[i]+s[i+1]+s[i+2]<500)])
    pm=p.get_pixmap(dpi=72);s=pm.samples;n=pm.n;o.append(dict(annots=dl,ink=sum(1 for i in range(0,len(s),n) if s[i]+s[i+1]+s[i+2]<500),text=p.get_text().strip()))
print(json.dumps(dict(pages=o,repaired=d.is_repaired)))
