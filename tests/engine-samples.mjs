// Engine: deletes a page of every sample, and compares the others. Which part, of how many.
import {call} from './lib/engine.mjs';import {readFileSync,readdirSync,statSync} from 'node:fs';
globalThis.createImageBitmap??=async x=>x;globalThis.ImageData??=class{constructor(data,width,height){Object.assign(this,{data,width,height})}};
const [,,part,of]=process.argv;let id=0,n=0,pages=0,skipped=0,bad=0;const end=Date.now()+75000;
const draw=async(i,index)=>{const x=await call('render',{id:i,index,width:240,height:320});return Buffer.from(x.data)};
const files=readdirSync('pdfs').filter(f=>f.endsWith('.pdf')&&statSync('pdfs/'+f).size<6e6).filter((_,i)=>i%of==part);
for(const f of files){if(Date.now()>end){console.log('CO out of time at',f);bad++;break}
 const b=readFileSync('pdfs/'+f);let d;for(const pw of [undefined,'u','boss','o','pass']){const me=++id;try{d=await call('open',{id:me,password:pw,buffer:b.buffer.slice(b.byteOffset,b.byteOffset+b.length)});if(d.locked){d=null;continue}d.id=me;d.pw=pw;break}catch{d=null;break}}
 if(!d||d.count<2){skipped++;if(d)await call('close',{id:d.id});continue}
 for(const gone of new Set([0,d.count-1])){const order=[...Array(d.count).keys()].filter(i=>i!==gone);await call('arrange',{id:d.id,order,turns:Array(d.count).fill(0)});const look=order.map((_,i)=>i).slice(0,8),before=[];
  try{for(const i of look)before.push(await draw(d.id,i).catch(()=>null));const s=(await call('bytes',{id:d.id})).buffer,me=++id;const e=await call('open',{id:me,password:d.pw,buffer:s});if(e.locked||e.count!==order.length)throw new Error('opens as '+JSON.stringify([!!e.locked,e.count]));for(const i of look){if(!before[i])continue;pages++; // damaged ones can't be drawn
   const a=await draw(me,i);let diff=0;for(let k=0;k<a.length;k++)if(Math.abs(a[k]-before[i][k])>24)diff++;if(diff>40){bad++;console.log('CO FAIL',f,'without',gone+1,'page',i+1,diff)}}await call('close',{id:me})}catch(x){bad++;console.log('CO FAIL',f,x.message)}}
 n++;await call('close',{id:d.id})}
console.log(bad||pages<50?'CO FAIL':'CO PASS',n,'files,',pages,'pages compared,',skipped,'with one page or not for opening');process.exit(bad?1:0);
