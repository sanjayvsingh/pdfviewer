// A locked file that is open is put back as it was.
import { launch, sleep, until } from './lib/browser.mjs'; import path from 'node:path'; import { readFileSync } from 'node:fs';
const b=launch(process.env.PDFV_PROFILE);setTimeout(()=>{console.log('TIMEOUT');b.p.kill();process.exit(1)},30000).unref();
const pg=await b.page('http://localhost:47823/');await until(()=>pg.ev(`document.getElementById('build')?.textContent`),8000);const $=i=>`document.getElementById('${i}')`;
await pg.ev(`(async()=>{const d=await navigator.storage.getDirectory();const h=window.__h=await d.getFileHandle('live.pdf',{create:true});const w=await h.createWritable();await w.write(Uint8Array.fromBase64(${JSON.stringify(readFileSync('pdfs/k-aes-128.pdf').toString('base64'))}));await w.close();window.showOpenFilePicker=async()=>[h];window.showSaveFilePicker=async()=>{const w=await h.createWritable();await w.truncate(0);await w.close();return h};${$('open')}.click()})()`);
await until(()=>pg.ev(`${$('password-dialog')}.open`));await pg.ev(`${$('password-text')}.value='two';${$('password-go')}.click()`);await until(()=>pg.ev(`(document.querySelector(".tab.active .name")||{}).textContent==='live.pdf'&&!!document.querySelector('.page canvas')`));
await pg.ev(`${$('extract')}.click();${$('extract-go')}.click()`);await until(()=>pg.ev(`/is open here/.test(${$('extract-status')}.textContent)`),8000,'status');
const s=await pg.ev(`window.__h.getFile().then(f=>f.arrayBuffer()).then(b=>new Uint8Array(b).toBase64())`);const v=Buffer.from(s,'base64').equals(readFileSync('pdfs/k-aes-128.pdf'))&&!pg.logs.length;
console.log('P2',v?'PASS':'FAIL','an open locked file is put back exactly, still locked',pg.logs);await b.close();process.exit(v?0:1);
