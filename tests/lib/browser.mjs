import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
export const CHROME=process.env.PDFV_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe';
// Drives Chrome over a pipe; no debugging port is opened.
export function launch(profile, extra=[], headless=true){
  mkdirSync(profile,{recursive:true});
  const t0=performance.now();
  const p=spawn(CHROME,['--remote-debugging-pipe','--enable-unsafe-extension-debugging',`--user-data-dir=${profile}`,'--no-first-run','--no-default-browser-check',...(headless?['--headless=new']:[]),...extra],{stdio:['ignore','ignore','ignore','pipe','pipe']});
  let id=0,buf='';const pend=new Map(),subs=[];
  p.stdio[4].on('data',d=>{buf+=d;let k;while((k=buf.indexOf('\0'))>=0){const m=JSON.parse(buf.slice(0,k));buf=buf.slice(k+1);
    if(m.id){const c=pend.get(m.id);pend.delete(m.id);m.error?c[1](new Error(m.error.message)):c[0](m.result)}else subs.forEach(f=>f(m))}});
  const send=(method,params={},sessionId)=>new Promise((a,b)=>{const i=++id;pend.set(i,[a,b]);p.stdio[3].write(JSON.stringify({id:i,method,params,sessionId})+'\0')});
  const attach=async(targetId)=>{const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
    const s=(m,a)=>send(m,a,sessionId);
    const ev=async(expression)=>{const r=await s('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
    const logs=[];subs.push(m=>{if(m.sessionId!==sessionId)return;if(m.method==='Runtime.exceptionThrown')logs.push('EXC '+(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text));if(m.method==='Log.entryAdded'&&!m.params.entry.text.startsWith('Banner not shown'))logs.push('LOG '+m.params.entry.text);if(m.method==='Runtime.consoleAPICalled')logs.push('CON '+m.params.args.map(a=>a.value).join(' '))});
    await s('Runtime.enable');await s('Log.enable');await s('Page.enable');
    return {s,ev,logs,sessionId,targetId}};
  const page=async(url)=>{const {targetId}=await send('Target.createTarget',{url});return attach(targetId)};
  const close=async()=>{const ex=new Promise(r=>p.on('exit',r));await Promise.race([send('Browser.close').catch(()=>{}),ex]);await ex}; // it can quit without an answer
  return {send,page,attach,close,t0,p,subs};
}
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function until(f,ms=20000,what='condition'){const e=Date.now()+ms;for(;;){try{const v=await f();if(v)return v}catch(x){if(Date.now()>e)throw x}if(Date.now()>e)throw new Error('timeout: '+what);await sleep(50)}}
