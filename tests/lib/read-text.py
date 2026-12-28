import sys,json,os
from pypdf import PdfReader
r=PdfReader(sys.argv[1]); blob=b''
for g in r.xref.values():
    for i in g:
        try:
            o=r.get_object(i)
            if hasattr(o,'get_data') and o.get('/Subtype')!='/Image' and len(r.pages)<50: blob+=o.get_data()
        except Exception: pass
oc=r.trailer['/Root'].get('/OCProperties');G=lambda l:[o.get_object()['/Name'] for o in l]
lay={'all':G(oc['/OCGs']),'off':G(oc['/D'].get('/OFF',[])),'labels':[str(x) for x in oc['/D'].get('/Order',[]) if isinstance(x,str)],'order':len(oc['/D'].get('/Order',[]))} if oc else None
note=any('/PdfViewLayers' in p or '/PdfViewAnnots' in p for p in r.pages)
P=r.pages if len(r.pages)<50 else r.pages
sys.stdout.reconfigure(encoding='utf8')
def pop(p):
    A=[a for a in (p.get('/Annots') or [])]; P=[a for a in A if a.get_object()['/Subtype']=='/Popup']
    return all(a.get_object().raw_get('/Parent').idnum in [x.idnum for x in A if x.get_object().get('/Popup') and x.get_object().raw_get('/Popup').idnum==a.idnum] for a in P) if P else None
print(json.dumps({'layers':lay,'note':note,'blob':blob.decode('latin1') if len(blob)<20000 else '','size':os.path.getsize(sys.argv[1]),'secrets':[k for k in(1,2,3,4) if b'SECRET%d'%k in blob],'pages':[{'popups':pop(p),'text':p.extract_text() if len(r.pages)<50 else '','kinds':[a.get_object()['/Subtype'] for a in (p.get('/Annots') or [])],'rotate':p.rotation,'crop':[float(v) for v in p.cropbox],'links':[a.get_object()['/A']['/URI'] for a in (p.get('/Annots') or []) if '/A' in a.get_object()]} for p in P]}))
