/* Descriptive rollout comparisons and operational data checks. No causal model or community score. */
const SILVER_LAG_DAYS = 42;
const SILVER_QUIET_DAYS = 14;
const SILVER_BASELINE_DAYS = 84;
const silverMean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
const silverNumber = value => value == null ? '—' : Number(value.toFixed(2)).toLocaleString('en-AU');
function silverDayValid(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value||'')) return false;
  try { return dayOffset(value,0)===value; } catch { return false; }
}
function silverRange(date,from,to) { return date>=from && date<=to; }
function silverTimingValid(record,asof) {
  return record.days!=null && silverDayValid(record.visitDate) && silverDayValid(record.treatmentDate) && record.treatmentDate<=asof && Math.round((Date.parse(record.treatmentDate)-Date.parse(record.visitDate))/DAY_MS)===record.days;
}
function prepareSilverData(data) {
  const counts=new Map(); state.records.forEach(r=>counts.set(r.testId,(counts.get(r.testId)||0)+1));
  const communityIds=new Set(state.communities.map(c=>c.community_id));
  const patients=new Map(data.patients.map(p=>[p.patient_id,p]));
  const episodes=new Set(); let arfUnassigned=0;
  const arf=[];
  data.arf.forEach(row=>{
    const patient=patients.get(row.patient_id);
    if (!patient || !communityIds.has(patient.community_id)) { arfUnassigned++; return; }
    if (!['Definite','Probable'].includes(row.diagnosis_certainty) || !silverDayValid(row.onset_date) || episodes.has(row.episode_id)) return;
    episodes.add(row.episode_id);
    arf.push({date:row.onset_date,community:patient.community_id,episode:row.episode_id});
  });
  const safe=state.records.filter(r=>r.testId && counts.get(r.testId)===1 && !r.joinMissing && communityIds.has(r.community) && silverDayValid(r.date));
  const byCommunity=new Map(state.communities.map(c=>[c.community_id,[]]));
  safe.forEach(r=>byCommunity.get(r.community).push(r));
  state.silver={safe,byCommunity,counts,arf,arfUnassigned};
}
function silverTimeCell(ids,from,to,asof) {
  const rows=ids.flatMap(id=>state.silver.byCommunity.get(id)||[]).filter(r=>silverRange(r.date,from,to));
  const positives=rows.filter(r=>r.result==='positive');
  const timed=positives.filter(r=>silverTimingValid(r,asof));
  return {value:median(timed.map(r=>r.days)),timed:timed.length,positives:positives.length,tests:rows.length};
}
function silverArfCell(communities,from,to) {
  const ids=new Set(communities.map(c=>c.community_id));
  const population=communities.reduce((n,c)=>n+Number(c.population),0);
  const validPopulation=communities.every(c=>Number.isFinite(Number(c.population))&&Number(c.population)>0);
  const count=state.silver.arf.filter(r=>ids.has(r.community)&&silverRange(r.date,from,to)).length;
  return {value:validPopulation&&population>0?count/population*1000:null,count,population};
}
function silverEvent(community,windowDays,asof) {
  const rollout=community.poct_start_date;
  const before={from:dayOffset(rollout,-windowDays),to:dayOffset(rollout,-1)};
  const after={from:rollout,to:dayOffset(rollout,windowDays-1)};
  const arfAfter={from:dayOffset(rollout,SILVER_LAG_DAYS),to:dayOffset(rollout,SILVER_LAG_DAYS+windowDays-1)};
  const event={community,rollout,before,after,arfAfter,controls:[],arfControls:[],tier:'',arfTier:'',treatment:null,arf:null,status:''};
  if (before.from<MIN_DATE || after.to>asof) {event.status=rollout>asof?'Not enabled by review date':'Incomplete testing window';return event;}
  const arfComplete=arfAfter.to<=asof;
  const jurisdiction=state.regions.find(r=>r.region_id===community.region_id)?.jurisdiction;
  function chooseControls(horizon) {
    const candidates=state.communities.filter(c=>c.in_gas_trial==='Yes' && c.community_id!==community.community_id && (!c.poct_start_date||c.poct_start_date>horizon) &&
      (state.silver.byCommunity.get(c.community_id)||[]).some(r=>silverRange(r.date,before.from,before.to)) &&
      (state.silver.byCommunity.get(c.community_id)||[]).some(r=>silverRange(r.date,after.from,after.to)));
    const sameRegion=candidates.filter(c=>c.region_id===community.region_id);
    const sameJurisdiction=candidates.filter(c=>state.regions.find(r=>r.region_id===c.region_id)?.jurisdiction===jurisdiction);
    return {communities:sameRegion.length?sameRegion:sameJurisdiction.length?sameJurisdiction:candidates,tier:sameRegion.length?'Same region':sameJurisdiction.length?'Same state / territory':'Across program regions'};
  }
  const treatmentControls=chooseControls(after.to);
  event.controls=treatmentControls.communities;event.tier=treatmentControls.tier;
  if(arfComplete){const arfControls=chooseControls(arfAfter.to);event.arfControls=arfControls.communities;event.arfTier=arfControls.tier;}
  if (!event.controls.length) {event.status='No not-yet-enabled comparison';return event;}
  const controlIds=event.controls.map(c=>c.community_id);
  event.treatment={
    t0:silverTimeCell([community.community_id],before.from,before.to,asof),
    t1:silverTimeCell([community.community_id],after.from,after.to,asof),
    c0:silverTimeCell(controlIds,before.from,before.to,asof),
    c1:silverTimeCell(controlIds,after.from,after.to,asof)
  };
  if (arfComplete && event.arfControls.length) event.arf={
    t0:silverArfCell([community],before.from,before.to),
    t1:silverArfCell([community],arfAfter.from,arfAfter.to),
    c0:silverArfCell(event.arfControls,before.from,before.to),
    c1:silverArfCell(event.arfControls,arfAfter.from,arfAfter.to)
  };
  event.status='Complete';
  return event;
}
function silverAggregate(events,key) {
  const eligible=events.filter(e=>e[key]&&['t0','t1','c0','c1'].every(k=>Number.isFinite(e[key][k].value)));
  if(!eligible.length)return null;
  const cells=Object.fromEntries(['t0','t1','c0','c1'].map(k=>[k,silverMean(eligible.map(e=>e[key][k].value))]));
  const changeHere=cells.t1-cells.t0,changeControl=cells.c1-cells.c0;
  return {...cells,changeHere,changeControl,difference:changeHere-changeControl,events:eligible};
}
function silverQuiet(communities,asof) {
  const recentFrom=dayOffset(asof,1-SILVER_QUIET_DAYS), baselineFrom=dayOffset(recentFrom,-SILVER_BASELINE_DAYS);
  return communities.filter(c=>c.in_gas_trial==='Yes').map(c=>{
    const rows=(state.silver.byCommunity.get(c.community_id)||[]).filter(r=>r.date<=asof);
    const recent=rows.filter(r=>r.date>=recentFrom).length;
    const baseline=rows.filter(r=>r.date>=baselineFrom&&r.date<recentFrom).length;
    const expected=baseline*SILVER_QUIET_DAYS/SILVER_BASELINE_DAYS;
    const enough=baselineFrom>=MIN_DATE&&expected>=3;
    const flag=enough&&recent<=expected*.25;
    const last=rows.reduce((latest,r)=>r.date>latest?r.date:latest,'');
    return {community:c,recent,baseline,expected,last,enough,flag,status:flag?(recent===0?'No recent tests':'Fewer records'):enough?'No flag':'Limited baseline'};
  }).sort((a,b)=>a.community.community_name.localeCompare(b.community.community_name));
}
function silverQuality(communities,asof) {
  const ids=new Set(communities.map(c=>c.community_id));
  const from=dayOffset(asof,-89)<MIN_DATE?MIN_DATE:dayOffset(asof,-89);
  const allScope=$('place-select').value==='all:all';
  const rows=state.records.filter(r=>(ids.has(r.community)||(allScope&&r.joinMissing)) && silverDayValid(r.date) && silverRange(r.date,from,asof));
  const definitions=[
    {key:'joins',label:'Broken or duplicate test records',check:r=>r.joinMissing||!r.testId||state.silver.counts.get(r.testId)>1},
    {key:'unresolved',label:'Results still unreadable',check:r=>{
      const final=classification(r.repeatValue||r.firstValue||'');
      return final==='unreadable' && classification(r.labValue||'')==='unreadable';
    }},
    {key:'timing',label:'Positive tests missing treatment timing',check:r=>r.result==='positive'&&(r.rawDays===''||!r.treatmentDate)},
    {key:'pending',label:'Treatment dated after review date',check:r=>r.result==='positive'&&r.treatmentDate>asof},
    {key:'invalidTiming',label:'Inconsistent treatment dates or days',check:r=>{
      if(r.rawDays==='')return false;
      const days=Number(r.rawDays);
      return !Number.isFinite(days)||days<0||!silverDayValid(r.treatmentDate)||!silverDayValid(r.visitDate)||Math.round((Date.parse(r.treatmentDate)-Date.parse(r.visitDate))/DAY_MS)!==days;
    }},
    {key:'protocol',label:'Sampling protocol deviations',check:r=>r.protocol==='No'},
    {key:'turnaround',label:'Missing or invalid result turnaround',check:r=>r.turnaround===''||!Number.isFinite(Number(r.turnaround))||Number(r.turnaround)<0},
    {key:'rollout',label:'PoCT recorded before its start date',check:r=>{
      const community=state.communities.find(c=>c.community_id===r.community);
      return r.testType==='PoCT'&&(!community?.poct_start_date||r.date<community.poct_start_date);
    }}
  ];
  const checks=definitions.map(d=>({...d,rows:rows.filter(d.check)}));
  checks.push({key:'invalidDate',label:'Invalid sample / visit dates · all history',rows:state.records.filter(r=>(ids.has(r.community)||(allScope&&r.joinMissing))&&!silverDayValid(r.date))});
  const affected=new Set(checks.flatMap(c=>c.rows.map(r=>r.testId||r.visitId)));
  const positives=rows.filter(r=>r.result==='positive');
  const timed=positives.filter(r=>silverTimingValid(r,asof));
  return {from,rows,checks,affected:affected.size,positives:positives.length,timed:timed.length,unreadableFirst:rows.filter(r=>r.result==='unreadable').length};
}
function silverComparisonChart(data,key) {
  if(!data)return '<div class="silver-empty">Not enough complete comparison data.</div>';
  const W=560,H=210,L=53,R=30,T=28,B=38,plot=H-T-B;
  const max=Math.max(key==='treatment'?1:.05,data.t0,data.t1,data.c0,data.c1)*1.18;
  const x=[145,435],y=value=>T+plot-value/max*plot;
  const ticks=[0,.5,1].map(f=>{const yy=T+plot-f*plot;return `<line x1="${L}" x2="${W-R}" y1="${yy}" y2="${yy}" stroke="#f1e7e7"/>${svgText(L-8,yy+4,silverNumber(max*f),'end')}`;}).join('');
  const line=(values,color,dashed)=>`<line x1="${x[0]}" x2="${x[1]}" y1="${y(values[0])}" y2="${y(values[1])}" stroke="${color}" stroke-width="3" ${dashed?'stroke-dasharray="7 5"':''}/>${values.map((v,i)=>`<circle cx="${x[i]}" cy="${y(v)}" r="5" fill="${color}"><title>${i?'After':'Before'}: ${silverNumber(v)}</title></circle>${svgText(x[i]+(dashed?-12:12),y(v)+(dashed?18:-12),silverNumber(v),dashed?'end':'start')}`).join('')}`;
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${ticks}${line([data.c0,data.c1],'#73859b',true)}${line([data.t0,data.t1],'#b91c1c',false)}${svgText(x[0],H-9,'Before','middle')}${svgText(x[1],H-9,key==='arf'?'After · 42-day lag':'After','middle')}</svg>`;
}
function silverDeltaText(delta,unit) {
  if(delta==null)return 'Not enough data';
  if(Math.abs(delta)<.005)return `No observed difference in change`;
  return `${silverNumber(Math.abs(delta))} ${unit} ${delta<0?'lower':'higher'} change than controls`;
}
function silverMetricPanel(data,key,single) {
  const treatment=key==='treatment';
  const title=treatment?'Time to treatment':'ARF episodes';
  const representative=data?.events.length===1?data.events[0]:null;
  const afterRange=representative?(treatment?representative.after:representative.arfAfter):null;
  const windowCaption=representative?`Before: ${dateLabel(representative.before.from)}–${dateLabel(representative.before.to)}<br>After: ${dateLabel(afterRange.from)}–${dateLabel(afterRange.to)}`:'';
  const subtitle=treatment?(single?'Median recorded days':'Average of community medians · days'):(single?'Definite/probable episodes per 1,000 residents':'Average community episode rates per 1,000 residents');
  const delta=data?data.difference:null;
  const low=data&&(treatment?data.events.some(e=>['t0','t1','c0','c1'].some(k=>e.treatment[k].timed<10)):data.events.some(e=>['t0','t1','c0','c1'].some(k=>e.arf[k].count<10)));
  const totals=data?Object.fromEntries(['t0','t1','c0','c1'].map(k=>[k,data.events.reduce((n,e)=>n+(treatment?e.treatment[k].timed:e.arf[k].count),0)])):null;
  return `<article class="panel silver-metric-panel"><div class="check-heading"><h3>${title}</h3>${low?`<span class="small-count-tag">${treatment?'Small treatment sample':'Small ARF counts'}</span>`:''}</div><p class="check-period">${subtitle}${windowCaption?`<span class="comparison-dates">${windowCaption}</span>`:''}</p><div class="silver-comparison-chart" role="img" aria-label="Before and after ${treatment?'treatment days':'ARF episode rate'} in PoCT-enabled communities and not-yet-enabled controls">${silverComparisonChart(data,key)}</div><div class="silver-difference"><strong>${delta==null?'—':`${delta>0?'+':''}${silverNumber(delta)}`}</strong><span>${treatment?'days':'episodes / 1,000'}<small>Difference in before/after changes</small></span></div>${data?`<p class="silver-change-text">${esc(silverDeltaText(delta,treatment?'days':'episodes per 1,000'))}.</p>`:''}<details><summary>Figures</summary><div class="table-wrap"><table><thead><tr><th>Group</th><th>Before</th><th>After</th><th>${treatment?'Timed positive tests':'ARF episodes'} · before / after</th></tr></thead><tbody><tr><th>PoCT enabled</th><td>${data?silverNumber(data.t0):'—'}</td><td>${data?silverNumber(data.t1):'—'}</td><td>${totals?`${totals.t0} / ${totals.t1}`:'—'}</td></tr><tr><th>Not yet enabled</th><td>${data?silverNumber(data.c0):'—'}</td><td>${data?silverNumber(data.c1):'—'}</td><td>${totals?`${totals.c0} / ${totals.c1}`:'—'}</td></tr></tbody></table></div>${data&&!single?'<p class="method-note">Counts are rollout-window observations; a control community can appear in more than one rollout window.</p>':''}</details></article>`;
}
function renderSilver() {
  const asof=$('silver-asof').value,windowDays=Number($('silver-window').value);
  const valid=silverDayValid(asof)&&asof>=MIN_DATE&&asof<=MAX_DATE;
  if(!valid){$('filter-summary').textContent='Choose a review date between 1 Jan 2023 and 15 Dec 2025.';$('silver-summary').textContent='Choose a review date within the testing dataset.';$('silver-context').innerHTML='';$('silver-impact').innerHTML='';$('silver-method').innerHTML='';$('quiet-count').textContent='—';$('quiet-period').textContent='';$('quiet-flags').innerHTML='';$('quiet-table').innerHTML='';$('quality-count').textContent='—';$('quality-period').textContent='';$('quality-flags').innerHTML='';$('quality-details').innerHTML='';return;}
  const [kind,id]=$('place-select').value.split(':');
  const communities=state.communities.filter(c=>kind==='all'||(kind==='community'?c.community_id===id:c.region_id===id));
  const name=$('place-select').selectedOptions[0]?.textContent||'Selected place';
  const eligible=communities.filter(c=>c.in_gas_trial==='Yes'&&c.poct_start_date);
  const events=eligible.map(c=>silverEvent(c,windowDays,asof));
  const treatment=silverAggregate(events,'treatment'),arf=silverAggregate(events,'arf');
  const controls=new Set(events.filter(e=>e.status==='Complete').flatMap(e=>[...e.controls,...e.arfControls].map(c=>c.community_id)));
  $('filter-summary').textContent=`${name} · ${windowDays} days before / after rollout · review ${dateLabel(asof)}`;
  if(!eligible.length) $('silver-summary').textContent=`${name}: no PoCT rollout is recorded; this view can still check testing records and data quality.`;
  else if(!treatment) $('silver-summary').textContent=`${name}: a complete treatment comparison is not available for this review date and window.`;
  else $('silver-summary').textContent=`${name}: recorded treatment ${kind==='community'?'median':'community medians'} ${silverNumber(treatment.t0)} → ${silverNumber(treatment.t1)} days, versus ${silverNumber(treatment.c0)} → ${silverNumber(treatment.c1)} days in not-yet-enabled communities.`;
  $('silver-context').innerHTML=`<span>${treatment?.events.length||0} treatment ${treatment?.events.length===1?'comparison':'comparisons'}</span><span>${arf?.events.length||0} ARF ${arf?.events.length===1?'comparison':'comparisons'}</span><span>${controls.size} distinct control ${controls.size===1?'community':'communities'}</span><span class="silver-chart-legend"><i class="enabled-key"></i> PoCT enabled <i class="control-key"></i> Not yet enabled</span>`;
  $('silver-impact').innerHTML=silverMetricPanel(treatment,'treatment',kind==='community')+silverMetricPanel(arf,'arf',kind==='community');
  const ranges=events.map(e=>`<tr><th>${esc(e.community.community_name)}</th><td>${dateLabel(e.rollout)}</td><td>${dateLabel(e.before.from)} – ${dateLabel(e.before.to)}</td><td>${dateLabel(e.after.from)} – ${dateLabel(e.after.to)}</td><td>${dateLabel(e.arfAfter.from)} – ${dateLabel(e.arfAfter.to)}</td><td>Treatment (${esc(e.tier||'—')}): ${e.controls.map(c=>esc(c.community_name)).join(', ')||'—'}<br>ARF (${esc(e.arfTier||'—')}): ${e.arfControls.map(c=>esc(c.community_name)).join(', ')||'—'}</td><td>${esc(e.status)}${e.status==='Complete'&&!e.arf?'; ARF comparison unavailable':''}</td></tr>`).join('');
  $('silver-method').innerHTML=`<p>Each enabled community is compared with program communities that remained without PoCT through the comparison endpoint, using the same calendar dates. We prefer the same region, then the same state or territory, then other program regions. Controls must have testing records in both testing windows.</p><p>Treatment compares ${windowDays} days before rollout with ${windowDays} days after. ARF compares the same before period with ${windowDays} days starting 42 days after rollout. ARF controls are selected separately and must remain without PoCT through the later ARF endpoint. Only complete windows and all four non-missing cells contribute.</p><p>The difference is (enabled after − enabled before) − (control after − control before). A community or region view averages eligible rollout comparisons equally; control reuse is not independent evidence. This is descriptive, with no causal claim, confidence interval or adjustment for changing testing practices, seasonal patterns or population differences.</p><p>Treatment covers first-result positives with consistent recorded dates and days, dated no later than the review date. ARF includes Definite and Probable episodes assigned through the patient’s registered community, using a fixed synthetic community population denominator. Historical movement is unknown; these are episode rates, not individual infection-to-ARF risks. Possible/uncertain diagnoses are excluded. ${state.silver.arfUnassigned} ARF records could not be assigned to a community.</p><div class="table-wrap"><table><thead><tr><th>Community</th><th>Rollout</th><th>Before</th><th>Treatment after</th><th>ARF after</th><th>Controls</th><th>Status</th></tr></thead><tbody>${ranges||'<tr><td colspan="7">No rollout in this selection.</td></tr>'}</tbody></table></div>`;
  const quiet=silverQuiet(communities,asof),flagged=quiet.filter(q=>q.flag);
  $('quiet-count').textContent=`${flagged.length} ${flagged.length===1?'flag':'flags'}`;
  $('quiet-period').textContent=`${dateLabel(dayOffset(asof,-13))} – ${dateLabel(asof)}`;
  $('quiet-flags').innerHTML=flagged.length?flagged.map(q=>`<div class="silver-flag"><button type="button" data-silver-community="${esc(q.community.community_id)}">${esc(q.community.community_name)}</button><strong>${esc(q.status)}</strong><span>${q.recent} tests; ${silverNumber(q.expected)} expected from the previous 84 days.</span></div>`).join(''):`<p class="check-empty">${quiet.length?'No quiet-record flags in this selection.':'No Strep A program communities in this selection.'}</p>`;
  $('quiet-table').innerHTML=quiet.map(q=>`<tr><th><button class="table-community" type="button" data-silver-community="${esc(q.community.community_id)}">${esc(q.community.community_name)}</button></th><td>${q.recent}</td><td>${silverNumber(q.expected)}</td><td>${q.last?dateLabel(q.last):'—'}</td><td>${esc(q.status)}</td></tr>`).join('');
  $('quiet-table').closest('details').querySelector('.quiet-explanation')?.remove();
  const quietNote=document.createElement('p');quietNote.className='method-note quiet-explanation';quietNote.textContent='Review flag: at least 75% fewer records than the prior 84-day daily average predicts for 14 days, with at least 3 expected tests and a full baseline. This is a reporting-pattern check, not evidence of reduced infection, an outage or a community priority.';$('quiet-table').closest('details').append(quietNote);
  const quality=silverQuality(communities,asof),issues=quality.checks.filter(c=>c.rows.length);
  $('quality-count').textContent=`${quality.affected} ${quality.affected===1?'record':'records'}`;
  $('quality-period').textContent=`${dateLabel(quality.from)} – ${dateLabel(asof)} · ${fmt(quality.rows.length)} tests`;
  $('quality-flags').innerHTML=issues.length?issues.map(check=>`<div class="quality-check"><span>${esc(check.label)}</span><strong>${fmt(check.rows.length)}</strong></div>`).join(''):'<p class="check-empty">No issues found by these checks.</p>';
  $('quality-details').innerHTML=`<p class="method-note">${dateLabel(quality.from)} – ${dateLabel(asof)}. ${quality.unreadableFirst} first results were unreadable; resolved repeats/cultures are not counted as unresolved. ${quality.timed} / ${quality.positives} positive tests have usable treatment timing as of review. Missing timing does not mean no treatment. Flags can overlap on the same record. Invalid sample/visit dates cannot be placed in a review window and are checked over all available history for the selected scope. Duplicated test IDs and broken joins are excluded from impact and quiet-record calculations.</p><div class="table-wrap"><table><thead><tr><th>Check</th><th>Records</th><th>Affected communities</th></tr></thead><tbody>${quality.checks.map(check=>{const ids=[...new Set(check.rows.map(r=>r.community))];return `<tr><th>${esc(check.label)}</th><td>${check.rows.length}</td><td>${ids.map(id=>{const c=state.communities.find(c=>c.community_id===id);return c?`<button type="button" class="table-community" data-silver-community="${esc(id)}">${esc(c.community_name)}</button>`:'Unassigned';}).join(', ')||'—'}</td></tr>`;}).join('')}</tbody></table></div>`;
}
const DASHBOARD_VIEWS=['overview','silver','clinic'];
function setDashboardView(view) {
  state.activeView=view;
  DASHBOARD_VIEWS.forEach(v=>{$(`${v}-view`).hidden=v!==view;$(`${v}-tab`).setAttribute('aria-selected',String(v===view));$(`${v}-tab`).tabIndex=v===view?0:-1;document.querySelectorAll(`.${v}-filter`).forEach(el=>el.hidden=v!==view);});
  document.querySelectorAll('.place-filter').forEach(el=>el.hidden=view==='clinic');
  update();
}
function setupSilver() {
  $('reset-button').addEventListener('click',()=>{if(state.activeView==='silver'){$('silver-window').value='90';$('silver-asof').value=MAX_DATE;update();}});
  $('silver-tab').tabIndex=-1;
  document.querySelector('.view-tabs').addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const n=DASHBOARD_VIEWS.length,i=DASHBOARD_VIEWS.indexOf(state.activeView);const next=e.key==='Home'?DASHBOARD_VIEWS[0]:e.key==='End'?DASHBOARD_VIEWS[n-1]:DASHBOARD_VIEWS[(i+(e.key==='ArrowRight'?1:n-1))%n];setDashboardView(next);$(`${next}-tab`).focus();});
  document.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>setDashboardView(button.dataset.view)));
  $('silver-window').addEventListener('change',update);$('silver-asof').addEventListener('change',update);
  $('silver-view').addEventListener('click',event=>{const button=event.target.closest('[data-silver-community]');if(!button)return;$('place-select').value=`community:${button.dataset.silverCommunity}`;update();});
}
