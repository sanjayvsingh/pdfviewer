// Opening files and scrolling: a page in sight, many tabs, 1000 pages. A or B.
import { launch, sleep, until } from './lib/browser.mjs'; import path from 'node:path'; import { writeFileSync } from 'node:fs';
const part=process.argv[2],b=launch(process.env.PDFV_PROFILE);setTimeout(()=>{console.log(part,'TIMEOUT');b.p.kill();process.exit(1)},40000).unref();
let bad=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log(part,v?'PASS':'FAIL',n,v?'':JSON.stringify(x))};
const pg=await b.page('http://localhost:47823/');await pg.s('Emulation.setDeviceMetricsOverride',{width:1200,height:800,deviceScaleFactor:1.5,mobile:false});
await until(()=>pg.ev(`document.getElementById('build').textContent`),8000,'start');
const st=()=>pg.ev(`(()=>{const s=document.querySelector('.scroller:not([hidden])'),n=document.getElementById('notice');return{tabs:[...document.querySelectorAll('.tab .name')].map(t=>t.textContent.replace('.pdf','')),active:(document.querySelector(".tab.active .name")||{textContent:document.title}).textContent,page:document.getElementById('page').value,zoom:document.getElementById('zoom-label').textContent,mounted:document.querySelectorAll('.page').length,drawn:document.querySelectorAll('.page canvas').length,hbar:!!s&&s.scrollWidth>s.clientWidth,notice:n.hidden?'':n.textContent}})()`);
const settle=()=>until(async()=>{const s=await st();return s.mounted===s.drawn&&s},8000,'drawing').then(async()=>{await sleep(250);return st()});
const drop=async(...n)=>{for(const type of ['dragEnter','dragOver','drop'])await pg.s('Input.dispatchDragEvent',{type,x:600,y:500,data:{items:[],files:n.map(f=>path.resolve('pdfs',f+'.pdf')),dragOperationsMask:1}});await sleep(500);return settle()};
const key=async(k)=>{for(const type of ['keyDown','keyUp'])await pg.s('Input.dispatchKeyEvent',{type,key:k,modifiers:2});await sleep(150);return settle()};
const shot=async n=>writeFileSync(`shots/${n}.png`,Buffer.from((await pg.s('Page.captureScreenshot')).data,'base64'));
let s;
await pg.ev(`(()=>{const d=document.getElementById('password-dialog');new MutationObserver(()=>{if(d.open)setTimeout(()=>document.getElementById('password-cancel').click(),30)}).observe(d,{attributes:true})})()`);
if(part==='A'){
 s=await drop('text 3 pages');ok('opens with the whole page visible',s.drawn>0&&await pg.ev(`(()=>{const p=document.querySelector('.page').getBoundingClientRect(),v=document.getElementById('view').getBoundingClientRect();return p.top>=v.top&&p.bottom<=v.bottom&&p.height>v.height*.9})()`),s);
 s=await drop('text 3 pages');ok('same file is not opened twice',s.tabs.length===1,s);
 s=await drop('form','mixed rotated','broken','locked');ok('good files open in order, bad ones explained',s.tabs.join()==='text 3 pages,form,mixed rotated'&&/damaged/.test(s.notice)&&!/locked/.test(s.notice),s);
 s=await drop('dark background');ok('old error cleared',s.notice==='',s);ok('no stray scrollbar',!s.hbar,s);
 s=await key('Tab');ok('Ctrl+Tab wraps to first',s.active==='text 3 pages.pdf',s);await shot('readme');
 for(let i=0;i<4;i++)s=await key('w');ok('Ctrl+W closes all',s.tabs.length===0&&s.active==='PDF View',s);
}else{
 s=await drop('long 1000 pages');ok('1000 pages opens, few in memory',s.mounted<6&&s.drawn===s.mounted,s);ok('no stray scrollbar',!s.hbar,s);
 await pg.ev(`(()=>{const p=document.getElementById('page');p.focus();p.value='777';p.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()`);s=await settle();ok('go to page 777',s.page==='777',s);
 for(let i=0;i<4;i++)s=await key('=');ok('zoom keeps the page',s.page==='777'&&s.zoom==='100%',s);
 await drop('landscape');await pg.ev(`document.querySelectorAll('.tab .name')[0].click()`);s=await settle();ok('tab remembers its place',s.page==='777',s);
 await pg.ev(`document.getElementById('fit-page').click()`);s=await settle();ok('fit page',s.page==='777'&&!s.hbar,s);
 await pg.ev(`(()=>{const p=document.getElementById('page');p.focus();p.value='1000';p.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()`);s=await settle();ok('last page reachable',s.page==='1000',s);
}
ok('no script errors',!pg.logs.length,pg.logs);await b.close();process.exit(bad?1:0);
