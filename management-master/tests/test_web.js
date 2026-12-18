const fs=require('fs'),vm=require('vm'),assert=require('assert');
const ctx={Logger:{log(){}},console};vm.createContext(ctx);
for(const f of ['../apps-script/MM_Web.gs','../apps-script/MM_Training.gs']) vm.runInContext(fs.readFileSync(f,'utf8').replace(/^const /gm,'var '),ctx);
// revenue strip
const r={me:{price:5,kpi:1,avgPerDay:2},team:{price:3,avgPerSession:1},ranking:[{tech:'a',price:9,kpi:2}],sessions:[{price:1,id:'x'}]};
const o=ctx.mmWebNoRevenue_(r);
assert(!JSON.stringify(o).match(/price|avgPer/),'money left: '+JSON.stringify(o));
assert.equal(o.revenue,false);
// hours
const h=ctx.mmWebHoursSum_([['k','2026-12-01','2026-12-01','Worked',8],['k','2026-12-02','2026-12-02','Mentor',2],['k','2026-12-02','2026-12-02','Worked',8],['k','2026-12-03','2026-12-03','Not Worked',8],['k','2026-11-30','2026-11-30','Worked',8]],'2026-12-01','2026-12-31',28);
assert.deepEqual([h.workday,h.eliminated,h.net,h.kpiPer8,h.through],[16,2,14,16,'2026-12-03']);
// training parse with real header rows
const roster=[["Technician","Hire Date","General Motors","Ford / Lincoln","Stellantis","Honda / Acura","Hyundai / Kia / Genesis","Subaru","SSM5","Toyota / Lexus","Mitsubishi","Mazda","Nissan / Infiniti","Consult 4 Nissan","BMW / Mini","Jaguar / Land Rover","Volvo","Volkswagen / Audi","Monday Item ID"],["Andrew Plzak","2025-05-05","Yes","Focused Training","Yes","Yes","Yes","Yes","No","Yes","Yes","Yes","Yes","Yes","Yes","Working On It","Working On It","Yes","9078926753"],["Norberto Cruz Jr.","2025-08-12","Yes"],["Darnell Taylor Sr","2024-01-01"],["Darnell Taylor Jr","2024-01-01"]];
const log=[['Changed At','Technician','Category','From','To','Source','Logged At'],['12/15/2026 1:05:00 PM','Andrew Plzak','Ford / Lincoln','Working On It','Focused Training','Dashboard','12/15/2026 1:06:00 PM'],['2026-12-10 09:00','Andrew Plzak','GM','No','Yes','Monday','']];
const tg=[["Technician","Category","Target Date","Agreed On","Set By","Notes","Status","Completed On","Last Updated"],["Andrew Plzak","Volvo","2026-12-29","2026-12-15","x@y","n","Open","",""]];
const ft=[["Date:","Session #","Vehicle","Scan By:","Attendance ","Notes:","Vehicle Make"],[],["10/23/2026 01:46:46 PM","11098784","2026 Nissan Rogue (5N1BT3BA9TC749868)","@Matt Waldschmidt","@Norberto Cruz Jr.","Post scan","Nissan / Infiniti"]];
const d=ctx.mmTrParse_(roster,log,tg,{'Focused Training':ft});
assert.equal(d.roster[0].statuses['Ford / Lincoln'],'Focused Training');
assert.equal(d.log[0].at,'2026-12-15T13:05:00'); assert.equal(d.log[0].to,'Focused Training');
assert.equal(d.sessions[0].vehicle,'2026 Nissan Rogue'); assert.deepEqual(d.sessions[0].attendees,['Norberto Cruz Jr.']); assert.equal(d.sessions[0].mentor,'Matt Waldschmidt');
assert.equal(d.sessions[0].date,'2026-10-23T13:46:46');
const m=ctx.mmTrMatcher_(d.roster.map(x=>x.name));
assert.equal(m('Norberto Cruz'),'Norberto Cruz Jr.'); assert.equal(m('andrew plzak (aplzak)'),'Andrew Plzak');
assert.equal(m('Darnell Taylor'),''); assert.equal(m('Darnell Taylor (dtaylor2)'),''); assert.equal(m('Andrew'),'Andrew Plzak'); assert.equal(m('Nobody Here'),'');
console.log('web tests pass');
