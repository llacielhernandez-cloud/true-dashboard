<script>
(function(){
var MANAGER = location.search.indexOf('tech') < 0;
var names=['Andrew Plzak','Anthony Blackburn','Jared Marshall','Natale Garofalo','Norberto Cruz Jr.','Omar Ramirez','Matt Waldschmidt','Kayla Brooks','Luis Ortega','Sam Patel','Derek Hughes','Priya Nair','Tom Becker','Ana Silva','Chris Doyle','Ben Carter','Rosa Diaz','Eli Grant','Ivy Chen','Marcus Lee'];
var CATS=['General Motors','Ford / Lincoln','Stellantis','Honda / Acura','Hyundai / Kia / Genesis','Subaru','SSM5','Toyota / Lexus','Mitsubishi','Mazda','Nissan / Infiniti','Consult 4 Nissan','BMW / Mini','Jaguar / Land Rover','Volvo','Volkswagen / Audi'];
var ST=['Yes','Yes','Yes','Yes','Working On It','Focused Training','No'];
var seed=7;function rnd(){seed=(seed*16807)%2147483647;return seed/2147483647;}
var rank=names.map(function(n,i){var s=Math.round(60+rnd()*90);var k=s*(1.6+rnd()*.8);return{tech:n,sessions:s,invoiced:Math.round(s*.86),kpi:Math.round(k*100)/100,price:k*118,avgKpi:k/s,workDays:12,avgPerDay:k*118/12};}).sort(function(a,b){return b.kpi-a.kpi;});
function report(tech,period){
  var me=rank.filter(function(x){return x.tech===tech;})[0]||{sessions:0,kpi:0};
  var trend=[];for(var d=1;d<=15;d++){if(d%7==6||d%7==0)continue;trend.push({date:'2026-12-'+(d<10?'0':'')+d,mine:Math.round((8+rnd()*12)*10)/10,sessions:5,team:11+rnd()*3});}
  var sessions=[];for(var i=0;i<40;i++)sessions.push({date:'2026-12-'+String(15-(i%14)).padStart(2,'0'),id:String(11200000-i*37),vehicle:['2024 Honda CR-V','2025 Ford F-150','2023 Toyota Camry','2026 Nissan Rogue'][i%4],scan:['Pre','Post','IVS'][i%3],adas:i%3,kpi:1+(i%4)*.5,price:180+i*3,status:i%9==0?'Not Billable':i%7==0?'Open':'Invoiced'});
  var r={me:{sessions:me.sessions,invoiced:me.invoiced,notBillable:6,workDays:12,kpi:me.kpi,avgKpi:me.avgKpi,price:me.price,avgPerDay:me.avgPerDay},
   team:{sessions:102,invoiced:88,notBillable:7,workDays:11.5,kpi:205,avgKpi:2.01,price:24000,avgPerDay:2000},techsActive:names.length,
   share:[{group:'Honda / Acura',mine:22,available:240,team:12,share:.09},{group:'Toyota / Lexus',mine:18,available:260,team:13,share:.07},{group:'Ford',mine:15,available:150,team:7.5,share:.1},{group:'Other',mine:30,available:500,team:25,share:.06}],
   ranking:JSON.parse(JSON.stringify(rank)),trend:trend,sessionsTotal:sessions.length,sessions:sessions,
   period:{name:period,start:'2026-12-01',end:'2026-12-31',latest:'2026-12-15'},tech:tech,
   hours:tech==='Andrew Plzak'?{ready:true,found:true,workday:96,eliminated:6,net:90,kpiPer8:24.1,kpiPerHour:3.01,through:'2026-12-12'}:{ready:false},revenue:MANAGER};
  if(!MANAGER){var strip=function(o){delete o.price;delete o.avgPerDay;delete o.avgPerSession;};strip(r.me);strip(r.team);r.ranking.forEach(strip);r.sessions.forEach(strip);}
  return r;}
var roster=names.slice(0,18).map(function(n){var s={};CATS.forEach(function(c){s[c]=ST[Math.floor(rnd()*ST.length)];});return{name:n,hireDate:'2025-05-05',statuses:s};});
roster[0].statuses['Ford / Lincoln']='Focused Training';
var feed=[];for(var i=0;i<40;i++){var p=roster[i%18];feed.push({at:'2026-12-'+String(15-Math.floor(i/3)).padStart(2,'0')+'T'+String(9+i%8).padStart(2,'0')+':15:00',tech:p.name,category:CATS[i%16],from:['Working On It','No','Focused Training'][i%3],to:['Yes','Focused Training','Working On It','Yes'][i%4],source:i%2?'Mentor dashboard':'Monday.com'});}
var targets=[{tech:'Jared Marshall',category:'Honda / Acura',target:'2026-12-29',agreed:'2026-12-15',status:'Open',notes:MANAGER?'Bradd spoke to technician; both agreed on Dec 29':''},{tech:'Andrew Plzak',category:'Jaguar / Land Rover',target:'2026-12-20',agreed:'2026-12-01',status:'Open',notes:''},{tech:'Omar Ramirez',category:'Volvo',target:'2026-12-10',agreed:'2026-11-20',status:'Open',notes:''}];
var api={
 mmWebInit:function(){return{techs:names.slice().sort(),periods:['Latest Imported Day','This Week','Last Week','This Month','Last Month','This Year','Last Year','All Time','Custom Range'],latest:'2026-12-15',viewer:{email:'x',manager:MANAGER},hoursReady:true,env:'PRODUCTION'};},
 mmWebReport:report,
 mmWebTrainingAll:function(){return{available:true,categories:CATS,statuses:ST,roster:roster,feed:feed,targets:targets};},
 mmWebTraining:function(tech){var p=roster.filter(function(x){return x.name.replace(' Jr.','')===tech.replace(' Jr.','');})[0];
  return{available:true,tech:tech,matched:p?p.name:'',categories:CATS,hireDate:p?p.hireDate:'',statuses:p?p.statuses:{},log:feed.filter(function(f){return p&&f.tech===p.name;}).concat(p?[{at:'2026-11-25T17:06:00',tech:p.name,category:'Ford / Lincoln',from:'Working On It',to:'Focused Training',source:'Mentor dashboard'}]:[]),
  targets:targets.filter(function(t){return p&&t.tech===p.name;}),sessionsTotal:3,sessions:p?[{date:'2026-12-11T13:46:46',log:'Focused Training',session:'11098784',vehicle:'2026 Ford Escape',make:'Ford / Lincoln',mentor:'Matt Waldschmidt',notes:MANAGER?'Post scan SI work and side radar calibration done successfully. Needed a little guidance.':''},{date:'2026-12-03T10:12:00',log:'Domestic',session:'11098001',vehicle:'2025 Chevrolet Silverado',make:'',mentor:'Kayla Brooks',notes:MANAGER?'Solid session.':''}]:[]};}
};
function runner(){var ok,fail;var o={withSuccessHandler:function(f){ok=f;return o;},withFailureHandler:function(f){fail=f;return o;}};Object.keys(api).forEach(function(k){o[k]=function(){var a=arguments;setTimeout(function(){ok(api[k].apply(null,a));},30);};});return o;}
window.google={script:{get run(){return runner();}}};
})();
</script>
