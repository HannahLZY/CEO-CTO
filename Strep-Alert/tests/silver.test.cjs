const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'../..');
const raw=Object.fromEntries(['gas_visits','gas_tests','gas_treatment','communities','regions','patients','arf_episodes','initiatives'].map(name=>[name,fs.readFileSync(path.join(root,'data',name+'.csv'),'utf8')]));
function setup(){
 const inputs={'place-select':{value:'all:all'},'from-date':{value:'2025-01-10'},'to-date':{value:'2025-01-20'},'trend-interval':{value:'auto'}};
 const context={document:{getElementById:id=>inputs[id]},Intl,Date,console,raw};vm.createContext(context);
 for(const file of ['map.js','silver.js','app.js'])vm.runInContext(fs.readFileSync(path.join(root,'bronze-dashboard',file),'utf8').replace(/\ninit\(\);\s*$/,''),context);
 vm.runInContext("var data={visits:csv(raw.gas_visits),tests:csv(raw.gas_tests),treatment:csv(raw.gas_treatment),communities:csv(raw.communities),regions:csv(raw.regions),patients:csv(raw.patients),arf:csv(raw.arf_episodes),initiatives:csv(raw.initiatives)};Object.assign(state,{communities:data.communities,regions:data.regions,records:makeRecords(data)});prepareSilverData(data);",context);
 return {context,inputs,run:code=>vm.runInContext(code,context)};
}
test('actual rollout uses fixed same-calendar windows and excludes controls enabled during the ARF lag window',()=>{
 const {run}=setup();const e=run("silverEvent(state.communities.find(c=>c.community_id==='C001'),90,'2025-12-15')");
 assert.equal(e.before.from,'2023-05-03');assert.equal(e.before.to,'2023-07-31');assert.equal(e.after.to,'2023-10-29');assert.equal(e.arfAfter.from,'2023-09-12');assert.equal(e.arfAfter.to,'2023-12-10');
 assert.deepEqual(Array.from(e.controls,c=>c.community_id),['C002','C003']);assert.deepEqual(Array.from(e.arfControls,c=>c.community_id),['C003']);assert.equal(e.tier,'Same region');
});
test('source-checked treatment medians, denominators and ARF rates',()=>{
 const {run}=setup();const e=run("silverEvent(state.communities.find(c=>c.community_id==='C001'),90,'2025-12-15')");
 assert.deepEqual(['t0','t1','c0','c1'].map(k=>e.treatment[k].value),[4,0,4,4]);
 assert.deepEqual(['t0','t1','c0','c1'].map(k=>e.treatment[k].timed),[17,14,39,37]);
 assert.deepEqual(['t0','t1','c0','c1'].map(k=>e.arf[k].count),[6,8,5,6]);
 assert.equal(e.arf.t0.value,6/15253*1000);assert.equal(e.arf.c0.value,5/13750*1000);
 const a=run("silverAggregate([silverEvent(state.communities.find(c=>c.community_id==='C001'),90,'2025-12-15')],'treatment')");assert.equal(a.difference,-4);
});
test('not-yet-enabled controls remain untreated through each applicable endpoint',()=>{
 const {run}=setup();const events=run("state.communities.filter(c=>c.in_gas_trial==='Yes'&&c.poct_start_date).map(c=>silverEvent(c,90,'2025-12-15'))");
 assert.equal(events.length,38);
 for(const e of events)for(const c of e.arfControls)assert(!c.poct_start_date||c.poct_start_date>e.arfAfter.to);
 for(const e of events)for(const c of e.controls){assert.equal(c.in_gas_trial,'Yes');assert.notEqual(c.community_id,e.community.community_id);assert(!c.poct_start_date||c.poct_start_date>e.after.to);}
});
test('incomplete testing and ARF windows are not presented as complete',()=>{
 const {run}=setup();let e=run("silverEvent(state.communities.find(c=>c.community_id==='C001'),90,'2023-08-15')");assert.equal(e.status,'Incomplete testing window');assert.equal(e.treatment,null);assert.equal(e.arf,null);
 e=run("silverEvent(state.communities.find(c=>c.community_id==='C001'),90,'2023-11-01')");assert(e.treatment);assert.equal(e.arf,null);
 const later=run("silverEvent(state.communities.find(c=>c.community_id==='C001'),90,'2025-12-15')");assert.equal(e.treatment.c0.value,later.treatment.c0.value);assert.equal(e.treatment.c1.value,later.treatment.c1.value);
});
test('aggregation uses paired complete cells, equal rollout weights, and genuine zeroes',()=>{
 const {run,context}=setup();context.fixture=[
  {treatment:{t0:{value:4},t1:{value:0},c0:{value:2},c1:{value:1}}},
  {treatment:{t0:{value:3},t1:{value:1},c0:{value:3},c1:{value:2}}},
  {treatment:{t0:{value:100},t1:{value:null},c0:{value:100},c1:{value:100}}}
 ];const a=run("silverAggregate(fixture,'treatment')");assert.equal(a.events.length,2);assert.equal(a.t0,3.5);assert.equal(a.t1,.5);assert.equal(a.difference,-2);
});
test('ARF includes definite/probable episodes only and does not count duplicate episodes twice',()=>{
 const {run,context}=setup();context.fixture={patients:[{patient_id:'P',community_id:'C001'}],arf:[
 {episode_id:'E1',patient_id:'P',onset_date:'2025-01-01',diagnosis_certainty:'Definite'},
 {episode_id:'E1',patient_id:'P',onset_date:'2025-01-01',diagnosis_certainty:'Definite'},
 {episode_id:'E2',patient_id:'P',onset_date:'2025-01-02',diagnosis_certainty:'Probable'},
 {episode_id:'E3',patient_id:'P',onset_date:'2025-01-03',diagnosis_certainty:'Possible'},
 {episode_id:'E4',patient_id:'unknown',onset_date:'2025-01-03',diagnosis_certainty:'Definite'}
 ]};run('prepareSilverData(fixture)');assert.equal(run('state.silver.arf.length'),2);assert.equal(run('state.silver.arfUnassigned'),1);
});
test('quiet checks reproduce source-checked historical flags without ranking',()=>{
 const {run}=setup();const q=run("silverQuiet(state.communities,'2025-06-30').filter(q=>q.flag)");
 assert.deepEqual(Array.from(q,r=>r.community.community_name),['Paperbark Point','Red Gum Beach']);assert.equal(q[0].recent,1);assert.equal(q[0].expected,5.5);assert.equal(q[1].recent,0);
 assert.equal(run("silverQuiet(state.communities,'2025-12-15').filter(q=>q.flag).length"),0);
});
test('non-program communities and incomplete/low baselines do not produce quiet flags',()=>{
 const {run}=setup();assert.equal(run("silverQuiet(state.communities,'2025-12-15').length"),43);
 assert.equal(run("silverQuiet(state.communities,'2023-01-15').filter(q=>q.flag).length"),0);
 assert.equal(run("silverQuiet(state.communities.filter(c=>c.in_gas_trial==='No'),'2025-12-15').length"),0);
});
test('quality checks distinguish resolved repeats, missing timing, protocol deviations and duplicate tests',()=>{
 const {run,context}=setup();const base={testId:'A',visitId:'V',community:'C001',region:'R01',date:'2025-01-10',visitDate:'2025-01-10',month:'2025-01',result:'unreadable',firstValue:'Assay Invalid. Repeat Assay.',repeatValue:'Strep A not detected',labValue:'',rawDays:'',days:null,treatmentDate:'',protocol:'Yes',turnaround:'1',testType:'Laboratory culture',joinMissing:false};
 context.fixture=[base,{...base,testId:'B',repeatValue:''},{...base,testId:'C',result:'positive',firstValue:'Strep A detected',repeatValue:'',protocol:'No'},{...base,testId:'D',rawDays:'-1',days:null,treatmentDate:'2025-01-09'},{...base,testId:'dupe'},{...base,testId:'dupe'}];
 run('state.records=fixture;prepareSilverData(data)');const q=run("silverQuality(state.communities.filter(c=>c.community_id==='C001'),'2025-01-20')");const count=k=>q.checks.find(c=>c.key===k).rows.length;
 assert.equal(count('unresolved'),1);assert.equal(count('timing'),1);assert.equal(count('protocol'),1);assert.equal(count('invalidTiming'),1);assert.equal(count('joins'),2);assert.equal(run('state.silver.safe.length'),4);
});
test('future treatment records, inconsistent dates and invalid calendar dates are excluded from usable timing',()=>{
 const {run,context}=setup();context.r={visitDate:'2025-01-01',treatmentDate:'2025-01-03',days:2};assert.equal(run("silverTimingValid(r,'2025-01-02')"),false);assert.equal(run("silverTimingValid(r,'2025-01-03')"),true);
 context.r.days=1;assert.equal(run("silverTimingValid(r,'2025-01-03')"),false);assert.equal(run("silverDayValid('2025-02-30')"),false);assert.equal(run("silverDayValid('2024-02-29')"),true);
});
test('daily overview retains inclusive exact-date filtering and empty days',()=>{
 const {run}=setup();const result=run("(()=>{const p=viewPeriod(),r=state.records.filter(x=>inSelectedDates(x,p)&&x.community==='C001');return {n:r.length,s:series(r,p.keys)}})()");assert.equal(result.n,7);assert.equal(result.s.length,11);assert.equal(result.s[0].period,'2025-01-10');assert.equal(result.s.at(-1).period,'2025-01-20');assert.equal(result.s.reduce((n,d)=>n+d.tests,0),7);
});

test('invalid or missing sample dates remain auditable while excluded from comparison cohorts',()=>{
 const {run,context}=setup();context.fixture={...run('state.records[0]'),testId:'UNDATED',date:'',month:''};
 run('state.records=[fixture];prepareSilverData(data)');assert.equal(run('state.silver.safe.length'),0);
 const q=run("silverQuality(state.communities,'2025-12-15')");assert.equal(q.checks.find(c=>c.key==='invalidDate').rows.length,1);assert.equal(q.affected,1);
});
