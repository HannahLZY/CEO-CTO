/* Offline geographic exploration. Natural Earth outline; synthetic community coordinates. */
const mapView = { x: 0, y: 0, width: 1000, height: 840 };
const mapProject = (lon, lat) => [(Number(lon) - 109) * 20, (-Number(lat) - 7) * 21];
const mapUi = { miniMetric: 'tests', colour: 'positivity' };
// Fixed 0–100% colour scales: changing dates does not change the meaning of a colour.
function positivityColor(rate, stops = [[254,236,200], [248,170,90], [220,60,40], [127,29,29]]) {
  if (rate == null) return '#b9c4c7';
  const position=Math.max(0,Math.min(1,rate))*(stops.length-1);
  const index=Math.min(stops.length-2,Math.floor(position)), fraction=position-index;
  return `rgb(${stops[index].map((v,i)=>Math.round(v+(stops[index+1][i]-v)*fraction)).join(',')})`;
}
const bpgColor = share => positivityColor(share, [[178,74,46], [232,176,96], [163,196,128], [62,133,88]]);
function mapStats(records) {
  const readable = records.filter(r => r.result !== 'unreadable');
  const positive = readable.filter(r => r.result === 'positive');
  const timed = positive.filter(r => r.days != null);
  return { tests: records.length, readable: readable.length, positives: positive.length, people: new Set(positive.map(r => r.participant).filter(Boolean)).size, rate: readable.length ? positive.length / readable.length : null, days: median(timed.map(r => r.days)), timed: timed.length };
}
function mapOutline() {
  return state.outline.features.map(feature => {
    const polygons = feature.geometry.type === 'MultiPolygon' ? feature.geometry.coordinates : [feature.geometry.coordinates];
    return polygons.map(polygon => polygon.map(ring => ring.map((point, index) => `${index ? 'L' : 'M'}${mapProject(...point).map(v => v.toFixed(2)).join(' ')}`).join(' ') + ' Z').join(' ')).join(' ');
  }).map(d => `<path d="${d}" fill="#fffdfb" stroke="#e2c3b8" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`).join('');
}
function renderCommunityMap() {
  if (!state.outline) return;
  const period=viewPeriod(), {from,to,keys,grain}=period;
  const rows = state.records.filter(r=>inSelectedDates(r,period));
  const selected = $('place-select').value;
  const selectedId = selected.startsWith('community:') ? selected.split(':')[1] : null;
  const community = state.communities.find(c => c.community_id === selectedId);
  const regionId = community?.region_id || (selected.startsWith('region:') ? selected.split(':')[1] : null);
  const years = bpgYears(period), bpgRows = state.adherence.filter(r => years.includes(r.year)), colourBpg = mapUi.colour === 'bpg';
  const items = state.communities.filter(c => c.lat !== '' && c.lon !== '' && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon))).map(c => ({ ...c, stats: mapStats(rows.filter(r => r.community === c.community_id)), bpg: bpgStats(bpgRows.filter(r => r.community === c.community_id)) }));
  const max = Math.max(1, ...items.map(c => c.stats.tests));
  if (community && mapView.width < 1000) {
    const [cx,cy]=mapProject(community.lon,community.lat);
    if(cx<mapView.x || cx>mapView.x+mapView.width || cy<mapView.y || cy>mapView.y+mapView.height) {
      mapView.x=Math.max(0,Math.min(1000-mapView.width,cx-mapView.width/2));
      mapView.y=Math.max(0,Math.min(840-mapView.height,cy-mapView.height/2));
    }
  }
  const scale = mapView.width / 1000;
  const radius = value => value == null || value === 0 ? 4 : Math.max(5, 24 * Math.sqrt(value / max));
  const grid = [120, 130, 140, 150].map(lon => { const x = mapProject(lon, 0)[0]; return `<line x1="${x}" x2="${x}" y1="0" y2="840"/>`; }).join('') + [-10,-20,-30,-40].map(lat => { const y = mapProject(0,lat)[1]; return `<line x1="0" x2="1000" y1="${y}" y2="${y}"/>`; }).join('');
  const labels = [['WA',122,-25],['NT',133,-21],['QLD',144,-23],['SA',135,-31],['NSW',146,-33],['VIC',144,-37.5],['TAS',147,-43]].map(([label,lon,lat]) => {const [x,y]=mapProject(lon,lat);return `<text x="${x}" y="${y}" class="map-state-label" text-anchor="middle">${label}</text>`;}).join('');
  // Draw the selected marker last so it remains available in dense clusters.
  items.sort((a,b) => Number(a.community_id === selectedId) - Number(b.community_id === selectedId));
  const markers = items.map(c => {
    const [x,y] = mapProject(c.lon,c.lat), value=c.stats.tests, active=c.community_id===selectedId;
    const r=radius(value)*scale;
    const fill=colourBpg?bpgColor(c.bpg.share):positivityColor(c.stats.rate);
    const detail=`${c.stats.tests} tests; ${pct(c.stats.rate)} positive; ${c.stats.people} people positive; treatment median ${c.stats.days==null?'unavailable':c.stats.days+(c.stats.days===1?' day':' days')}; ${c.bpg.n?`${pct(c.bpg.share)} of BPG patient-years met 80%`:'no BPG register data'}`;
    const name=`${c.community_name}: ${detail}. Select community.`;
    return `<g class="map-marker" role="button" tabindex="0" aria-label="${esc(name)}" aria-pressed="${active}" data-community="${esc(c.community_id)}"><title>${esc(c.community_name)} · ${esc(detail)}</title><circle cx="${x}" cy="${y}" r="${Math.max(r+3*scale,12*scale)}" fill="transparent" class="map-hit"/>${active?`<circle cx="${x}" cy="${y}" r="${r+7*scale}" fill="none" stroke="#1f2937" stroke-width="2" vector-effect="non-scaling-stroke"/>`:''}<circle class="map-bubble" cx="${x}" cy="${y}" r="${r}" fill="${fill}" fill-opacity="1" stroke="#f8fdfd" stroke-width="${active?2:1.2}" vector-effect="non-scaling-stroke"/></g>`;
  }).join('');
  const selectedLabel=community?(()=>{const [x,y]=mapProject(community.lon,community.lat); const len=community.community_name.length*9.5+22;const labelX=Math.min(1000-len*scale-8,x+30*scale);return `<g pointer-events="none"><rect x="${labelX}" y="${y-16*scale}" width="${len*scale}" height="${34*scale}" rx="${5*scale}" fill="#7f1d1d"/><text x="${labelX+9*scale}" y="${y+6*scale}" font-size="${18*scale}" fill="white" font-weight="650">${esc(community.community_name)}</text></g>`;})():'';
  $('community-map').innerHTML=`<svg id="map-svg" viewBox="${mapView.x} ${mapView.y} ${mapView.width} ${mapView.height}" aria-label="Australian community map. Use Tab to focus communities and Enter to select." role="group"><rect x="-1000" y="-1000" width="3000" height="3000" fill="#fdf0ea"/><g stroke="#efd9cf" stroke-width=".7" stroke-dasharray="3 7">${grid}</g>${mapOutline()}${labels}${markers}${selectedLabel}</svg>`;
  const sizeExamples=[Math.max(1,Math.round(max/4)),max];
  $('map-legend').innerHTML=`<div class="map-legend-section"><strong>Tests</strong><div class="map-size-key">${sizeExamples.map(value=>`<span><i style="width:${radius(value)*2}px;height:${radius(value)*2}px"></i>${fmt(value)}</span>`).join('')}</div></div><div class="map-legend-section"><strong>${colourBpg?'BPG patient-years ≥80%':'Positive test share'}</strong><div class="positivity-scale${colourBpg?' bpg-scale':''}" aria-hidden="true"></div><div class="positivity-scale-labels"><span>0%</span><span>50%</span><span>100%</span></div></div>`;
  $('map-period').textContent=keys.length?`All communities · ${dateLabel(from)}–${dateLabel(to)}`:'Choose a valid date range';
  const scope = rows.filter(r => !regionId || (selectedId ? r.community===selectedId : r.region===regionId));
  const bpg=bpgStats(bpgRows.filter(r => !regionId || (selectedId ? r.community===selectedId : r.region===regionId)));
  document.querySelectorAll('[data-map-colour]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mapColour === mapUi.colour)));
  const stats=mapStats(scope), region=state.regions.find(r=>r.region_id===regionId);
  const title=community?.community_name || region?.health_region || 'All locations';
  const mini=series(scope,keys);
  const miniMetric=mapUi.miniMetric, maxTests=Math.max(1,...mini.map(d=>d[miniMetric]));
  const spark=mini.map((d,i)=>`<rect x="${i*260/Math.max(1,mini.length)}" y="${65-d[miniMetric]/maxTests*60}" width="${Math.max(1,260/Math.max(1,mini.length)-3)}" height="${d[miniMetric]/maxTests*60}" rx="2" fill="#e0786b"><title>${periodLabel(d.period)}: ${d[miniMetric]} ${miniMetric==='tests'?'tests':'people positive'}</title></rect>`).join('');
  $('map-detail').innerHTML=`<h3>${esc(title)}</h3><p class="map-clinic">${esc(community?.clinic_name || '')}</p>${region?`<p class="map-region">${esc(region.health_region)} · ${esc(community?.remoteness || region.remoteness)}</p>`:''}<div class="map-stat-grid"><div><strong>${fmt(stats.people)}</strong><span>People positive</span></div><div><strong>${fmt(stats.tests)}</strong><span>Tests recorded</span></div><div><strong>${pct(stats.rate)}</strong><span>Positive test share</span></div><div><strong><a class="metric-trend-link" href="#treatment-trend" aria-label="Treatment median: ${stats.days==null?'unavailable':stats.days+(stats.days===1?' day':' days')}. View treatment trend">${stats.days==null?'—':`${stats.days}d`}</a></strong><span>Treatment median</span></div></div><div class="map-mini"><div class="mini-chart-controls" role="group" aria-label="Chart metric"><button type="button" data-mini-metric="tests" aria-pressed="${miniMetric==='tests'}">Tests</button><button type="button" data-mini-metric="people" aria-pressed="${miniMetric==='people'}">People positive</button></div><svg viewBox="0 0 260 72" preserveAspectRatio="none" role="img" aria-label="${grain==='daily'?'Daily':'Monthly'} ${miniMetric==='tests'?'tests':'distinct people with positive first results'} for ${esc(title)}">${spark}</svg><div><span>${keys.length?dateLabel(from):'—'}</span><span>${keys.length?dateLabel(to):'—'}</span></div></div><p class="map-denominator">${fmt(stats.positives)} / ${fmt(stats.readable)} first results positive<br>${fmt(stats.timed)} positives timed<br>${fmt(bpg.met)} / ${fmt(bpg.n)} BPG patient-years ≥80%</p><a class="map-trend-link" href="#community-trends">Trends ↓</a>`;
  $('map-zoom-out').disabled=mapView.width>=1000;
  $('map-zoom-in').disabled=mapView.width<=80;
  $('map-focus').disabled=!regionId;
}
function mapZoom(factor) {
  const oldWidth=mapView.width;
  const width=Math.min(1000,Math.max(80,oldWidth*factor)), height=width*.84;
  let cx=mapView.x+oldWidth/2,cy=mapView.y+mapView.height/2;
  if(factor<1&&oldWidth===1000){const id=$('place-select').value.split(':')[1],c=state.communities.find(r=>r.community_id===id);if(c)[cx,cy]=mapProject(c.lon,c.lat);}
  Object.assign(mapView,{width,height,x:Math.max(0,Math.min(1000-width,cx-width/2)),y:Math.max(0,Math.min(840-height,cy-height/2))});renderCommunityMap();
}
function setupCommunityMap() {
  $('map-detail').addEventListener('click',e=>{
    const button=e.target.closest('[data-mini-metric]');
    if(!button)return;
    mapUi.miniMetric=button.dataset.miniMetric;
    renderCommunityMap();
    $('map-detail').querySelector(`[data-mini-metric="${mapUi.miniMetric}"]`).focus({preventScroll:true});
  });
  const selectMarker=target=>{const marker=target.closest('[data-community]');if(!marker)return;$('place-select').value=`community:${marker.dataset.community}`;update();};
  document.querySelectorAll('[data-map-colour]').forEach(b=>b.addEventListener('click',()=>{mapUi.colour=b.dataset.mapColour;renderCommunityMap();}));
  $('community-map').addEventListener('click',e=>selectMarker(e.target));
  $('community-map').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectMarker(e.target);}});
  $('map-overview').addEventListener('click',()=>{Object.assign(mapView,{x:0,y:0,width:1000,height:840});renderCommunityMap();});
  $('map-zoom-in').addEventListener('click',()=>mapZoom(.65));
  $('map-zoom-out').addEventListener('click',()=>mapZoom(1/.65));
  $('map-focus').addEventListener('click',()=>{
    const [kind,id]=$('place-select').value.split(':'), c=state.communities.find(r=>r.community_id===id),rid=kind==='region'?id:c?.region_id;
    const points=state.communities.filter(r=>r.region_id===rid).map(r=>mapProject(r.lon,r.lat));if(!points.length)return;
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);const width=Math.min(1000,Math.max(130,Math.max(...xs)-Math.min(...xs)+120,(Math.max(...ys)-Math.min(...ys)+100)/.84));
    Object.assign(mapView,{width,height:width*.84,x:Math.max(0,Math.min(1000-width,(Math.min(...xs)+Math.max(...xs)-width)/2)),y:Math.max(0,Math.min(840-width*.84,(Math.min(...ys)+Math.max(...ys)-width*.84)/2))});renderCommunityMap();
  });
}
