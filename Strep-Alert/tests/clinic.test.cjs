const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'../..');
const read=name=>fs.readFileSync(path.join(root,'data',name),'utf8');
function setup(){
 const context={document:{getElementById:()=>({value:''})},Intl,Date,console};
 vm.createContext(context);
 for(const file of ['map.js','silver.js','clinic.js','app.js'])vm.runInContext(fs.readFileSync(path.join(root,'bronze-dashboard',file),'utf8').replace(/\ninit\(\);\s*$/,''),context);
 return code=>vm.runInContext(code,context);
}
const run=setup();
run(`var base={visits:csv(${JSON.stringify(read('gas_visits.csv'))}),tests:csv(${JSON.stringify(read('gas_tests.csv'))}),treatment:csv(${JSON.stringify(read('gas_treatment.csv'))})};
Object.assign(state,{communities:csv(${JSON.stringify(read('communities.csv'))}),regions:csv(${JSON.stringify(read('regions.csv'))})});
var extra={outcomes:csv(${JSON.stringify(read('gas_outcomes.csv'))}),participants:csv(${JSON.stringify(read('gas_participants.csv'))}),runs:csv(${JSON.stringify(read('gas_poct_runs.csv'))})};
var hl7=clinicParseHl7(${JSON.stringify(read('gas_poct_hl7_messages.txt'))});
var visits=clinicVisits({...base,outcomes:extra.outcomes});`);

test('HL7 messages parse to the same runs as the CSV',()=>{
 const r=run(`({n:hl7.length,unique:new Set(hl7.map(m=>m.id)).size,csv:extra.runs.length,first:hl7[0]})`);
 assert.equal(r.unique,r.csv);
 assert.ok(r.n>=r.unique);
 assert.equal(r.first.device,'M1-E-26792');
 assert.equal(r.first.interpretation,'Detected');
 assert.equal(r.first.time,Date.UTC(2023,6,2,3,35,3));
});

test('feed dates use clinic local time, not UTC',()=>{
 const date=run(`clinicFeed([{id:'x',device:'D1',interpretation:'Detected',time:Date.UTC(2024,0,1,20,0,0)}],[{device_serial:'D1',clinic_name:state.communities[0].clinic_name}],state.communities,state.regions)[0].date`);
 assert.equal(date,'2024-01-02');
});

test('Poisson tail, Sunday week ends and alert cooldown',()=>{
 assert.ok(Math.abs(run('clinicPoissonSf(3,1)')-(1-Math.exp(-1)*2.5))<1e-12);
 assert.equal(run(`clinicWeekEnd('2025-12-15')`),'2025-12-21');
 assert.equal(run(`clinicWeekEnd('2025-12-21')`),'2025-12-21');
 const alerts=run(`(()=>{const days=[];for(let d='2024-01-01';days.length<200;d=dayOffset(d,1))days.push(d);const s=days.map((d,i)=>i>=120&&i<160?1:0);return clinicAlerts(days,new Map([['A',s]]));})()`);
 assert.ok(alerts.length>=1);
 for(let i=1;i<alerts.length;i++)assert.ok(run(`clinicDays('${alerts[i-1].date}','${alerts[i].date}')`)>=28);
});

test('Boab Hill impact and to-do lists match the source records',()=>{
 const r=run(`(()=>{const dob=new Map(extra.participants.map(p=>[p.participant_id,p.date_of_birth]));const me=state.communities.find(c=>c.community_id==='C001');const c=clinicOwn(visits,dob,'C001');return {today:visits.reduce((m,v)=>v.visitDate>m?v.visitDate:m,''),imp:clinicImpact(c,me.poct_start_date,3.2),todo:clinicTodo(c,'2025-12-15')};})()`);
 assert.equal(r.today,'2025-12-15');
 assert.equal(r.imp.sameDay,142);
 assert.equal(r.imp.baselineLabel,'at your clinic before PoCT');
 assert.ok(r.imp.daysNow<r.imp.daysBefore);
 assert.ok(r.todo.untreated.every(v=>v.positive&&!v.treated&&v.visitDate<'2025-12-15'));
 assert.ok(r.todo.followUp.every(v=>v.referred==='Yes'&&v.followUp!=='Yes'));
});

test('exports skip done items, escape calendar text and neutralise spreadsheet formulas',()=>{
 const plan=`[{done:false,date:'2025-12-16',category:'Treat',action:'See, then treat; now',why:'a\\nb'},{done:true,date:'2025-12-17',category:'Team',action:'Huddle',why:'x'},{done:false,date:'2025-12-18',category:'Team',action:'=HYPERLINK(1)',why:'y'}]`;
 const ics=run(`clinicIcs(${plan},'Clinic')`);
 assert.equal((ics.match(/BEGIN:VEVENT/g)||[]).length,2);
 assert.ok(ics.includes('SUMMARY:[Treat] See\\, then treat\\; now'));
 assert.ok(ics.includes('DESCRIPTION:a\\nb (Clinic)'));
 assert.ok(!ics.includes('Huddle'));
 assert.ok(run(`clinicCsv(${plan})`).includes(",'=HYPERLINK(1),"));
});
