// Engine: arranging pages of unusual files. `full` for when memory is.
const LIB=import.meta.dirname+'/lib/';
import {readFileSync,writeFileSync,cpSync} from 'node:fs';import {execFileSync} from 'node:child_process';
const isFull=process.argv[2]==='full';if(isFull){cpSync(import.meta.dirname+'/../app','engine-full',{recursive:true});const s=readFileSync('engine-full/engine.js','utf8'),a='again = openFile(';if(!s.includes(a))throw new Error('engine.js has changed');const w='hasScripts = writeSilent(';if(!s.includes(w))throw new Error('engine.js has changed');writeFileSync('engine-full/engine.js',s.replace(a,"again = (() => { throw new Error('no room') })() ?? openFile(").replace(w,"hasScripts = (() => { throw new Error('no room') })() ?? writeSilent("));process.env.ENGINE=process.cwd()+'/engine-full/engine.js'}
const {call}=await import('./lib/engine.mjs');let bad=0,id=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log('RV',v?'PASS':'FAIL',n,v?'':JSON.stringify(x)?.slice(0,900))};
const open=async(f,password)=>{const b=typeof f==='string'?readFileSync(`pdfs/${f}.pdf`):Buffer.from(f),me=++id;const o=await call('open',{id:me,password,buffer:b.buffer.slice(b.byteOffset,b.byteOffset+b.length)});return{id:me,...o}};
const arrange=(d,order,turns=Array(d.count).fill(0))=>call('arrange',{id:d.id,order,turns}),bytes=async d=>(await call('bytes',{id:d.id})).buffer;
const read=(buf,out)=>{writeFileSync(`forms/${out}.pdf`,Buffer.from(buf));return JSON.parse(execFileSync('py',['-I',LIB+'read-pages.py',`forms/${out}.pdf`,''],{encoding:'utf8'}))},T=r=>r.pages.map(p=>+p.t.slice(6)).join('');
// every string in a file, unpacked
const has=(out,words)=>execFileSync('py',['-I','-c',`
import sys,fitz
d=fitz.open(sys.argv[1]);b=open(sys.argv[1],'rb').read()
for x in range(1,d.xref_length()):
    try:
        b+=d.xref_object(x).encode('utf8','ignore')
        if d.xref_is_stream(x): b+=d.xref_stream(x)
    except Exception: pass
print(' '.join(w for w in sys.argv[2:] if w.encode() in b))`,`forms/${out}.pdf`,...words],{encoding:'utf8'}).trim();
let d,r,l,s;
if(isFull){
 d=await open('org plain');await arrange(d,[6,5,4,3,2,1,0]);r=read(await bytes(d),'rvn');ok('no room for two: reordering still saves',T(r)==='7654321'&&!r.repaired,r);
 await arrange(d,[6,5,4]);let e='';try{await bytes(d)}catch(x){e=x.message}ok('but not when pages were deleted',/room/.test(e),e);
 const lay=f=>{const b=readFileSync(`pdfs/${f}.pdf`);return call('layout',{buffer:b.buffer.slice(b.byteOffset,b.byteOffset+b.length),password:null,paper:[612,792],mode:'centre'}).catch(x=>x.message)};
 ok('printing a file without scripts that can\'t be written',await lay('text 3 pages')===null);ok('but not with scripts, or if it can\'t be told',/room/.test(await lay('script open'))&&/room/.test(await lay('script hidden')));
}else{
 const flat=b=>b.flatMap(x=>[x.page,...flat(x.items??x.children??[])]);
 for(const [order,want] of [[[0,2,3],1],[[3,2,1,0],1],[[0,1,3],undefined]]){d=await open('rv numbers');await arrange(d,order);const e=await open(await bytes(d));l=(await call('links',{id:e.id,index:order.indexOf(0)})).map(x=>x.page);const m=await call('bookmarks',{id:e.id}),raw=execFileSync('py',['-I','-c',`import sys,pypdf
R=pypdf.PdfReader(sys.argv[1]);r=R.trailer['/Root'];a=r['/OpenAction'];a=a if isinstance(a,list) else a['/D'];x=a.raw_get(0) if hasattr(a,'raw_get') else list.__getitem__(a,0);print(next((i for i,p in enumerate(R.pages) if hasattr(x,'idnum') and p.indirect_reference.idnum==x.idnum),'none'))`,(writeFileSync('forms/rvo.pdf',Buffer.from(await bytes(d))),'forms/rvo.pdf')],{encoding:'utf8'}).trim();
  const p2=order.indexOf(1),wantL=(want===undefined?[]:[want,want,want,want]).concat(p2<0?[]:[p2],want===undefined?[]:[want]);
  ok(`places by number, order ${order}: links`,l.join()===wantL.join(),[l,wantL]);ok('bookmarks',JSON.stringify(m).match(/"page":(\d+|null)/g)?.join()===(want===undefined?undefined:`"page":${want},"page":${want}`)||want===undefined&&!/"page":\d/.test(JSON.stringify(m)),m);ok('opening place',raw===(want===undefined?'none':String(want)),raw)}
 d=await open('rv other files');l=await call('links',{id:d.id,index:0});ok('links to other files do nothing',l.length===1&&l[0].page===2,l);
 d=await open('rv missing');ok('opens with a missing page',d.count===3,d.count);await arrange(d,[2,1,0]);try{r=await open(await bytes(d));ok('missing page: reordered',r.count===3,r.count);await arrange(d,[2,0]);r=read(await bytes(d),'rvm');ok('and deleted',T(r)==='31',r)}catch(x){ok('missing page saves',false,x.message)}
 const words=['KEEPONE','KEEPSECT','GONEALT','GONETITLE','GONEINHERIT','GONEINLINE','GONEEMPTY','SECRET2'];
 d=await open('rv tags');await arrange(d,[2,0]);r=read(await bytes(d),'rvt');ok('tags of deleted pages are gone',has('rvt',words)==='KEEPONE KEEPSECT'&&T(r)==='31',has('rvt',words));
 await arrange(d,[2,1,0]);read(await bytes(d),'rvt2');ok('all tags stay when only moved',has('rvt2',words).split(' ').length===8,has('rvt2',words));
 d=await open('rv order');const find=async()=>(await call('search',{id:d.id,query:'gamma',from:0,to:1})).found[0].slice(1);const text=async()=>(await call('text',{id:d.id,index:0}).catch(()=>null));const a=await find();await arrange(d,[0,1],[1,0]);const b=await find();ok('text is read again after turning',a.join()!==b.join(),[a,b]);await arrange(d,[0,1]);ok('and after turning back',(await find()).join()===a.join());
 for(const [f,want] of [['rv rev2',false],['rv rev3',false]]){d=await open(f);ok(`${f}: arranging is off`,d.mayArrange===want,d);d=await open(f,'boss');ok('and on for its author',d.mayArrange===true,d)}
}
console.log(bad?'BAD':'ALL');process.exit(bad?1:0);
