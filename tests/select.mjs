// Selecting and copying text. 1 or 2.
import { launch, sleep, until } from './lib/browser.mjs'; import path from 'node:path'; import { writeFileSync, readFileSync } from 'node:fs';
const part=process.argv[2];const b=launch(process.env.PDFV_PROFILE);setTimeout(()=>{console.log('S'+part+' TIMEOUT');b.p.kill();process.exit(1)},58000).unref();
let bad=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log('S'+part,v?'PASS':'FAIL',n,v?'':JSON.stringify(x))};
const pg=await b.page('http://localhost:47823/');await pg.s('Emulation.setDeviceMetricsOverride',{width:1100,height:900,deviceScaleFactor:1,mobile:false});await until(()=>pg.ev(`document.getElementById('build')?.textContent`),8000,'start');
await b.send('Browser.grantPermissions',{origin:'http://localhost:47823',permissions:['clipboardReadWrite','clipboardSanitizedWrite']});await pg.s('Page.bringToFront');
const $=i=>`document.getElementById('${i}')`;const shot=async n=>writeFileSync(`shots/${n}.png`,Buffer.from((await pg.s('Page.captureScreenshot')).data,'base64'));
const drop=async f=>{for(const type of ['dragEnter','dragOver','drop'])await pg.s('Input.dispatchDragEvent',{type,x:500,y:500,data:{items:[],files:[path.resolve('pdfs',f+'.pdf')],dragOperationsMask:1}});await until(()=>pg.ev(`(document.querySelector(".tab.active .name")||{}).textContent===${JSON.stringify(f+'.pdf')}&&!!document.querySelector('.page canvas')`),8000,f);await sleep(350)};
const VK={Escape:27,a:65,c:67,v:86,f:70,'=':187,Insert:45,ArrowDown:40,Enter:13};const key=async(k,mod=0,commands)=>{for(const type of ['rawKeyDown','keyUp'])await pg.s('Input.dispatchKeyEvent',{type,key:k,code:k.length===1&&k!=='='?'Key'+k.toUpperCase():k,windowsVirtualKeyCode:VK[k],modifiers:mod,...(type==='rawKeyDown'&&commands?{commands}:{})});await sleep(150)};
const mouse=(type,p,o={})=>pg.s('Input.dispatchMouseEvent',{type,x:p[0],y:p[1],button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1,...o});
// Screen point for a place on a page, in points from its top left as seen
const at=(page,x,y,W=612,H=792)=>pg.ev(`(()=>{const s=document.querySelector('.scroller:not([hidden])');const ps=[...s.querySelectorAll('.page')].sort((a,b)=>parseFloat(a.style.top)-parseFloat(b.style.top));const r=ps[${page}].getBoundingClientRect();return[r.x+${x}/${W}*r.width,r.y+${y}/${H}*r.height]})()`);
const drag=async(a,z,o={})=>{await mouse('mousePressed',a,o);for(let i=1;i<=6;i++)await mouse('mouseMoved',[a[0]+(z[0]-a[0])*i/6,a[1]+(z[1]-a[1])*i/6],o);await mouse('mouseReleased',z,o);await sleep(80)};
const click=async(p,n=1,o={})=>{for(let i=1;i<=n;i++){await mouse('mousePressed',p,{clickCount:i,...o});await mouse('mouseReleased',p,{clickCount:i,...o})}await sleep(80)};
const clip=()=>pg.ev(`navigator.clipboard.readText()`);const copy=async()=>{await pg.ev(`navigator.clipboard.writeText('(old)')`);await key('c',2);await until(async()=>await clip()!=='(old)',4000,'copy').catch(()=>{});return (await clip()).replace(/\r/g,'')};
const shown=()=>pg.ev(`document.querySelectorAll('.selected div').length`);
let r;
await drop('zebra');
if(part==='1'){
await drag(await at(0,73,85),await at(0,254,85));r=await copy();ok('drag along a line, Ctrl+C',r==='The zebra café is open',r);
await drag(await at(0,254,85),await at(0,73,85));r=await copy();ok('drag backwards',r==='The zebra café is open',r);
await drag(await at(0,73,115),await at(0,137,158));r=await copy();ok('over several lines, with a split word',r==='a striped\nzebra walks and ze-\nbra runs',r);await shot('select');
await click(await at(0,130,85));ok('a click clears it',await shown()===0);r=await copy();ok('Ctrl+C with nothing selected leaves the clipboard alone',r==='(old)',r);
await click(await at(0,130,85),2);r=await copy();ok('double-click takes a word',r==='zebra',r);
await click(await at(0,130,85),3);r=await copy();ok('triple-click takes a line',r==='The zebra café is open',r);
await click(await at(0,73,85));await click(await at(0,157,85),1,{modifiers:8});r=await copy();ok('Shift+click extends',r==='The zebra ',r);
{const p=await at(0,130,85),q=await at(0,165,85);await mouse('mousePressed',p);await mouse('mouseReleased',p);await mouse('mousePressed',p,{clickCount:2});await mouse('mouseMoved',q);await mouse('mouseReleased',q,{clickCount:2});r=await copy();ok('double-click and drag goes word by word',r==='zebra café',r)}
await key('Escape');ok('Esc clears it',await shown()===0);
// cursor
const cur=()=>pg.ev(`document.querySelector('.scroller:not([hidden])').style.cursor`);await mouse('mouseMoved',await at(0,130,85),{buttons:0,button:'none'});const c1=await cur();await mouse('mouseMoved',await at(0,400,400),{buttons:0,button:'none'});ok('text cursor only over text',c1==='text'&&await cur()==='',[c1,await cur()]);
// find box keeps its own copy, paste and select all
await click(await at(0,130,85),3);await key('f',2);await pg.s('Input.insertText',{text:'cafe'});await key('a',2,['selectAll']);await key('c',2,['copy']);await sleep(150);r=await clip();ok('copy inside the search box copies the box',r==='cafe',r);
await pg.ev(`navigator.clipboard.writeText('striped')`);await key('v',2,['paste']);await sleep(500);r=await pg.ev(`${$('find-text')}.value+'|'+${$('find-status')}.textContent`);ok('paste into the search box',r==='striped|1 of 1',r);
await pg.ev(`${$('find-close')}.click()`);await key('Escape');
// menu
const menu=()=>pg.ev(`${$('text-menu')}.matches(':popover-open')?(${$('menu-copy')}.disabled?'nocopy':'copy'):'closed'`);const rc=async p=>{await mouse('mousePressed',p,{button:'right',buttons:2});await mouse('mouseReleased',p,{button:'right'});await sleep(150)};
await rc(await at(0,400,400));r=[await menu()];await key('Escape');r.push(await menu());ok('right-click menu opens without Copy, Esc closes',r.join()==='nocopy,closed',r);
await click(await at(0,130,85),2);await rc(await at(0,130,85));r=await menu();await shot('menu');await pg.ev(`navigator.clipboard.writeText('(old)')`);await click(await pg.ev(`(()=>{const r=${$('menu-copy')}.getBoundingClientRect();return[r.x+20,r.y+10]})()`));await sleep(250);ok('Copy from the menu',r==='copy'&&await clip()==='zebra'&&await menu()==='closed',[r,await clip()]);
// select all, zoom, tabs
await key('a',2);r=await copy();ok('Ctrl+A takes every page',/^The zebra[^]*Sideways zebra here[^]*Cropped zebra page[^]*Nothing on this one[^]*Bottom zebra on dark$/.test(r)&&!/PDF View|Page/.test(r),r);
await pg.ev(`${$('find')}.focus()`);r=await copy();ok('works with the focus on a toolbar button',/^The zebra/.test(r),r);
await key('Escape');await click(await at(0,130,85),2);const w0=await pg.ev(`(()=>{const r=document.querySelector('.selected div').getBoundingClientRect(),p=document.querySelector('.page').getBoundingClientRect();return[(r.x-p.x)/p.width,r.width/p.width]})()`);
await key('=',2);await sleep(300);const w1=await pg.ev(`(()=>{const r=document.querySelector('.selected div').getBoundingClientRect(),p=document.querySelector('.page').getBoundingClientRect();return[(r.x-p.x)/p.width,r.width/p.width]})()`);
ok('highlight is on the word, also after zooming',Math.abs(w0[0]-108/612)<.003&&Math.abs(w0[1]-45/612)<.003&&w0.every((v,i)=>Math.abs(v-w1[i])<.003),[w0,w1]);
await drop('columns');await click(await pg.ev(`(()=>{const r=document.querySelectorAll('.tab .name')[0].getBoundingClientRect();return[r.x+20,r.y+10]})()`));await sleep(300);r=await copy();ok('selection survives switching tabs',r==='zebra',r);
await pg.ev(`document.querySelectorAll('.tab .name')[1].click()`);await sleep(300);
// the toolbar's own text can't be selected
await key('Escape');{const z=await pg.ev(`(()=>{const r=${$('zoom-label')}.getBoundingClientRect();return[r.x+4,r.y+8]})()`);await drag(z,await at(0,130,300));ok('toolbar text is not selectable',await pg.ev(`getSelection().toString().trim()`)==='',await pg.ev(`getSelection().toString()`))}
}else{
await drop('columns');
// columns
await drag(await at(0,73,87),await at(0,240,128));r=await copy();ok('column: past the end of a short last line',r==='Left one alpha beta\nLeft two gamma delta\nLeft end',r);
await drag(await at(0,73,87),await at(0,100,170));r=await copy();ok('column: below the last line stays in the column',!/Right/.test(r)&&/^Left one/.test(r),r);
await click(await at(0,350,287),2);r=await copy();ok('double-click takes a whole amount',r==='1,234.56',r);
await click(await at(0,350,287),3);r=await copy();ok('triple-click stays in the table cell',r==='1,234.56',r);
const sl=(d)=>[100+d*.866,592-d*.5];await click(await at(0,...sl(20)),2);r=await copy();ok('slanted text',r==='Slanted',r);
await click(await at(0,496,592-20),2);r=await copy();ok('text running up the page',r==='Climbing',r);await shot('climb');
await drag(await at(0,73,87),await at(0,73,87));
{await pg.ev(`document.querySelector('.scroller:not([hidden])').scrollTop=200`);await sleep(400);const p=await at(0,331,287);const q=await at(1,290,95);await drag(p,q);r=await copy();ok('across two pages',/^1,234.56\nSlanted words\nClimbing words\nSecond page opening line$/.test(r),r)}
// rotated pages
await pg.ev(`document.querySelectorAll('.tab .name')[0].click()`);await pg.ev(`${$('fit-page')}.click()`);const go=async n=>{await pg.ev(`(()=>{const p=${$('page')};p.focus();p.value='${n}';p.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()`);await sleep(500)};
// page 2 is turned 90 degrees clockwise: (x,y) in the file is seen at (y, x) from the top left, 792 wide
const by=async(n,x,y,W,H)=>pg.ev(`(()=>{const v=document.querySelector('.scroller:not([hidden])').getBoundingClientRect();const p=[...document.querySelectorAll('.scroller:not([hidden]) .page')].find(p=>{const r=p.getBoundingClientRect();return Math.abs(r.top-v.top-12)<4}).getBoundingClientRect();return[p.x+${x}/${W}*p.width,p.y+${y}/${H}*p.height]})()`);
await go(2);await click(await by(2,705,170,792,612),2);r=await copy();ok('page turned 90 degrees',r==='zebra',r);
await go(3);await click(await by(3,500-300,404-300,400,300),2);r=await copy();ok('page turned 180 and cropped',r==='zebra'||r==='Cropped'||r==='page',r);
// clean mode and OCR scan
await go(5);await pg.ev(`${$('clean')}.click()`);await sleep(900);await click(await by(5,160,695,612,792),2);r=await copy();ok('works with the background removed',r==='zebra',r);await shot('select-clean');await pg.ev(`${$('clean')}.click()`);
await drop('watermark');{const W=await at(0,73,287),Z=await at(0,300,467);await drag(W,Z);r=await copy();ok('watermark under text is not picked up',r.split('\n').length===10&&!/DRAFT/.test(r)&&/^Body line 5/.test(r)&&/Body line 14/.test(r),r);
await drag(await at(0,73,287),await at(0,300,458));r=await copy();ok('nor when stopping between lines',!/DRAFT/.test(r)&&/^Body line 5/.test(r),r);await shot('watermark')}
await drop('ocr scan');await key('a',2);r=await copy();ok('scan with a text layer',r==='Scanned letter',r);
await drop('yellow scan');await key('a',2);r=await copy();const nt=await pg.ev(`${$('notice-text')}.textContent`);ok('scan without text says so',r==='(old)'&&/no text/.test(nt),[r,nt]);
// long file: autoscroll while dragging past the edge, and select all
await drop('long 1000 pages');await sleep(300);{const p=await at(0,100,100),q=[p[0],899];await mouse('mousePressed',p);await mouse('mouseMoved',[p[0],500]);await mouse('mouseMoved',[q[0],960]);await sleep(1500);const n=+await pg.ev(`${$('page')}.value`);await mouse('mouseMoved',[p[0],600]);await sleep(300);const n1=+await pg.ev(`${$('page')}.value`);await sleep(300);const n2=+await pg.ev(`${$('page')}.value`);await mouse('mouseReleased',[p[0],600]);r=await copy();ok('dragging past the edge keeps scrolling, and stops',n>2&&n1===n2&&(r.match(/page \d+/gi)||[]).length>=n1-1,[n,n1,n2,r.slice(0,200)])}
await key('a',2);const t=Date.now();r=await copy();console.log('S'+part+' copied 1000 pages in',Date.now()-t,'ms,',r.length,'characters');ok('all 1000 pages',/page 1000/i.test(r)&&/page 1\b/i.test(r),r.slice(-200));
// pasted file (made in the page: the test clipboard can't hold files)
await pg.ev(`(()=>{const d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob('${readFileSync('pdfs/shapes.pdf').toString('base64')}'),c=>c.charCodeAt(0))],'pasted.pdf',{type:'application/pdf'}));document.body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))})()`);await sleep(700);ok('a pasted file opens in a tab',await pg.ev(`(document.querySelector(".tab.active .name")||{}).textContent`)==='pasted.pdf',await pg.ev(`(document.querySelector(".tab.active .name")||{}).textContent+${$('notice-text')}.textContent`));
}
ok('no script errors',!pg.logs.length,pg.logs);await b.close();process.exit(bad?1:0);
