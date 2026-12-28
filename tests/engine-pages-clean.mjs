// Engine: nothing of deleted pages stays, and nothing else goes.
import {call} from './lib/engine.mjs';import {readFileSync,writeFileSync,readdirSync} from 'node:fs';import {execFileSync} from 'node:child_process';import zlib from 'node:zlib';import {inflate} from '../app/inflate.js';
let bad=0,id=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log('RW',v?'PASS':'FAIL',n,v?'':JSON.stringify(x)?.slice(0,900))};
globalThis.createImageBitmap??=async x=>x;globalThis.ImageData??=class{constructor(data,width,height){Object.assign(this,{data,width,height})}};
const open=async(f,password)=>{const b=typeof f==='string'?readFileSync(`pdfs/${f}.pdf`):Buffer.from(f),me=++id;const o=await call('open',{id:me,password,buffer:b.buffer.slice(b.byteOffset,b.byteOffset+b.length)});return{id:me,...o}};
const arrange=(d,order,turns=Array(d.count).fill(0))=>call('arrange',{id:d.id,order,turns}),bytes=async d=>(await call('bytes',{id:d.id})).buffer;
const has=(buf,words,pw='')=>{writeFileSync('forms/rw.pdf',Buffer.from(buf));return execFileSync('py',['-I','-c',`
import sys,fitz
d=fitz.open(sys.argv[1]);d.needs_pass and d.authenticate(sys.argv[2]);b=open(sys.argv[1],'rb').read()
for x in range(1,d.xref_length()):
    try:
        b+=d.xref_object(x).encode('utf8','ignore')
        if d.xref_is_stream(x): b+=d.xref_stream(x)
    except Exception: pass
print(' '.join(w for w in sys.argv[3:] if w.encode() in b),end='')`,'forms/rw.pdf',pw,...words],{encoding:'utf8'})};
const draw=async(d,index)=>{const x=await call('render',{id:d.id,index,width:200,height:300});return Buffer.from(x.data)};
let d,e,b;
// unpacking
let n=0,wrong=0;for(const f of readdirSync('pdfs').filter(f=>f.endsWith('.pdf')).slice(0,150)){const q=readFileSync('pdfs/'+f);if(q.length>4e6)continue;for(let at=q.indexOf('stream');at>=0&&n<1500;at=q.indexOf('stream',at+6)){const s=q.subarray(at+6+(q[at+6]===13?2:1),at+400000);let r;try{r=zlib.inflateSync(s,{finishFlush:zlib.constants.Z_SYNC_FLUSH,maxOutputLength:2e6})}catch{continue}if(!r.length)continue;n++;let m;try{m=inflate(s)}catch(x){m=Buffer.from(x.message)}if(Buffer.compare(r,Buffer.from(m)))wrong++}}
ok(`unpacks like zlib (${n} parts of files)`,n>200&&!wrong,[n,wrong]);
let bads=0;for(let i=0;i<300;i++){const len=Math.floor(Math.random()*70000),src=Buffer.alloc(len);for(let k=0;k<len;k++)src[k]=i%3===0?Math.random()*256:i%3===1?65+Math.random()*4:k%97;const z=zlib.deflateSync(src,{level:i%10,strategy:i%5});if(Buffer.compare(src,Buffer.from(inflate(z))))bads++}ok('and any other data',!bads,bads);
let quiet=0;const z=zlib.deflateSync(Buffer.from('some text '.repeat(500)));for(let i=0;i<z.length-5;i++){try{inflate(z.subarray(0,i));quiet++}catch{}}ok('cut short is noticed',!quiet,quiet);
const big=zlib.deflateSync(Buffer.from('1 0 0 1 23.4 56.7 cm /Im12 Do Q\n'.repeat(400000)));const t=performance.now();inflate(big);const ms=Math.round(performance.now()-t);ok(`13 MB in ${ms} ms`,ms<3000);
// shared pictures
const W=['KEPA','KEPE','KEPT','LOSB','LOSU','LOST','LOSG','/GB','/GA'];
for(const [f,pw] of [['rv pics'],['rv pics names'],['rv pics gradient'],['rv pics top'],['rv pics RC4-128','u'],['rv pics AES-128','u'],['rv pics AES-256','u']]){d=await open(f,pw);const p1=await draw(d,0),p3=await draw(d,2);await arrange(d,[2,0]);b=await bytes(d);ok(`${f}: pictures of deleted pages are gone`,has(b,W,pw)==='KEPA KEPE KEPT /GA',has(b,W,pw));e=await open(b,pw);ok('the rest looks the same',!Buffer.compare(p1,await draw(e,1))&&!Buffer.compare(p3,await draw(e,0)));
 await arrange(d,[2,1,0]);ok('nothing goes when only moved',has(await bytes(d),W,pw).split(' ').length===9)}
