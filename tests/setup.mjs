// Installs the app from this folder into a new browser profile.
import { launch, sleep, until } from './lib/browser.mjs'; import { spawn } from 'node:child_process'; import path from 'node:path';
const srv=spawn('node',[import.meta.dirname+'/../server.mjs','--no-open'],{stdio:'ignore'});await sleep(500);
const b=launch(process.env.PDFV_PROFILE);setTimeout(()=>{console.log('TIMEOUT');b.p.kill();srv.kill();process.exit(1)},30000).unref();
const u=await b.page('http://localhost:47823/update.html');console.log(await until(()=>u.ev(`document.getElementById('status').textContent`).then(t=>/ready|failed/.test(t)&&t),25000,'update'));
await b.close();await until(()=>srv.exitCode!==null,8000,'server exit');process.exit(0);
