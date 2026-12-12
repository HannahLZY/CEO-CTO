const files = { visits: '../data/gas_visits.csv', tests: '../data/gas_tests.csv', treatment: '../data/gas_treatment.csv', communities: '../data/communities.csv', regions: '../data/regions.csv', initiatives: '../data/initiatives.csv', patients: '../data/patients.csv', arf: '../data/arf_episodes.csv', prophylaxis: '../data/prophylaxis_doses.csv', adherence: '../data/adherence_summary.csv' };
const state = { activeView: 'overview', records: [], communities: [], regions: [], initiatives: [], adherence: [] };
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => new Intl.NumberFormat('en-AU').format(n);
const pct = n => n == null ? '—' : `${Math.round(n * 100)}%`;
const median = values => { const a = values.filter(Number.isFinite).sort((x,y) => x-y); return a.length ? (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)])/2 : null; };
const monthLabel = key => { const [y,m] = key.split('-').map(Number); return new Date(y,m-1,1).toLocaleDateString('en-AU',{month:'short',year:'2-digit'}); };
function csv(text) {
  const rows=[]; let row=[], cell='', quoted=false;
  for(let i=0;i<text.length;i++) { const c=text[i], next=text[i+1];
    if(c==='"' && quoted && next==='"') {cell+='"'; i++;} else if(c==='"') quoted=!quoted;
    else if(c===',' && !quoted) {row.push(cell); cell='';}
    else if((c==='\n'||c==='\r') && !quoted) {if(c==='\r'&&next==='\n')i++; row.push(cell); if(row.some(Boolean))rows.push(row); row=[]; cell='';}
    else cell+=c;
  }
  if(cell||row.length){row.push(cell);rows.push(row);} const headers=rows.shift(); return rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h.trim(),(r[i]||'').trim()])));
}
async function load(path) { const r=await fetch(path); if(!r.ok)throw Error(`Could not load ${path}`); return csv(await r.text()); }
function classification(v) { v=v.toLowerCase(); return v.includes('not detected') ? 'negative' : v.includes('detected') ? 'positive' : 'unreadable'; }
const MIN_DATE='2023-01-01', MAX_DATE='2025-12-15';
const DAY_MS=86400000;
function dayOffset(date,days) { return new Date(Date.parse(`${date}T00:00:00Z`)+days*DAY_MS).toISOString().slice(0,10); }
function dateLabel(date) { return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-AU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}); }
function periodLabel(key) { return key.length===10 ? new Date(`${key}T00:00:00Z`).toLocaleDateString('en-AU',{day:'numeric',month:'short',year:'2-digit',timeZone:'UTC'}) : monthLabel(key); }
function viewPeriod() {
 const from=$('from-date').value,to=$('to-date').value;
 const valid=/^\d{4}-\d{2}-\d{2}$/.test(from)&&/^\d{4}-\d{2}-\d{2}$/.test(to)&&from>=MIN_DATE&&to<=MAX_DATE&&from<=to;
 const days=valid?Math.round((Date.parse(to)-Date.parse(from))/DAY_MS)+1:0;
 const chosen=$('trend-interval').value;
 const grain=chosen==='auto'?(days<=62?'daily':'monthly'):chosen;
 const keys=[];
 if(valid && grain==='daily') for(let date=from;date<=to;date=dayOffset(date,1)) keys.push(date);
 else if(valid) {let [y,m]=from.slice(0,7).split('-').map(Number);while(`${y}-${String(m).padStart(2,'0')}`<=to.slice(0,7)){keys.push(`${y}-${String(m).padStart(2,'0')}`);if(++m===13){m=1;y++;}}}
 return {from,to,valid,days,grain,keys};
}
function inSelectedDates(record,period) { return period.valid && record.date>=period.from && record.date<=period.to; }
function makeRecords(data) {
 const visits=Object.fromEntries(data.visits.map(x=>[x.visit_id,x])); const communities=Object.fromEntries(data.communities.map(x=>[x.community_id,x])); const treatment=Object.fromEntries(data.treatment.map(x=>[x.visit_id,x]));
 return data.tests.map(t=>{const v=visits[t.visit_id]||{}, c=communities[v.community_id]||{}, tr=treatment[t.visit_id]||{}; const days=tr.days_to_treatment===''||tr.days_to_treatment==null?null:Number(tr.days_to_treatment); const date=t.sample_collection_date||v.visit_date||''; return {testId:t.test_id,visitId:t.visit_id,testType:t.test_type,visitDate:v.visit_date||'',treatmentDate:tr.treatment_date||'',rawDays:tr.days_to_treatment??'',turnaround:t.result_turnaround_hours,protocol:t.collected_according_to_protocol,firstValue:t.result_1,repeatValue:t.result_2_if_repeat,labValue:t.lab_culture_result,joinMissing:!v.visit_id||!c.community_id,date, month:date.slice(0,7), community:v.community_id, region:c.region_id, participant:v.participant_id, result:classification(t.result_1), days:Number.isFinite(days)&&days>=0?days:null};});
}
function makeProphylaxisRecords(data) {
 const patients=new Map(data.patients.map(p=>[p.patient_id,p]));
 return data.prophylaxis.map(dose=>{const patient=patients.get(dose.patient_id)||{};return {...dose,community:patient.community_id||'',region:patient.region_id||'',year:dose.scheduled_date.slice(0,4)};})
  .filter(dose=>/^\d{4}-\d{2}-\d{2}$/.test(dose.scheduled_date));
}
function series(records, keys) {
 const daily=keys[0]?.length===10, groups=new Map();
 records.forEach(record=>{const key=daily?record.date:record.month;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(record);});
 return keys.map(period=>{const r=groups.get(period)||[], readable=r.filter(x=>x.result!=='unreadable'), positive=readable.filter(x=>x.result==='positive'), timed=positive.filter(x=>x.days!=null);return {period, tests:r.length, readable:readable.length, positive:positive.length, people:new Set(positive.map(x=>x.participant).filter(Boolean)).size, rate:readable.length?positive.length/readable.length:null, days:median(timed.map(x=>x.days)), timed:timed.length};});
}
const BPG_BANDS=[['0%','#8c2d1c'],['1-39%','#d9734a'],['40-79%','#efc27a'],['80-100%','#4f9468']];
function makeAdherence(data) {
 const patients=new Map(data.patients.map(p=>[p.patient_id,p]));
 return data.adherence.flatMap(a=>{
  const p=patients.get(a.patient_id), scheduled=Number(a.doses_scheduled), given=Number(a.doses_given);
  if(!p||!(scheduled>0)||!Number.isFinite(given))return [];
  return [{patient:a.patient_id,year:Number(a.year),community:p.community_id,region:p.region_id,scheduled,given,met:a.met_80pct_target==='Y',band:a.delivery_band}];
 });
}
function bpgYears(period) {
 if(!period.valid)return [];
 const years=[];for(let y=Number(period.from.slice(0,4));y<=Number(period.to.slice(0,4));y++)years.push(y);return years;
}
function bpgStats(rows) {
 const met=rows.filter(r=>r.met).length, scheduled=rows.reduce((n,r)=>n+r.scheduled,0), given=rows.reduce((n,r)=>n+r.given,0);
 return {n:rows.length,met,share:rows.length?met/rows.length:null,scheduled,given,doseShare:scheduled?given/scheduled:null,none:rows.filter(r=>r.given===0).length};
}
function renderProphylaxis(kind,id,name,period) {
 const years=bpgYears(period), yearLabel=years.length>1?`${years[0]}–${years.at(-1)}`:String(years[0]??'');
 const inPlace=r=>kind==='all'||(kind==='community'?r.community===id:r.region===id);
 const place=state.adherence.filter(inPlace), doses=state.prophylaxis.filter(inPlace);
 const s=bpgStats(place.filter(r=>years.includes(r.year))), all=bpgStats(state.adherence.filter(r=>years.includes(r.year)));
 const statuses=['Given','Given Late','Missed'], annual=new Map();
 doses.forEach(dose=>{if(!statuses.includes(dose.status))return;if(!annual.has(dose.year))annual.set(dose.year,{year:dose.year,Given:0,'Given Late':0,Missed:0});annual.get(dose.year)[dose.status]++;});
 const selected=[...annual.values()].filter(row=>years.includes(Number(row.year)));
 const onTime=selected.reduce((n,r)=>n+r.Given,0), late=selected.reduce((n,r)=>n+r['Given Late'],0), total=selected.reduce((n,r)=>n+r.Given+r['Given Late']+r.Missed,0);
 $('prophylaxis-scope').textContent=years.length?`${name} · ${yearLabel} · calendar years overlapping the selected dates`:'Select a valid date range';
 $('prophylaxis-legend').innerHTML=BPG_BANDS.map(([band,color])=>`<span><i style="background:${color}"></i>${band} of injections delivered</span>`).join('');
 const card=(label,value,detail)=>`<div class="prophylaxis-stat"><span>${label}</span><strong>${value}</strong>${detail?`<small>${detail}</small>`:''}</div>`;
 $('prophylaxis-stats').innerHTML=!s.n&&!total?'<p class="check-empty">No register patients with injections scheduled in this selection.</p>':
  card('Met 80% target',pct(s.share),`${fmt(s.met)} / ${fmt(s.n)} patient-years`)+
  card('Injections given',pct(total?(onTime+late)/total:null),`${fmt(onTime)} on time + ${fmt(late)} late, of ${fmt(total)}`)+
  card('No injections all year',fmt(s.none),s.n?`${pct(s.none/s.n)} of patient-years`:'')+
  (kind==='all'?card('Patients with injections due',fmt(new Set(place.filter(r=>years.includes(r.year)).map(r=>r.patient)).size)):card('All locations · met target',pct(all.share),'Same years, for comparison'));
 $('prophylaxis-table').innerHTML=[...annual.values()].sort((a,b)=>b.year.localeCompare(a.year)).map(row=>{const n=row.Given+row['Given Late']+row.Missed,met=bpgStats(place.filter(r=>r.year===Number(row.year)));return `<tr><th scope="row">${row.year}</th><td>${fmt(n)}</td><td>${fmt(row.Given)}</td><td>${fmt(row['Given Late'])}</td><td>${fmt(row.Missed)}</td><td>${pct(n?row.Given/n:null)}</td><td>${pct(met.share)}</td></tr>`;}).join('');
 const chartYears=[];for(let y=Number(MIN_DATE.slice(0,4));y<=Number(MAX_DATE.slice(0,4));y++)chartYears.push(y);
 const W=920,L=52,R=16,T=6,row=30,gap=12,pw=W-L-R,H=T+chartYears.length*(row+gap)+20;
 const bars=chartYears.map((year,i)=>{
  const rows=place.filter(r=>r.year===year), y=T+i*(row+gap); let x=L;
  if(!rows.length)return `${svgText(L-8,y+row/2+4,year,'end')}${svgText(L+6,y+row/2+4,'No register data')}`;
  const segs=BPG_BANDS.map(([band,color])=>{const n=rows.filter(r=>r.band===band).length,w=n/rows.length*pw,out=`<rect x="${x}" y="${y}" width="${w}" height="${row}" fill="${color}"><title>${year} · ${band} delivered: ${n} of ${rows.length} patients (${pct(n/rows.length)})</title></rect>${w>34?`<text x="${x+w/2}" y="${y+row/2+4}" text-anchor="middle" style="fill:${band==='40-79%'?'#3d2a0c':'#fff'}">${pct(n/rows.length)}</text>`:''}`;x+=w;return out;}).join('');
  return `<g opacity="${years.includes(year)?1:.4}">${svgText(L-8,y+row/2+4,year,'end')}${segs}</g>`;
 }).join('');
 const axis=[0,.5,1].map(f=>svgText(L+f*pw,H-4,`${f*100}%`,f===0?'start':f===1?'end':'middle')).join('');
 $('prophylaxis-chart').innerHTML=`<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${bars}${axis}</svg>`;
}
function svgText(x,y,s,anchor='start'){return `<text x="${x}" y="${y}" text-anchor="${anchor}">${esc(s)}</text>`;}
function chart(data, target, timing=false) {
 const el=$(target); if(!data.length){el.innerHTML='<div class="empty">Choose a valid date range.</div>';return;}
 const w=920,h=timing?230:300,L=48,R=49,T=18,B=38,pw=w-L-R,ph=h-T-B; const x=i=>L+(data.length===1?pw/2:i*pw/(data.length-1));
 const max=timing?Math.max(1,...data.map(d=>d.days||0)):Math.max(1,...data.map(d=>d.tests)); const y=v=>T+ph-v/max*ph; const yp=v=>T+ph-v*ph;
 let grid=[0,.5,1].map(f=>{const yy=T+ph-f*ph;return `<line x1="${L}" x2="${w-R}" y1="${yy}" y2="${yy}" stroke="#f1e7e7"/>${svgText(L-9,yy+4,timing?`${Math.round(max*f*10)/10}d`:Math.round(max*f),'end')}${timing?'':svgText(w-R+9,yy+4,`${f*100}%`)}`;}).join('');
 const bars=timing?'':data.map((d,i)=>`<rect x="${x(i)-Math.min(15,pw/data.length*.32)}" y="${y(d.tests)}" width="${Math.min(30,pw/data.length*.64)}" height="${T+ph-y(d.tests)}" rx="2" fill="#f8c4a4"><title>${periodLabel(d.period)}: ${d.tests} tests</title></rect>`).join('');
 function line(rows, field, color){let segments=[],segment=[]; rows.forEach((d,i)=>{if(d[field]==null){if(segment.length)segments.push(segment);segment=[];}else segment.push([x(i),timing?y(d[field]):yp(d[field]),d]);});if(segment.length)segments.push(segment);return segments.map(s=>`<polyline fill="none" stroke="${color}" stroke-width="3" points="${s.map(p=>`${p[0]},${p[1]}`).join(' ')}"/>`+s.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="${color}"><title>${periodLabel(p[2].period)}: ${field==='days'?p[2].days+' days':pct(p[2].rate)}</title></circle>`).join('')).join('');}
 const labels=data.map((d,i)=>i%Math.max(1,Math.ceil(data.length/7))===0?svgText(x(i),h-10,periodLabel(d.period),i===0?'start':'middle'):'').join('');
 el.innerHTML=`<svg viewBox="0 0 ${w} ${h}" aria-hidden="true">${grid}${bars}${line(data,timing?'days':'rate',timing?'#ea580c':'#b91c1c')}${labels}</svg>`;
}
function update() {
 if(state.activeView==='silver'){renderSilver();return;}
 if(state.activeView==='clinic'){renderClinic();return;}
 if(state.outline) renderCommunityMap();
 const place=$('place-select').value, period=viewPeriod(), {from,to,keys,grain}=period; const [kind,id]=place.split(':');
 const name=$('place-select').selectedOptions[0]?.textContent||'Selected place'; const community=state.communities.find(c=>c.community_id===id); const regionId=kind==='community'?community?.region_id:kind==='region'?id:null;
 const inside=r=>inSelectedDates(r,period); const local=state.records.filter(r=>inside(r)&&(kind==='all'||(kind==='community'?r.community===id:r.region===id)));
 const d=series(local,keys), readable=local.filter(r=>r.result!=='unreadable'), positive=readable.filter(r=>r.result==='positive'), timed=positive.filter(r=>r.days!=null);
 $('place-title').textContent=`${name} · testing trend`; $('period-title').textContent=keys.length?`${grain==='daily'?'Daily':'Monthly'} · ${dateLabel(from)} – ${dateLabel(to)}`:'Select a valid date range'; $('filter-summary').textContent=keys.length?`${name} · ${dateLabel(from)} to ${dateLabel(to)}`:'Choose valid dates between 1 Jan 2023 and 15 Dec 2025.';
 const med=median(timed.map(r=>r.days));
 const windowDays=period.days>=60?30:period.days>=14?7:Math.floor(period.days/2);
 let testingSummary=`${fmt(local.length)} tests were recorded`;
 if(windowDays>0) {
  const recentStart=dayOffset(to,1-windowDays),previousStart=dayOffset(to,1-2*windowDays);
  const recent=local.filter(r=>r.date>=recentStart).length, previous=local.filter(r=>r.date>=previousStart&&r.date<recentStart).length;
  testingSummary=`Testing ${recent===previous?'was steady':recent>previous?'rose':'fell'} in the last ${windowDays} ${windowDays===1?'day':'days'}`;
 }
 const positivitySummary=readable.length ? `${pct(positive.length/readable.length)} of readable tests were positive` : 'no readable results were recorded';
 const treatmentSummary=med==null ? 'treatment timing was unavailable' : `median recorded treatment time was ${med} ${med===1?'day':'days'}`;
 $('map-title').textContent=!keys.length ? 'Select a valid date range.' : local.length ? `${name}: ${testingSummary.charAt(0).toLowerCase()+testingSummary.slice(1)}; ${positivitySummary}, and ${treatmentSummary}.` : `${name}: no tests were recorded in this period.`;
 $('data-table-label').textContent=grain==='daily'?'Daily data':'Monthly data';
 $('period-column').textContent=grain==='daily'?'Date':'Month';
 $('trend-chart').setAttribute('aria-label',`${grain==='daily'?'Daily':'Monthly'} test count and positive test share`);
 chart(d,'trend-chart');chart(d,'treatment-chart',true);
 $('monthly-table').innerHTML=d.map((x,i)=>`<tr><th scope="row">${periodLabel(x.period)}</th><td>${x.tests}</td><td>${x.positive} / ${x.readable}</td><td>${pct(x.rate)}</td><td>${x.days==null?'—':`${x.days} days`}</td><td>${x.timed}</td></tr>`).join('');
 const initiatives=state.initiatives.filter(a=>period.valid && (!regionId||a.region_ids.split(';').includes(regionId)) && a.start_date<=to && (!a.end_date||a.end_date>=from));
 renderProphylaxis(kind,id,name,period);
 $('activities').innerHTML=initiatives.length?`<ul class="activity-list">${initiatives.map(a=>`<li><strong>${esc(a.name)}</strong><span>${esc(a.type)} · ${esc(a.start_date)} to ${a.end_date?esc(a.end_date):'ongoing'}</span></li>`).join('')}</ul>`:'<p class="no-activity">No activities recorded.</p>';
}
async function init(){try{const entries=await Promise.all(Object.entries(files).map(async ([k,v])=>[k,await load(v)]));const data=Object.fromEntries(entries); const outlineResponse=await fetch('australia.geojson'); if(!outlineResponse.ok)throw Error('Could not load the map outline'); state.outline=await outlineResponse.json(); Object.assign(state,{communities:data.communities,regions:data.regions,initiatives:data.initiatives,records:makeRecords(data),prophylaxis:makeProphylaxisRecords(data),adherence:makeAdherence(data)});const select=$('place-select'); select.add(new Option('All locations','all:all')); for(const [label,rows,key,name] of [['Communities',state.communities,'community_id','community_name'],['Regions',state.regions,'region_id','health_region']]){const g=document.createElement('optgroup');g.label=label;rows.slice().sort((a,b)=>a[name].localeCompare(b[name])).forEach(r=>g.append(new Option(r[name],`${key==='community_id'?'community':'region'}:${r[key]}`)));select.append(g);}select.value='community:C001'; ['place-select','from-date','to-date','trend-interval'].forEach(id=>$(id).addEventListener('change',update));$('reset-button').addEventListener('click',()=>{select.value='community:C001';$('from-date').value='2025-01-01';$('to-date').value=MAX_DATE; $('trend-interval').value='auto'; mapUi.miniMetric='tests'; mapUi.colour='positivity'; Object.assign(mapView,{x:0,y:0,width:1000,height:840}); update();});prepareSilverData(data); prepareClinicData(data); setupCommunityMap(); setupSilver(); setupClinic(); $('dashboard').hidden=false;update();}catch(e){$('error').hidden=false;$('error').textContent=`Could not load the data. Start a local server from the repository root and refresh. ${e.message}`;console.error(e);}}
init();
