// Runs engine.js in Node: await call(type,args)
import { readFileSync } from 'node:fs'; import { pathToFileURL, fileURLToPath } from 'node:url';
const of=globalThis.fetch;globalThis.fetch=(u,o)=>String(u).startsWith('file:')?Promise.resolve(new Response(readFileSync(fileURLToPath(String(u))),{headers:{'Content-Type':'application/wasm'}})):of(u,o);
let n=0;const p=new Map();globalThis.self=globalThis;globalThis.postMessage=({call,result,error})=>{const c=p.get(call);p.delete(call);error?c[1](new Error(error)):c[0](result)};globalThis.location={href:'file:///x'};
await import(pathToFileURL(process.env.ENGINE??import.meta.dirname+'/../../app/engine.js').href);
export const call=(type,args)=>new Promise((a,b)=>{p.set(++n,[a,b]);self.onmessage({data:{call:n,type,args}})});
let id=0;export async function contents(file){const b=readFileSync(file),me=++id;const o=await call('open',{id:me,buffer:b.buffer.slice(b.byteOffset,b.byteOffset+b.length)});const own=await call('bookmarks',{id:me});const t=performance.now();let r={next:0},steps=0;do{r=await call('headings',{id:me,from:r.next});steps++}while(!r.items);await call('close',{id:me});return{count:o.count,own,...r,ms:Math.round(performance.now()-t),steps}}
