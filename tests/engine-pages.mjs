// Engine: links and arranging pages. Nothing, or 1 to 4 for other files.
const LIB=import.meta.dirname+'/lib/';
import {call} from './lib/engine.mjs';import {readFileSync,writeFileSync,existsSync} from 'node:fs';import {execFileSync} from 'node:child_process';
let bad=0,id=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log('OG',v?'PASS':'FAIL',n,v?'':JSON.stringify(x).slice(0,900))};
globalThis.createImageBitmap??=async x=>x;globalThis.ImageData??=class{constructor(data,width,height){Object.assign(this,{data,width,height})}};
const open=async(f,password)=>{const b=typeof f==='string'?readFileSync(f):Buffer.from(f),me=++id;const o=await call('open',{id:me,password,buffer:b.buffer.slice(b.byteOffset,b.byteOffset+b.length)});return{id:me,...o}};
const read=(buf,out,pw='pass')=>{writeFileSync(`forms/${out}.pdf`,Buffer.from(buf));return JSON.parse(execFileSync('py',['-I',LIB+'read-pages.py',`forms/${out}.pdf`,pw],{encoding:'utf8',env:{...process.env,PYTHONIOENCODING:'utf-8'}}))};
const arrange=(d,order,turns=Array(d.count).fill(0))=>call('arrange',{id:d.id,order,turns}),bytes=async d=>(await call('bytes',{id:d.id})).buffer,T=r=>r.pages.map(p=>+p.t.slice(6)).join('');
const only=process.argv[2];let d,l,r,b,f,s,e,q,z;if(!only){d=await open('pdfs/org.pdf');l=await call('links',{id:d.id,index:0});
ok('links found',l.length===7&&l.filter(x=>x.url).map(x=>x.url).join()==='https://example.com/a?b=1,javascript:alert(1),mailto:a@example.com,www.example.org/x,https://plain.example.net/doc'&&l.filter(x=>x.page!==undefined).map(x=>x.page).join()==='4,4,1'||l,l);
ok('link box',Math.abs(l[0].boxes[0][0]-.125)<.01&&Math.abs(l[0].boxes[0][1]-.3)<.01&&Math.abs(l[0].boxes[0][3]-.0333)<.005,l[0]);
await arrange(d,[6,5,4,3,2,1,0]);r=read(await bytes(d),'og1');ok('reversed',T(r)==='7654321'&&!r.repaired,r);
ok('inherited things stay',r.pages.map(p=>p.rot).join()==='180,90,90,90,0,0,0'&&r.pages[1].r.join()==='280,480'&&r.pages[1].f.join()==='Courier-Bold'&&r.pages[5].f.join()==='Helvetica',r.pages);
ok('links and bookmarks follow',JSON.stringify(r.toc.map(t=>t[1]))==='[6,4,1]'&&r.pages[6].l[0][1]===2&&r.pages[3].l[0][1]===6,r);
l=await call('links',{id:d.id,index:6});ok('links in the window too',l.find(x=>x.page!==undefined).page===2,l);
b=await call('bookmarks',{id:d.id});ok('bookmarks in the window',b.map(x=>x.page).join()==='5,3,0',b);
f=await call('form',{id:d.id});ok('fields in the window',f.pages.join()==='1,2,4',f);
s=await call('search',{id:d.id,query:'SECRET2',from:0,to:7});ok('search',s.found.length===1&&s.found[0][0]===5,s);
await arrange(d,[0,1,3,4,6]);r=read(await bytes(d),'og2');ok('deleted',T(r)==='12457',r);
ok('nothing of deleted pages left',!r.secrets.some(x=>/SECRET[36]|VALUE[36]/.test(x))&&r.secrets.includes('VALUEBOTH')&&r.secrets.includes('VALUE5'),r.secrets);
ok('shared field stays on the other page',JSON.stringify(r.pages[3].w)==='[["both","VALUEBOTH"],["only5","VALUE5"]]',r.pages[3].w);
await arrange(d,[0,1,3,6]);r=read(await bytes(d),'og3');ok('last place of a shared field',!r.secrets.some(x=>/VALUE|SECRET[356]/.test(x)),r.secrets);ok('links to deleted pages are gone',(await call('links',{id:d.id,index:0})).filter(x=>x.page!==undefined).length===1);
await arrange(d,[0,1,2,3,4,5,6]);r=read(await bytes(d),'og4');ok('all back',T(r)==='1234567'&&r.secrets.length===11&&r.pages[4].w.length===2,r);
await arrange(d,[0,1,2,3,4,5,6],[1,0,0,1,0,0,3]);r=read(await bytes(d),'og5');ok('turned',r.pages.map(p=>p.rot).join()==='90,0,0,180,90,90,90'&&r.pages[0].r.join()==='600,400',r.pages);
await arrange(d,[3,0],[1,0,0,0,0,0,0]);r=read(await bytes(d),'og6');ok('turned, moved and deleted',T(r)==='41'&&r.pages.map(p=>p.rot).join()==='90,90'&&r.secrets.join()==='SECRET1,SECRET4',r);
e=await open(await bytes(d));ok('opens again',e.count===2&&e.sizes.join()==='280,480,600,400',e);
// a stamp on a page that is then turned
d=await open('pdfs/org plain.pdf');var {TICK}=await import('../app/stamps.js');var st={name:'k',kind:'ink',strokes:TICK.strokes,pen:TICK.pen,color:[200,0,0],x:300,y:50,w:40,h:40};
await arrange(d,[1,0,2,3,4,5,6]);await call('setStamp',{id:d.id,index:0,name:'k',stamp:st});ok('stamp goes on the page in the window',(await call('stamps',{id:d.id,index:0})).length===1&&(await call('stamps',{id:d.id,index:1})).length===0);
var red=async(index,w,h,bare)=>{const x=await call('render',{id:d.id,index,width:w,height:h,bare}),p=x.data;let n=0,X=0,Y=0;for(let i=0;i<p.length;i+=4)if(p[i]>150&&p[i+1]<90&&p[i+2]<90){n++;X+=i/4%w;Y+=Math.floor(i/4/w)}return[n,Math.round(X/n),Math.round(Y/n)]};
q=await red(0,400,600);ok('drawn there',q[0]>20&&Math.abs(q[1]-320)<12&&Math.abs(q[2]-70)<12,q);
await arrange(d,[1,0,2,3,4,5,6],[0,1,0,0,0,0,0]);q=await red(0,600,400,true);ok('turns with the page, and is still drawn while adding',q[0]>20&&Math.abs(q[1]-530)<12&&Math.abs(q[2]-320)<12,q);ok('not for the window to change now',(await call('stamps',{id:d.id,index:0})).length===0);
e=await open(await bytes(d));ok('nor once saved',(await call('stamps',{id:e.id,index:0})).length===0);await call('arrange',{id:e.id,order:[0,1,2,3,4,5,6],turns:[3,0,0,0,0,0,0]});z=await call('stamps',{id:e.id,index:0});ok('turned back, it can be changed',z.length===1&&Math.abs(z[0].x-300)<1&&Math.abs(z[0].w-40)<1,z);
await call('setStamp',{id:e.id,index:0,name:z[0].name,stamp:{...z[0],x:200}});z=await call('stamps',{id:e.id,index:0});ok('and moved',z.length===1&&Math.abs(z[0].x-200)<1,z);
}
// other files
for(const [f,pw] of [['same page twice'],['long 1000 pages'],['enc fields AES-256','u'],['enc fields RC4-128','u'],['shared annots'],['fields shared'],['layers'],['signed form'],['signed packed'],['enc signed AES-128','u'],['comment'],['mixed rotated'],['h-tags']].filter((_,i)=>only&&i%4===+only-1)){const file=`pdfs/${f}.pdf`;if(!existsSync(file)){ok(f+' exists',false);continue}
 try{d=await open(file,pw);const n=d.count,o=JSON.parse(execFileSync('py',['-I',LIB+'read-pages.py',file,pw??''],{encoding:'utf8',maxBuffer:1e9}));const order=[...Array(n).keys()].reverse();const t=performance.now();await arrange(d,order);const buf=await bytes(d),ms=Math.round(performance.now()-t);r=read(buf,'og-'+f.replaceAll(' ','_'),pw);
 const w=a=>JSON.stringify(a.map(p=>[p.t,p.rot,p.r,p.f,p.w]));ok(`${f}: reversed (${n} pages, ${ms} ms)`,r.enc===!!o.enc&&w([...r.pages].reverse())===w(o.pages)&&!r.repaired,[r.repaired,r.pages.slice(0,2),o.pages.slice(-2)]);
 if(n>1){await arrange(d,order.slice(0,-1));r=read(await bytes(d),'ogd'+only,pw);ok(`${f}: first page deleted`,r.pages.length===n-1&&w([...r.pages].reverse())===w(o.pages.slice(1))&&!r.repaired,[r.pages.length,n,r.repaired])}}catch(e){ok(f,false,e.message)}}
console.log(bad?'BAD':'ALL');process.exit(0);
