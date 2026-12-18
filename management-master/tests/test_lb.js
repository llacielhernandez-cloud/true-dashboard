const fs=require('fs'),vm=require('vm'),assert=require('assert');
const ctx={console,MM:{MAKE_SHARE:{MAX_TECHS:80}}};vm.createContext(ctx);
const src=fs.readFileSync('../apps-script/MM_MakeShare.gs','utf8');
const colLetter=src.match(/function mmColLetter_[\s\S]*?\n}/)[0];
vm.runInContext(colLetter+'\n'+fs.readFileSync('../apps-script/MM_Leaderboard.gs','utf8')+';this.MM_LB=MM_LB;',ctx);
for(const f of ['MM_MakeShare.gs','MM_Leaderboard.gs','MM_Metrics.gs','MM_Triggers.gs']) new Function(fs.readFileSync('../apps-script/'+f,'utf8'));
console.log('ok syntax (4 files)');
const C=ctx.mmLbCols_(); assert.equal(C.sessFirst,'B');assert.equal(C.sessLast,'CC');assert.equal(C.kpiFirst,'CD');assert.equal(C.kpiLast,'FE');assert.equal(C.viewer,'FF');
console.log('ok columns',JSON.stringify(C));
// 14 techs, 2 days
const keys=[...Array(14)].map((_,i)=>'t'+String(i).padStart(2,'0'));const names={};keys.forEach((k,i)=>names[k]='Tech '+i);
const byDate={'2026-11-02':{s:keys.map((_,i)=>i+1),k:keys.map((_,i)=>(i+1)*1.333)},'2026-11-03':{s:keys.map(()=>1),k:keys.map(()=>1)}};
const T=ctx.mmLbTable_({keys,names,byDate});
assert.equal(T.length,3);assert.equal(T[0].length,161);assert.equal(T[0][1],'Tech 0');assert.equal(T[0][81],'Tech 0');assert.equal(T[0][15],'');
assert.equal(T[1][1],1);assert.equal(T[1][81],1.33);assert.equal(T[1][14],14);
console.log('ok data table: header + 2 dates, 161 columns, KPI rounded');
// formula well-formedness
const F=ctx.mmLbFormulas_();
for(const [k,f] of Object.entries({list:F.list,summary:F.summary})){let d=0,q=0;for(const ch of f){if(ch==='"')q^=1;if(q)continue;if(ch==='(')d++;if(ch===')')d--;assert.ok(d>=0,k)}assert.equal(d,0,k+' parens');assert.equal(q,0,k+' quotes');}
assert.ok(F.list.includes("'Leaderboard Data'!B2:CC"));assert.ok(F.list.includes("'Leaderboard Data'!CD2:FE"));assert.ok(F.list.includes("'Leaderboard Data'!FF2"));
console.log('ok formulas balanced\n  J5 =',F.list.slice(0,140)+'…');
// JS model of the formula's ranking
function board(T,viewer,from,to){const h=T[0];const tot={};
 for(const r of T.slice(1)){if(r[0]<from||r[0]>to)continue;for(let i=1;i<=80;i++){if(!h[i])continue;tot[h[i]]=tot[h[i]]||{s:0,k:0};tot[h[i]].s+=r[i];tot[h[i]].k+=r[80+i];}}
 const srt=Object.entries(tot).filter(([,v])=>v.s>0).map(([n,v])=>[n,v.s,Math.round(v.k*100)/100]).sort((a,b)=>b[2]-a[2]||b[1]-a[1]||a[0].localeCompare(b[0]));
 const full=srt.map((r,i)=>[i+1,...r]);const pos=full.findIndex(r=>r[1]===viewer)+1;
 return pos>10?[...full.slice(0,10),['…','','',''],full[pos-1]]:full.slice(0,10);}
const below=board(T,'Tech 0','2026-11-01','2026-11-30');
assert.equal(below.length,12);assert.deepEqual(below[11],[14,'Tech 0',2,2.33]);assert.equal(below[0][1],'Tech 13');
console.log('ok viewer ranked 14 -> top 10 + "…" + own row');
const inside=board(T,'Tech 12','2026-11-01','2026-11-30');assert.equal(inside.length,10);assert.equal(inside[1][1],'Tech 12');
console.log('ok viewer ranked 2 -> just the top 10 (row highlighted)');
const oneDay=board(T,'Tech 0','2026-11-03','2026-11-03');assert.equal(oneDay[0][1],'Tech 0');
console.log('ok tie on KPI and sessions -> alphabetical, so the order never jumps around');
console.table(below.map(r=>({Rank:r[0],Technician:r[1],Sessions:r[2],KPI:r[3]})));
