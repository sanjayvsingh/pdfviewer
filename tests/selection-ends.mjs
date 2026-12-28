// Where the handles of a selection go.
import {ends} from '../app/select-text.js';
const L=(dir,across)=>({start:0,end:3,dir,across}),B={0:[10,5,20,15,20,5,30,15,30,5,40,15],2:[30,5,40,15,20,5,30,15,10,5,20,15],1:[5,10,15,20,5,20,15,30,5,30,15,40],3:[5,30,15,40,5,20,15,30,5,10,15,20]};let bad=0;
for(const [d,want] of [[0,[10,40,15,15]],[2,[40,10,15,15]],[1,[10,10,10,40]],[3,[10,10,40,10]]]){const [a,b]=ends({boxes:B[d],lines:[L(d,[5,15])]},0,3),g=[a.x,b.x,a.y,b.y];if(g.join()!==want.join()){bad++;console.log('FAIL',d,g,want)}}
if(ends({boxes:B[0],lines:[L(0,[5,15])]},3,9)!==null){bad++;console.log('FAIL empty')}console.log(bad?'bad':'PASS ends');
