const fs=require('fs'),vm=require('vm'),assert=require('assert');
const ctx={console,Logger:{log(){}},MM:{HIVE:{TIME_BUDGET_MS:1}},MimeType:{}};vm.createContext(ctx);
vm.runInContext(fs.readFileSync('../apps-script/MM_Metrics.gs','utf8')+';this.MM_MET=MM_MET;',ctx);
const C=ctx;let n=0;const t=(name,f)=>{f();n++;console.log('ok',name)};
const techs=[{key:'andrew.plzak',username:'andrew.plzak',name:'Andrew Plzak'},{key:'norberto.cruzjr',username:'norberto.cruzjr',name:'Norberto Cruz Jr'},
 {key:'darnell.taylor',username:'darnell.taylor',name:'Darnell Taylor Sr'},{key:'darnell.taylor1',username:'darnell.taylor1',name:'Darnell Taylor Jr'},{key:'o.ramirez',username:'o.ramirez',name:'Omar Ramirez'}];
const R=C.mmMetNameResolver_(techs,{});
t('names',()=>{
 assert.equal(R('Plzak, Andrew').key,'andrew.plzak'); assert.equal(R('Andrew J. Plzak (10234)').key,'andrew.plzak');
 assert.equal(R('Cruz, Norberto Jr.').key,'norberto.cruzjr'); assert.equal(R('o.ramirez').key,'o.ramirez');
 assert.equal(R('Darnell Taylor'),null,'ambiguous Sr/Jr must not guess');
 const R2=C.mmMetNameResolver_(techs,{'darnell taylor':'darnell.taylor1'}); assert.equal(R2('Taylor, Darnell').key,'darnell.taylor1');
 assert.equal(R('Someone Else'),null);});
t('dates/hours',()=>{assert.equal(C.mmMetIso_('10/3/2026'),'2026-10-03');assert.equal(C.mmMetIso_('10/3/26'),'2026-10-03');
 assert.equal(C.mmMetIso_('2026-10-03T00:00'),'2026-10-03');assert.equal(C.mmMetIso_(new Date(2026,9,3)),'2026-10-03');assert.equal(C.mmMetIso_('46298'),'2026-10-03');
 assert.equal(C.mmMetHours_('8:30'),8.5);assert.equal(C.mmMetHours_('1,234.5'),1234.5);assert.ok(isNaN(C.mmMetHours_('')));});
t('types',()=>{assert.equal(C.mmMetType_(''),'Worked');assert.equal(C.mmMetType_('Regular Hours'),'Worked');assert.equal(C.mmMetType_('Mentor Time'),'Mentor');
 assert.equal(C.mmMetType_('Trouble Car'),'Trouble Car');assert.equal(C.mmMetType_('I-CAR Class'),'I-Car Training');assert.equal(C.mmMetType_('PTO'),'Not Worked');assert.equal(C.mmMetType_('Holiday'),'Not Worked');});
t('daily export with title rows + types',()=>{
 const tab=[['Time Report'],['Run 11/25/2026'],['Worker','Date','Time Type','Reported Hours'],
  ['Plzak, Andrew','10/01/2026','Regular','8'],['Plzak, Andrew','10/02/2026','Mentor Time','2'],['Plzak, Andrew','10/02/2026','Regular','6'],
  ['Plzak, Andrew','10/03/2026','PTO','8'],['Ramirez, Omar','10/01/2026','Regular','7:30'],['Mystery Person','10/01/2026','Regular','8'],['Total','','','39.5']];
 const p=C.mmMetParseWorkday_(tab,R);
 assert.equal(p.rows.length,5);assert.equal(p.minDate,'2026-10-01');assert.equal(p.maxDate,'2026-10-03');
 assert.equal(p.unmatched['Mystery Person'],8);assert.equal(p.byType.Worked,21.5);assert.equal(p.byType.Mentor,2);assert.equal(p.byType['Not Worked'],8);
 const rows=C.mmMetDailyRows_({'2026-10-01':300,'2026-10-02':200},p.rows.filter(r=>r[0]==='andrew.plzak'),{'2026-09':1.08});
 assert.deepEqual(JSON.parse(JSON.stringify(rows)),[['2026-10-01',300,1.08,324,8,0],['2026-10-02',200,1.08,216,6,2]]);});
t('totals-only export needs period',()=>{
 const tab=[['Employee Name','Total Hours'],['Andrew Plzak','169.03'],['Omar Ramirez','152.2']];
 assert.throws(()=>C.mmMetParseWorkday_(tab,R),/NEEDS_PERIOD/);
 const p=C.mmMetParseWorkday_(tab,R,{start:'2026-10-01',end:'2026-10-31'});
 assert.equal(p.rows[0][1],'2026-10-01');assert.equal(p.rows[0][2],'2026-10-31');assert.equal(p.rows[0][4],169.03);});
t('factor fallback',()=>{const f={'2026-07':1.09,'2026-10':1.075};
 assert.equal(C.mmMetFactorFor_(f,'2026-10'),1.075);assert.equal(C.mmMetFactorFor_(f,'2026-11'),1.075);assert.equal(C.mmMetFactorFor_(f,'2026-08'),1.09);assert.equal(C.mmMetFactorFor_(f,'2026-01'),1.08);});
t('block layout',()=>{const b=C.mmMetBlock_();assert.equal(b.rows.length,C.MM_MET.BLOCK.last-C.MM_MET.BLOCK.first+1);
 const lab=b.rows.map(r=>r[0]);assert.equal(lab[1],'Workday Hours');assert.equal(lab[4],'Est. Net Sales');
 b.rows.slice(1).forEach(r=>{const f=r[1];let d=0;for(const ch of f){if(ch==='(')d++;if(ch===')')d--;assert.ok(d>=0)}assert.equal(d,0,'parens '+r[0]);assert.equal((f.match(/"/g)||[]).length%2,0);});});
console.log(n,'tests passed');
