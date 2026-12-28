// Removing backgrounds.
import { launch, sleep, until } from './lib/browser.mjs'; import path from 'node:path'; import { writeFileSync } from 'node:fs';
const b=launch(process.env.PDFV_PROFILE);setTimeout(()=>{console.log('E TIMEOUT');b.p.kill();process.exit(1)},55000).unref();
let bad=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log('E',v?'PASS':'FAIL',n,v?'':JSON.stringify(x))};
const pg=await b.page('about:blank');await pg.s('Page.setBypassCSP',{enabled:true});await pg.s('Page.navigate',{url:'http://localhost:47823/'});
await pg.s('Emulation.setDeviceMetricsOverride',{width:1000,height:900,deviceScaleFactor:1,mobile:false});await until(()=>pg.ev(`document.getElementById('build')?.textContent`),8000,'start');
const $=i=>`document.getElementById('${i}')`;
const drop=async f=>{for(const type of ['dragEnter','dragOver','drop'])await pg.s('Input.dispatchDragEvent',{type,x:500,y:500,data:{items:[],files:[path.resolve('pdfs',f+'.pdf')],dragOperationsMask:1}});await until(()=>pg.ev(`(document.querySelector(".tab.active .name")||{}).textContent===${JSON.stringify(f+'.pdf')}&&!!document.querySelector('.page canvas')`),8000,f);await sleep(300)};
// average brightness of the first page on screen
const light=async()=>{const r=await pg.ev(`(()=>{const r=document.querySelector('.page').getBoundingClientRect();return{x:r.x+4,y:Math.max(r.y,130)+4,width:r.width-8,height:Math.min(300,r.height-8),scale:1}})()`);const d=(await pg.s('Page.captureScreenshot',{clip:r})).data;return pg.ev(`(async()=>{const i=new Image();i.src='data:image/png;base64,${d}';await i.decode();const c=new OffscreenCanvas(i.width,i.height).getContext('2d');c.drawImage(i,0,0);const a=c.getImageData(0,0,i.width,i.height).data;let s=0;for(let k=0;k<a.length;k+=4)s+=a[k];return s/(a.length/4)})()`)};
const wait=(f,w)=>until(async()=>f(await light()),9000,w).then(()=>true,()=>false);
await drop('dark slide');ok('starts as the original',await wait(l=>l<80,'dark'));
await pg.ev(`${$('clean')}.click()`);ok('eraser cleans the page on screen',await wait(l=>l>225,'light'),await light());
await pg.ev(`${$('clean-original')}.click()`);ok('Show original brings it back',await wait(l=>l<80,'dark'));await pg.ev(`${$('clean-original')}.click()`);
await drop('text 3 pages');ok('other tabs are not affected',await pg.ev(`${$('clean-bar')}.hidden`));
await drop('mix');await pg.ev(`${$('clean')}.click();${$('clean-mode')}.value='photos';${$('clean-mode')}.dispatchEvent(new Event('change'))`);
// Save, into Chrome's private test storage in place of the Windows save window
await pg.ev(`window.showSaveFilePicker=async o=>{window.__name=o.suggestedName;const d=await navigator.storage.getDirectory();return window.__h=await d.getFileHandle(o.suggestedName,{create:true})}`);
await pg.ev(`${$('clean-save')}.click()`);await sleep(700);await pg.ev(`${$('clean-cancel')}.click()`);await until(()=>pg.ev(`${$('clean-cancel')}.hidden`),8000,'cancel');
ok('cancel leaves no empty file',await pg.ev(`(async()=>{const d=await navigator.storage.getDirectory();for await(const k of d.keys())return false;return true})()`));
const t=Date.now();await pg.ev(`${$('clean-save')}.click()`);await until(()=>pg.ev(`/^Saved/.test(${$('notice-text')}.textContent)&&!${$('notice')}.hidden`),35000,'save');const ms=Date.now()-t;
ok('suggested name',await pg.ev('window.__name')==='mix (clean).pdf');
const d=await pg.ev(`(async()=>{const a=new Uint8Array(await(await window.__h.getFile()).arrayBuffer());let s='';for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode(...a.subarray(i,i+32768));return btoa(s)})()`);writeFileSync('pdfs/out-mix.pdf',Buffer.from(d,'base64'));
console.log('E 8 pages saved in',ms,'ms,',Math.round(d.length*.75/1024),'KB');
await pg.ev(`${$('notice-action')}.click()`);await until(()=>pg.ev(`(document.querySelector(".tab.active .name")||{}).textContent==='mix (clean).pdf'&&!!document.querySelector('.page canvas')`),8000,'open saved');ok('Open shows the saved copy with all pages',await pg.ev(`${$('page-count')}.textContent`)==='of 8',await pg.ev(`${$('page-count')}.textContent`));
await pg.ev(`${$('clean')}.click()`);await pg.ev(`${$('clean-save')}.click()`);await sleep(200);
await pg.ev(`[...document.querySelectorAll('.tab .name')].find(t=>t.textContent==='dark slide.pdf').click()`);await sleep(300);await pg.ev(`${$('print')}.click()`);ok('print window says backgrounds are removed',!(await pg.ev(`${$('print-clean')}.hidden`)));await pg.ev(`${$('print-go')}.click()`);
ok('prints the clean version',await until(()=>pg.ev(`!!${$('print-frame')}`),20000,'print').then(()=>true,()=>false));
ok('no script errors',!pg.logs.length,pg.logs);await b.close();process.exit(bad?1:0);
