// Printing: placement and size.
import { launch, sleep, until } from './lib/browser.mjs'; import path from 'node:path'; import { writeFileSync } from 'node:fs';
const b=launch(process.env.PDFV_PROFILE);setTimeout(()=>{console.log('C TIMEOUT');b.p.kill();process.exit(1)},55000).unref();
let bad=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log('C',v?'PASS':'FAIL',n,v?'':JSON.stringify(x))};
const pg=await b.page('about:blank');await pg.s('Page.setBypassCSP',{enabled:true});await pg.s('Page.navigate',{url:'http://localhost:47823/'});
await pg.s('Emulation.setDeviceMetricsOverride',{width:1100,height:720,deviceScaleFactor:1.5,mobile:false});
await until(()=>pg.ev(`document.getElementById('build')?.textContent`),8000,'start');
const shot=async n=>writeFileSync(`shots/${n}.png`,Buffer.from((await pg.s('Page.captureScreenshot')).data,'base64'));
const drop=async f=>{for(const type of ['dragEnter','dragOver','drop'])await pg.s('Input.dispatchDragEvent',{type,x:500,y:400,data:{items:[],files:[path.resolve('pdfs',f+'.pdf')],dragOperationsMask:1}});await until(()=>pg.ev(`(document.querySelector(".tab.active .name")||{}).textContent===${JSON.stringify(f+'.pdf')}&&!!document.querySelector('.page canvas')`),8000,f)};
const $=(id)=>`document.getElementById('${id}')`;
const print=async(mode,paper)=>{await pg.ev(`window.__old=${$('print-frame')}?.src;${$('print')}.click()`);
 const dflt=await pg.ev(`new FormData(${$('print-form')}).get('placement')`);
 await pg.ev(`(()=>{document.querySelector('[value=${mode}]').click();const s=${$('paper')};s.value='${paper}';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
 const warn=await pg.ev(`${$('paper-warning')}.hidden?'':${$('paper-warning')}.textContent`);if(mode==='centre')await shot('print-dialog');
 const t=Date.now();await pg.ev(`${$('print-go')}.click()`);await until(()=>pg.ev(`${$('print-frame')}&&${$('print-frame')}.src!==window.__old`),40000,'print copy');const ms=Date.now()-t;
 const pages=await pg.ev(`(async()=>{const buffer=await(await fetch(${$('print-frame')}.src)).arrayBuffer();window.__len=buffer.byteLength;const w=new Worker('/engine.js',{type:'module'});let n=0;const call=(type,args)=>new Promise((a,r)=>{const c=++n;w.addEventListener('message',e=>{if(e.data.call===c)e.data.error?r(new Error(e.data.error)):a(e.data.result)});w.postMessage({call:c,type,args})});
  const {count,sizes}=await call('open',{id:1,buffer});const out=[];for(let i=0;i<Math.min(count,6);i++){const W=Math.round(sizes[i*2]),H=Math.round(sizes[i*2+1]);const bm=await call('render',{id:1,index:i,width:W,height:H});const c=new OffscreenCanvas(W,H).getContext('2d');c.drawImage(bm,0,0);const d=c.getImageData(0,0,W,H).data;let l=W,t=H,r=-1,b=-1,g=0;for(let y=0;y<H;y++)for(let x=0;x<W;x++){const k=(y*W+x)*4;if(d[k]<200||d[k+1]<200){if(x<l)l=x;if(x>r)r=x;if(y<t)t=y;if(y>b)b=y}}out.push({W,H,l,t,w:r-l+1,h:b-t+1})}w.terminate();return{count,out}})()`);
 return{dflt,warn,ms,...pages}};
const near=(p,W,H,w,h)=>p.W===W&&p.H===H&&Math.abs(p.w-w)<=2&&Math.abs(p.h-h)<=2&&Math.abs(p.l-(W-w)/2)<=2&&Math.abs(p.t-(H-h)/2)<=2;
await drop('shapes');
let r=await print('centre','Letter');ok('centre is the default',r.dflt==='centre',r.dflt);ok('warns about the one oversized page',/^1 page is larger/.test(r.warn),r.warn);
const want=[[792,612,300,200],[612,792,300,400],[792,612,500,300],[612,792,612,792],[612,792,612,792]],names=['small','cropped','rotated','same size','oversized'];
want.forEach((w,i)=>{if(i<4)ok('centred at actual size: '+names[i],near(r.out[i],...w),r.out[i])});ok('oversized page set on Letter',r.out[4].W===612&&r.out[4].H===792,r.out[4]);
r=await print('fit','Letter');ok('no warning when fitting',r.warn==='',r.warn);const M=24.5;
[[792,612,300,200],[612,792,300,400],[792,612,500,300],[612,792,612,792],[612,792,1000,1400]].forEach(([W,H,w,h],i)=>{const s=Math.min((W-M)/w,(H-M)/h);ok('fitted and centred: '+names[i],near(r.out[i],W,H,w*s,h*s),r.out[i])});
await drop('form');r=await print('centre','A4');ok('form text survives, on A4',r.out[0].W===842&&r.out[0].w>40,r.out[0]);
await drop('text 3 pages');r=await print('centre','Letter');ok('matching pages are sent unchanged',await pg.ev('window.__len')===(await import('node:fs')).statSync('pdfs/text 3 pages.pdf').size);
// A file's own scripts don't run in the browser's viewer, which prints.
const dialogs=[];b.subs.push(m=>{if(m.method==='Page.javascriptDialogOpening')dialogs.push(m.params.message)});
const inCopy=()=>pg.ev(`(async()=>new TextDecoder('latin1').decode(await(await fetch(${$('print-frame')}.src)).arrayBuffer()))()`);
for(const [f,paper] of [['script open','Letter'],['script hidden','Letter'],['script open','A4']]){await drop(f);r=await print('centre',paper);await sleep(700);const t=await inCopy();ok(`no scripts when printing: ${f}, ${paper}`,!dialogs.length&&!t.includes('/S/JavaScript')&&!t.includes('obj\r\n/JavaScript')&&t.includes('/XavaScript')&&(paper==='A4'||t.includes('example.com/Web/JavaScript)'))&&r.count===1&&r.out[0].w>100,[dialogs,r.out])}
// PDFium crashes on this one. The other files have to be safe from that.
await drop('pattern gone');await pg.ev(`${$('print')}.click()`);await pg.ev(`${$('print-go')}.click()`);await until(()=>pg.ev(`!${$('notice')}.hidden`),8000,'notice');
ok('a file that crashes PDFium says so',/^Could not print: this file is damaged/.test(await pg.ev(`${$('notice-text')}.textContent`)),await pg.ev(`${$('notice-text')}.textContent`));
await drop('script link');await print('centre','Letter');ok('a link with that word is sent unchanged',await pg.ev('window.__len')===(await import('node:fs')).statSync('pdfs/script link.pdf').size);
await drop('small');r=await print('centre','Letter');ok('and others still print',r.count===1&&r.out[0].w>100,r);
await drop('long 1000 pages');r=await print('fit','A4');ok('1000 pages fitted',r.count===1000,r.count);console.log('C time for 1000 pages:',r.ms,'ms');
await pg.ev(`${$('about')}.click()`);await sleep(200);console.log('C about:',await pg.ev(`${$('about-dialog')}.innerText.replace(/\\n+/g,' | ')`));await shot('about');
await pg.s('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await sleep(200);await shot('about-dark');
ok('no script errors',!pg.logs.filter(l=>!/favicon/.test(l)).length,pg.logs);await b.close();process.exit(bad?1:0);