d=await open('rv pics odd');await arrange(d,[0]);b=await bytes(d);ok('unusual packing: nothing is taken out',has(b,['KEPA','KEPE','LOSB'])==='KEPA KEPE LOSB',has(b,['KEPA','KEPE','LOSB']));
for(const a of ['','RC4-128','AES-128']){d=await open('rv palette'+(a&&' '+a),a?'u':undefined);const p=await draw(d,0);await arrange(d,[2,1,0]);e=await open(await bytes(d),a?'u':undefined);ok(`colors with ${a||'no password'}`,!Buffer.compare(p,await draw(e,2)));await arrange(d,[1]);e=await open(await bytes(d),a?'u':undefined);ok('and after deleting',e.count===1)}
d=await open('rv radio');const p3=await draw(d,2);await arrange(d,[1,2]);b=await bytes(d);ok('XFA goes with deleted pages',has(b,['XFASECRET','BOX1','BOX2','BOX3'])==='BOX2 BOX3',has(b,['XFASECRET','BOX1','BOX2','BOX3']));
const states=execFileSync('py',['-I','-c',`import pypdf
R=pypdf.PdfReader('forms/rw.pdf');f=R.trailer['/Root']['/AcroForm']['/Fields'][0].get_object()
print(f['/V'],len(f['/Kids']),len(f['/Opt']),[ (k.get_object()['/AS'],sorted(k.get_object().get('/AP',{}).get('/N',{}))) for k in f['/Kids']],end='')`],{encoding:'utf8'});ok('radio buttons keep their places',states==="/2 3 3 [('/Off', []), ('/Off', ['/1', '/Off']), ('/2', ['/2', '/Off'])]",states);
e=await open(b);ok('and look as they were',!Buffer.compare(p3,await draw(e,1)));const f=await call('fields',{id:e.id,index:1}).catch(x=>x.message);ok('and tick',f?.[0]?.checked===true,f);await call('setField',{id:e.id,index:0,at:0,value:true});const g=await call('fields',{id:e.id,index:0}),h=await call('fields',{id:e.id,index:1});ok('and can be changed',g[0].checked&&!h[0].checked,[g,h]);
d=await open('rv tagged link');await arrange(d,[0]);b=await bytes(d).catch(x=>x.message);ok('tags of links go; an action that leads to itself is no trouble',typeof b!=='string'&&has(b,['KEEPLINK','GONELINK'])==='KEEPLINK',typeof b==='string'?b:has(b,['KEEPLINK','GONELINK']));
d=await open('rv twins');await arrange(d,[0,2,3]);ok('links to the copy that is left',(await call('links',{id:d.id,index:0}))[0]?.page===2,await call('links',{id:d.id,index:0}));ok('and bookmarks',/"page":2/.test(JSON.stringify(await call('bookmarks',{id:d.id}))));
d=await open('rv twins');const find=async i=>(await call('search',{id:d.id,query:'gamma',from:0,to:4})).found.filter(x=>x[0]===i).map(x=>x.slice(1).join()).join();await find(0);await arrange(d,[0,1,2,3],[0,1,0,1]);ok('both copies are read again after turning',await find(1)===await find(3)&&await find(1)!=='',[await find(1),await find(3)]);
console.log(bad?'BAD':'ALL');process.exit(bad?1:0);
