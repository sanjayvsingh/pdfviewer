// Finding text.
import { launch, sleep, until } from './lib/browser.mjs'; import path from 'node:path'; import { writeFileSync } from 'node:fs';
const b=launch(process.env.PDFV_PROFILE);setTimeout(()=>{console.log('F TIMEOUT');b.p.kill();process.exit(1)},55000).unref();
let bad=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log('F',v?'PASS':'FAIL',n,v?'':JSON.stringify(x))};
const pg=await b.page('about:blank');await pg.s('Page.setBypassCSP',{enabled:true});await pg.s('Page.navigate',{url:'http://localhost:47823/'});await pg.s('Emulation.setDeviceMetricsOverride',{width:1100,height:900,deviceScaleFactor:1,mobile:false});await until(()=>pg.ev(`document.getElementById('build')?.textContent`),8000,'start');
const $=i=>`document.getElementById('${i}')`;const shot=async n=>writeFileSync(`shots/${n}.png`,Buffer.from((await pg.s('Page.captureScreenshot')).data,'base64'));
const drop=async f=>{for(const type of ['dragEnter','dragOver','drop'])await pg.s('Input.dispatchDragEvent',{type,x:500,y:500,data:{items:[],files:[path.resolve('pdfs',f+'.pdf')],dragOperationsMask:1}});await until(()=>pg.ev(`(document.querySelector(".tab.active .name")||{}).textContent===${JSON.stringify(f+'.pdf')}&&!!document.querySelector('.page canvas')`),8000,f);await sleep(200)};
const VK={Enter:13,Escape:27,F3:114,f:70};const key=async(k,mod=0)=>{for(const type of ['keyDown','keyUp'])await pg.s('Input.dispatchKeyEvent',{type,key:k,code:k==='f'?'KeyF':k,windowsVirtualKeyCode:VK[k],modifiers:mod});await sleep(180)};
const status=()=>pg.ev(`${$('find-status')}.textContent`);const type=async q=>{await pg.ev(`${$('find-text')}.select()`);await pg.s('Input.insertText',{text:q});await until(async()=>{const s=await status();return s&&!s.endsWith('…')},15000,'search '+q);await sleep(200);return status()};
// Current highlight on screen, and how much of it is writing (compares the page under it, with marks hidden)
const cur=async()=>{await until(()=>pg.ev(`!!document.querySelector('.marks .current')&&[...document.querySelectorAll('.page')].every(p=>p.querySelector('canvas'))`),5000,'mark').catch(()=>{});await sleep(150);
 const r=await pg.ev(`(()=>{const m=document.querySelector('.marks .current');if(!m)return null;const r=m.getBoundingClientRect(),v=document.querySelector('.scroller:not([hidden])').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,seen:r.top>=v.top&&r.bottom<=v.bottom,scale:4}})()`);if(!r)return null;
 await pg.ev(`document.documentElement.insertAdjacentHTML('beforeend','<i id=hide></i>');document.querySelectorAll('.marks').forEach(m=>m.hidden=true)`);const d=(await pg.s('Page.captureScreenshot',{clip:r})).data;await pg.ev(`${$('hide')}.remove();document.querySelectorAll('.marks').forEach(m=>m.hidden=false)`);
 const a=await pg.ev(`(async()=>{const i=new Image();i.src='data:image/png;base64,${d}';await i.decode();const c=new OffscreenCanvas(i.width,i.height).getContext('2d');c.drawImage(i,0,0);const p=c.getImageData(0,0,i.width,i.height).data,W=i.width,H=i.height,bg=p[0];let l=W,r=0,t=H,b=0,n=0;for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(Math.abs(p[(y*W+x)*4]-bg)>90){n++;l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)}return{fill:n/W/H,spanW:(r-l)/W,spanH:(b-t)/H}})()`);return{...r,...a}};
await drop('zebra');await key('f',2);ok('Ctrl+F opens search with the cursor in it',await pg.ev(`document.activeElement.id`)==='find-text');
let s=await type('zebra');ok('finds all 6, including one split over two lines',s==='1 of 6',s);await shot('find');
for(let i=1;i<=6;i++){const c=await cur();ok(`match ${i} is highlighted on the word and in view`,c&&c.seen&&c.fill>.08&&Math.max(c.spanW,c.spanH)>.7,c);await key('Enter')}
ok('wraps to the first',await status()==='1 of 6',await status());await key('Enter',8);ok('Shift+Enter goes back',await status()==='6 of 6',await status());await key('F3');ok('F3 goes on',await status()==='1 of 6',await status());
s=await type('CAFE is');ok('ignores case and accents',s==='1 of 1',s);s=await type('striped zebra');ok('phrase over a line break',s==='1 of 1',s);s=await type('giraffe');ok('no matches',s==='No matches',s);
await key('Escape');ok('Esc closes and clears',await pg.ev(`${$('find-bar')}.hidden&&!document.querySelector('.marks')`));
await key('f',2);await drop('long 1000 pages');await type('x');let t=Date.now();s=await type('lorem');console.log('F 1000 pages searched in',Date.now()-t,'ms');ok('1000 matches',s==='1 of 1,000',s);
s=await type('page 777');const c=await cur();ok('jumps to page 777',s==='1 of 1'&&c?.seen&&await pg.ev(`${$('page')}.value`)==='777',[s,c]);
await pg.ev(`[...document.querySelectorAll('.tab .name')][0].click()`);await sleep(500);ok('other tab searched too, without moving it',await status()==='No matches',await status());
await drop('yellow scan');await sleep(300);ok('says when a scan has no text',/no text to search/.test(await status()),await status());
await drop('ocr scan');s=await type('scanned');const o=await cur();ok('scan with a text layer is searchable',s==='1 of 1'&&o?.seen,[s,o]);await shot('find-scan');
await pg.ev(`${$('clean')}.click()`);await sleep(800);ok('highlight stays with the background removed',await pg.ev(`!!document.querySelector('.marks .current')`));
ok('no script errors',!pg.logs.length,pg.logs);await b.close();process.exit(bad?1:0);
