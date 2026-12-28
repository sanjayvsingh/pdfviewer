// Finding headings by how they look.
import {findHeadings} from '../app/headings.js';let bad=0;const ok=(n,v,x)=>{if(!v)bad++;console.log('U',v?'PASS':'FAIL',n,v?'':JSON.stringify(x))};
// pages: arrays of [text,size,bold,y pt,left]
const run=(pages,lv)=>{const lines=[],usage=new Map();pages.forEach((p,page)=>p.forEach(([text,size,bold,y,left=72])=>{const u=usage.get(size)??[0,0];usage.set(size,[u[0]+text.length,u[1]+(bold?text.length:0)]);lines.push({page,y:y/792,end:y/792,left,right:left+text.length*size*.5,height:792,size,bold,text})}));return findHeadings(lines,usage,pages.length).map(h=>lv?h.level+h.title:h.title)};
const body=(y,n=4)=>Array.from({length:n},(_,i)=>['ordinary words that fill the page and mean nothing at all here',11,false,y+14*i]);let r;
r=run([1,2,3,4].map(n=>[['Recipe for '+'soup cake bread tea'.split(' ')[n-1],20,true,72],...['Ingredients','Directions','Notes','Nutrition'].flatMap((t,i)=>[[t,14,true,120+i*100],...body(140+i*100)])]));ok('sections that recur stay on every page',r.length===20,r);
r=run([[['Contents',16,true,72],...['Alpha','Beta','Gamma','Delta','Epsilon'].map((t,i)=>[t,12.5,true,100+16*i])],...['Alpha','Beta','Gamma','Delta','Epsilon'].map(t=>[[t,12.5,true,90],...body(120,9)])]);ok('a table of contents is left out',r.join()==='Contents,Alpha,Beta,Gamma,Delta,Epsilon',r);
r=run([[['How to choose',18,true,72],['a good bicycle',18,true,93],...body(130)],[['I. Wheels',14,true,72],...body(100)]]);ok('second line starting with a short word',r.join()==='How to choose a good bicycle,I. Wheels',r);
r=run([1,2,3,4].map(n=>[['Week '+n,20,true,95],...body(130)]));ok('numbers that follow the page',r.length===4,r);
r=run([1,2,3,4].map(n=>[['Manual page '+n,11,true,30],['Part '+'abcd'[n-1]+' of it',16,true,95],...body(130)]));ok('page headers are left out',r.length===4,r);
r=run([1,2,3].map(n=>[['Note '+n+'. Significant policies '+'abc'[n-1],14,true,95+n*20],...body(190),['Figure '+n+': a spade',14,true,500],['Note: see above',11,true,540]]));ok('numbered notes stay, captions go',r.length===3&&r.every(t=>/^Note \d/.test(t)),r);
r=run([[['One',14,true,72],...body(100,5),['MUST',11,true,100,200],...body(300,5)]]);ok('bold words in a sentence are left out',r.join()==='One',r);
r=run([[['Left column heading',11,true,100,72],['right column text that is ordinary and goes on',11,false,100,320],...body(200,9)]]);ok('heading beside another column stays',r.join()==='Left column heading',r);
r=run([1,2,3,4,5,6].map(n=>[['Day '+n,16,true,75],...body(130)]));ok('numbered headings at the top of each page',r.length===6,r);
r=run([[['Exercises',16,true,75],...body(130)],body(75),body(75),[['Exercises',16,true,75],...body(130)]]);ok('same heading at the top of two chapters',r.length===2,r);
r=run([1,2,3,4,5].map(n=>[['Garden club news',16,true,40],['Piece '+'abcde'[n-1],14,true,200],...body(230)]));ok('large page header is listed once',r.filter(t=>/^Garden/.test(t)).length===1&&r.length>=6,r);
r=run([1,2,3].map(n=>['Revenue','Costs','Profit','Cash'].flatMap((t,i)=>[[t,14,true,100+i*90],['12 340 11 200 9 870',11,false,120+i*90],['1 340 1 200 870',11,false,134+i*90]])));ok('headings above tables of figures stay on every page',r.length===12,r);
r=run([[['Scope',14,true,72],['Purpose',14,true,90],...body(130)]]);ok('two short headings under each other',r.join()==='Scope,Purpose',r);
r=run([[['A long title that needs more than',18,true,72],['One Line To Fit',18,true,93],...body(130)]]);ok('long title with capitals on the next line',r.length===1,r);
r=run([1,2,3,4].map(n=>[['Week '+n,11,true,73],...body(130)]));ok('bold, numbered first line on each page',r.length===4,r);
r=run([[['Contents',16,true,72],...'abcd'.split('').map((t,i)=>[`${i+1} Chapter name ${t}          ${i+2}`,12.5,true,100+16*i])],...'abcd'.split('').map((t,i)=>[[`${i+1} Chapter name ${t}`,12.5,true,90],...body(120,9)])]);ok('contents with page numbers on the same line',r.length===5,r);
r=run([[['1 Introduction',14,true,100],...body(130),['1.1 Scope',14,true,200],...body(230),['1.1.1 Details',12.5,true,300],...body(330),['2 End',14,true,400],...body(430)]],true);ok('levels follow the numbers over two sizes',r.join()==='01 Introduction,11.1 Scope,21.1.1 Details,02 End',r);
r=run([1,2,3,4].map(n=>[['Week '+n,11,true,40],...body(130)]));ok('numbered titles at the very top',r.length===4,r);
r=run([1,2,3,4].map(n=>[['The garden book '+n,11,true,40],['Part '+'abcd'[n-1]+' of it',16,true,95],...body(130)]));ok('page number at the end of a header',r.length===4,r);
r=run([1,2,3].map(n=>[[n+'. Clause '+'abc'[n-1],14,true,95],...[1,2,3].flatMap(k=>[[`${n}.${k} The supplier shall provide the goods in line with`,11,false,130+k*60],['the schedule and will tell the customer of any delay.',11,false,144+k*60]])]));ok('numbered paragraphs are not headings',r.length===3,r);
r=run([1,2,3].map(n=>[...[1,2].flatMap(k=>[[`${n}.${k} Heading ${'abc'[n-1]}${k}`,11,false,130+k*80],...body(155+k*80,3)])]));ok('but numbered lines by themselves are',r.length===6,r);
r=run([['Alpha','Beta','Gamma','Delta'].flatMap((t,i)=>[[t,14,true,100+i*90],['',11,false,120+i*90]]),['Alpha','Beta','Gamma','Delta'].flatMap((t,i)=>[[t,14,true,100+i*90],...body(120+i*90,3)])]);ok('long paragraphs between headings count',r.length===8,r);
for(const same of [0,1]){const t=performance.now();run([Array.from({length:40000},(_,i)=>[same?'Room':'Room '+i%977,8+i%3,i%10===0,(i*7)%780,(i*13)%600])]);const ms=performance.now()-t;ok(`40,000 labels on one page (${Math.round(ms)} ms)`,ms<700,ms)}
process.exit(bad?1:0)
