/* My clinic: one clinic's own records, neighbours' status against their own usual level, and a suggested plan. */
const CLINIC_FILES = { outcomes: '../data/gas_outcomes.csv', participants: '../data/gas_participants.csv', runs: '../data/gas_poct_runs.csv' };
const CLINIC_HL7 = '../data/gas_poct_hl7_messages.txt';
const FREIGHT_LEAD_DAYS = 10; // assumed delivery time to a remote clinic
const SAFETY_BUFFER = 0.2;
const NEARBY_UPLIFT = 0.25;
const NEARBY_KM = 200;
const CLINIC_TZ = { NT: 'Australia/Darwin', WA: 'Australia/Perth', QLD: 'Australia/Brisbane', SA: 'Australia/Adelaide', NSW: 'Australia/Sydney', VIC: 'Australia/Melbourne' };
const CLINIC_RESULT = { 'Strep A detected': 'Detected', 'Strep A not detected': 'Not detected' };
const CAT_COLOURS = { Treat: '#dc2626', 'Follow up': '#f59e0b', Resources: '#2563eb', Prepare: '#f97316', Prevent: '#16a34a', Analyser: '#0d9488', Team: '#7c3aed' };
const STATUS_COLOURS = { 'Above usual': '#dc2626', Rising: '#f59e0b', 'As usual': '#14b8a6', 'Lower than usual': '#94a3b8', 'No live data': '#cbd5e1' };
const clinicState = { base: null, engine: null, loading: null, error: '', plans: new Map() };

const clinicNum = v => v === '' || v == null ? NaN : Number(v);
const clinicMean = values => { const a = values.filter(Number.isFinite); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN; };
const clinicDays = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const clinicWeekEnd = date => dayOffset(date, (7 - new Date(`${date}T00:00:00Z`).getUTCDay()) % 7);
const clinicDate = (date, opts) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', ...opts });
const clinicFixed = (v, digits = 1) => Number.isFinite(v) ? v.toFixed(digits) : '—';

// Weekly groups ending on Sunday, including empty weeks between the first and last record.
function clinicWeekGroups(rows) {
  const groups = new Map();
  rows.forEach(r => { const w = clinicWeekEnd(r.visitDate); if (!groups.has(w)) groups.set(w, []); groups.get(w).push(r); });
  const keys = [...groups.keys()].sort(), out = [];
  if (keys.length) for (let w = keys[0]; w <= keys.at(-1); w = dayOffset(w, 7)) out.push({ week: w, rows: groups.get(w) || [] });
  return out;
}

function clinicVisits(base) {
  const tests = new Map(base.tests.map(t => [t.visit_id, t])), treatment = new Map(base.treatment.map(t => [t.visit_id, t])), outcomes = new Map(base.outcomes.map(o => [o.visit_id, o]));
  return base.visits.filter(v => silverDayValid(v.visit_date)).map(v => {
    const t = tests.get(v.visit_id), tr = treatment.get(v.visit_id) || {}, o = outcomes.get(v.visit_id) || {};
    const result = t ? CLINIC_RESULT[t.result_2_if_repeat || t.result_1] || CLINIC_RESULT[t.lab_culture_result] || 'No valid result' : '';
    return {
      visitId: v.visit_id, participant: v.participant_id, community: v.community_id, visitDate: v.visit_date, tested: !!t, testType: t?.test_type || '',
      result, positive: result === 'Detected', treated: tr.treated_for_gas_skin_infection === 'Yes', days: clinicNum(tr.days_to_treatment),
      administered: tr.treatment_administered || '', comments: tr.treatment_comments || '', referred: tr.referred_for_follow_up || '', followUp: o.follow_up_completed || ''
    };
  });
}

function clinicOwn(visits, dob, communityId) {
  return visits.filter(v => v.community === communityId && v.tested).map(v => {
    const born = dob.get(v.participant);
    return { ...v, age: silverDayValid(born) ? clinicDays(born, v.visitDate) / 365.25 : NaN };
  });
}

function clinicImpact(c, poctStart, labDays) {
  const after = c.filter(v => v.testType === 'PoCT'), treated = after.filter(v => v.positive && v.treated);
  const before = c.filter(v => v.visitDate < poctStart && v.positive && v.treated), own = before.length >= 10;
  const baseline = own ? clinicMean(before.map(v => v.days)) : labDays;
  return {
    start: poctStart, sameDay: treated.filter(v => v.days <= 0).length, daysBefore: baseline, daysNow: clinicMean(treated.map(v => v.days)),
    baselineLabel: own ? 'at your clinic before PoCT' : 'on the lab pathway across the program',
    daysAvoided: treated.reduce((n, v) => Number.isFinite(v.days) && Number.isFinite(baseline) ? n + Math.max(0, baseline - v.days) : n, 0),
    kids: after.filter(v => v.age >= 5 && v.age <= 14.999).length,
    negativesSpared: after.filter(v => v.result === 'Not detected' && !v.treated).length
  };
}

function clinicCumulative(c) {
  let total = 0;
  return clinicWeekGroups(c.filter(v => v.testType === 'PoCT' && v.positive && v.treated && v.days <= 0)).map(g => ({ week: g.week, people: total += g.rows.length }));
}

function clinicWins(c, today) {
  const pos = c.filter(v => v.testType === 'PoCT' && v.positive).map(v => ({ ...v, within1: v.treated && v.days <= 1 }));
  const out = [];
  if (!pos.length) return out;
  const fortnight = pos.filter(v => v.visitDate > dayOffset(today, -14)), ok = fortnight.filter(v => v.within1).length;
  if (fortnight.length && ok === fortnight.length) out.push(`Every positive in the last fortnight (${fortnight.length}) was treated within a day.`);
  else if (fortnight.length) out.push(`${ok} of ${fortnight.length} positives this fortnight treated within a day.`);
  let streak = 0;
  for (const g of clinicWeekGroups(pos).reverse()) { if (!g.rows.length) continue; if (!g.rows.every(v => v.within1)) break; streak++; }
  if (streak >= 3) out.push(`${streak} weeks in a row with every positive treated within a day.`);
  const months = new Map();
  pos.forEach(v => { const m = v.visitDate.slice(0, 7); if (!months.has(m)) months.set(m, []); months.get(m).push(v); });
  const monthly = [...months].sort(([a], [b]) => a.localeCompare(b)).filter(([, rows]) => rows.length >= 3)
    .map(([month, rows]) => ({ month, share: rows.filter(v => v.within1).length / rows.length }));
  if (monthly.length >= 3) {
    const best = monthly.reduce((a, b) => b.share > a.share ? b : a);
    if (best.month >= monthly.at(-2).month) out.push(`${clinicDate(`${best.month}-01`, { month: 'long' })} was your best month yet: ${pct(best.share)} of positives treated within a day.`);
    else out.push(`Your best month so far: ${clinicDate(`${best.month}-01`, { month: 'long', year: 'numeric' })}, ${pct(best.share)} treated within a day.`);
  }
  return out;
}

function clinicTodo(c, today, days = 21) {
  const recent = c.filter(v => v.visitDate > dayOffset(today, -days));
  const followUp = recent.filter(v => v.referred === 'Yes' && v.followUp !== 'Yes');
  return { untreated: recent.filter(v => v.positive && !v.treated && v.visitDate < today), followUp, secondDose: followUp.filter(v => v.comments === 'Second dose planned at follow up') };
}

function clinicAnalyser(runs, clinic, today) {
  const r = runs.filter(x => x.clinic_name === clinic && Number.isFinite(Date.parse(x.analysis_datetime_utc)))
    .sort((a, b) => Date.parse(a.analysis_datetime_utc) - Date.parse(b.analysis_datetime_utc));
  if (!r.length) return null;
  const last = r.at(-1), since = Date.parse(`${today}T00:00:00Z`) - 30 * DAY_MS, month = r.filter(x => Date.parse(x.analysis_datetime_utc) > since);
  return {
    device: last.device_serial, tubeLot: last.tube_lot, tubeExpiry: last.tube_expiry, daysToExpiry: clinicDays(today, last.tube_expiry),
    runs30: month.length, noResult30: month.filter(x => !['detected', 'not detected'].includes(x.interpretation.toLowerCase())).length
  };
}

function clinicHl7Time(value) {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)([+-])(\d\d)(\d\d)$/.exec(value || '');
  if (!m) return null;
  const t = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - (m[7] === '-' ? -1 : 1) * (m[8] * 60 + +m[9]) * 60000;
  return Number.isFinite(t) ? t : null;
}

// HL7 v2.5 ORU^R30 analyser messages, one per run, separated by blank lines.
function clinicParseHl7(text) {
  const rows = [];
  for (const block of text.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block.trim().split('\n').filter(l => l && !l.startsWith('#'));
    if (!lines[0]?.startsWith('MSH')) continue;
    const row = {}; let note = null;
    for (const line of lines) {
      const f = line.split('|');
      if (f[0] === 'MSH') row.id = f[9];
      else if (f[0] === 'NTE' && note == null) note = f[3] || '';
      else if (f[0] === 'OBX' && f[2] === 'ST') row.interpretation = f[5] || '';
      else if (f[0] === 'OBX' && f[2] === 'NM' && !(f[3] || '').includes('99_ROC')) row.time = clinicHl7Time(f[19]);
    }
    row.device = /(?:^|;)Device=([^;]*)/.exec(note || '')?.[1];
    rows.push(row);
  }
  return rows;
}

// De-duplicated analyser results placed in their community via the device registry, dated in clinic local time.
function clinicFeed(hl7, runs, communities, regions) {
  const registry = new Map(), seen = new Set(), formats = {};
  runs.forEach(r => { if (!registry.has(r.device_serial)) registry.set(r.device_serial, r.clinic_name); });
  const byClinic = new Map(communities.map(c => [c.clinic_name, c])), jurisdiction = new Map(regions.map(r => [r.region_id, r.jurisdiction]));
  const localDate = (time, j) => {
    const tz = CLINIC_TZ[j] || 'Australia/Darwin';
    formats[tz] ??= new Intl.DateTimeFormat('en-AU', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    const p = Object.fromEntries(formats[tz].formatToParts(time).map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  };
  return hl7.filter(m => !seen.has(m.id) && seen.add(m.id)).map(m => {
    const c = byClinic.get(registry.get(m.device)), v = (m.interpretation || '').trim().toLowerCase();
    return { community: c?.community_name, date: m.time == null ? null : localDate(m.time, jurisdiction.get(c?.region_id)), result: v === 'detected' ? 'Detected' : v === 'not detected' ? 'Not detected' : 'No result' };
  });
}

// Positives per community per day; NaN before a community's analyser first reported.
function clinicDaily(feed) {
  const dated = feed.filter(f => f.date);
  if (!dated.length) return { days: [], pos: new Map() };
  const sorted = dated.map(f => f.date).sort(), days = [];
  for (let d = sorted[0]; d <= sorted.at(-1); d = dayOffset(d, 1)) days.push(d);
  const index = new Map(days.map((d, i) => [d, i])), first = new Map(), pos = new Map();
  dated.forEach(f => { if (f.community && !(first.get(f.community) <= f.date)) first.set(f.community, f.date); });
  const valid = dated.filter(f => f.community && f.result !== 'No result');
  valid.forEach(f => { if (!pos.has(f.community)) pos.set(f.community, days.map(d => d < first.get(f.community) ? NaN : 0)); });
  valid.forEach(f => { if (f.result === 'Detected') pos.get(f.community)[index.get(f.date)]++; });
  return { days, pos };
}

function clinicPoissonSf(k, lam) {
  if (k <= 0) return 1;
  let term = Math.exp(-lam), cdf = term;
  for (let i = 1; i < Math.floor(k); i++) { term *= lam / i; cdf += term; }
  return Math.max(0, 1 - cdf);
}

// Flag a community when its last 7 days of positives are unusually high for that community.
function clinicAlerts(days, pos, { p = 0.01, minCases = 3, cooldown = 28, baseline = 84, minHistory = 56 } = {}) {
  const alerts = [];
  pos.forEach((s, community) => {
    let last = null;
    for (let i = 6; i < s.length; i++) {
      let o = 0; for (let k = i - 6; k <= i; k++) o += s[k];
      if (!Number.isFinite(o) || o < minCases) continue;
      let sum = 0, n = 0;
      for (let k = Math.max(0, i - 6 - baseline); k <= i - 7; k++) if (Number.isFinite(s[k])) { sum += s[k]; n++; }
      if (n < minHistory) continue;
      if (last != null && clinicDays(last, days[i]) < cooldown) continue;
      if (clinicPoissonSf(o, Math.max(7 * sum / n, 0.5)) < p) { last = days[i]; alerts.push({ community, date: days[i] }); }
    }
  });
  return alerts;
}

// People who connect two communities (living in one, staying or tested in another).
function clinicLinks(participants, visits, names) {
  const home = new Map(participants.map(p => [p.participant_id, p.community_of_residence]));
  const edges = [...participants.map(p => [p.participant_id, p.community_of_residence, p.community_currently_staying_in]), ...visits.map(v => [v.participant_id, home.get(v.participant_id), v.community_id])];
  const seen = new Set(), counts = new Map();
  edges.forEach(([person, a, b]) => {
    if (!person || !a || !b || a === b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(`${person}|${key}`)) return;
    seen.add(`${person}|${key}`); counts.set(key, (counts.get(key) || 0) + 1);
  });
  return [...counts].map(([key, people]) => { const [a, b] = key.split('|'); return { a: names.get(a), b: names.get(b), people }; });
}

function clinicKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, p1 = lat1 * r, p2 = lat2 * r, dl = (lon2 - lon1) * r;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

// Neighbours linked by travel or within NEARBY_KM, with a status against their own usual level. No counts are shown.
function clinicNearby(me, engine, today) {
  const people = new Map();
  engine.links.forEach(l => { if (l.a === me.community_name) people.set(l.b, l.people); else if (l.b === me.community_name) people.set(l.a, l.people); });
  const d28 = dayOffset(today, -28), d112 = dayOffset(today, -112), d30 = dayOffset(today, -30);
  return state.communities.filter(c => c.community_name !== me.community_name).flatMap(c => {
    const travel = people.get(c.community_name) >= 2 ? people.get(c.community_name) : null;
    const km = Math.round(clinicKm(+me.lat, +me.lon, +c.lat, +c.lon));
    if (!travel && !(c.poct_start_date && km <= NEARBY_KM)) return [];
    const s = engine.pos.get(c.community_name), alerted = engine.alerts.filter(a => a.community === c.community_name && a.date > d30);
    let status = 'No live data';
    if (s) {
      let recent = 0, usualSum = 0, usualN = 0;
      engine.days.forEach((d, i) => {
        if (!Number.isFinite(s[i])) return;
        if (d > d28 && d <= today) recent += s[i];
        else if (d > d112 && d <= d28) { usualSum += s[i]; usualN++; }
      });
      const usual = usualN ? usualSum / usualN * 28 : NaN;
      status = alerted.length ? 'Above usual' : usual > 0 && recent >= 3 && recent >= 1.5 * usual ? 'Rising' : usual > 0 && recent <= 0.5 * usual ? 'Lower than usual' : 'As usual';
    }
    const since = alerted.reduce((max, a) => a.date > max ? a.date : max, '') || null;
    return [{ community: c.community_name, status, km, people: travel, since, lat: +c.lat, lon: +c.lon }];
  }).sort((a, b) => a.community.localeCompare(b.community));
}

// Expected change in testing over the next weeks, from PoCT tests per live clinic by calendar month.
function clinicSeason(visits, today, weeksAhead = 4) {
  const byMonth = new Map();
  visits.filter(v => v.tested && v.testType === 'PoCT').forEach(v => {
    const m = v.visitDate.slice(0, 7); if (!byMonth.has(m)) byMonth.set(m, { n: 0, communities: new Set() });
    const g = byMonth.get(m); g.n++; if (v.community) g.communities.add(v.community);
  });
  const moy = new Map();
  byMonth.forEach((g, m) => { const k = Number(m.slice(5)); if (!moy.has(k)) moy.set(k, []); moy.get(k).push(g.n / g.communities.size); });
  const avg = k => moy.has(k) ? clinicMean(moy.get(k)) : 1;
  const ahead = Array.from({ length: weeksAhead }, (_, w) => Number(dayOffset(today, 7 * (w + 1)).slice(5, 7)));
  return clinicMean(ahead.map(avg)) / avg(Number(today.slice(5, 7)));
}

function clinicForecast(c, today, season, nearbyUp, an) {
  const recent = clinicWeekGroups(c.filter(v => v.testType === 'PoCT')).filter(g => g.week > dayOffset(today, -56));
  const perWeek = recent.reduce((n, g) => n + g.rows.length, 0) / 8, uplift = nearbyUp ? 1 + NEARBY_UPLIFT : 1, tests4w = perWeek * 4 * season * uplift;
  const repeatRate = (an?.noResult30 || 0) / Math.max(an?.runs30 || 0, 1);
  const r = c.filter(v => v.visitDate > dayOffset(today, -84) && v.testType === 'PoCT');
  const positivity = r.length ? r.filter(v => v.positive).length / r.length : 0.4, orderBy = dayOffset(today, 2);
  return {
    perWeek, season, uplift, tests4w, positivity, orderBy, arrives: dayOffset(orderBy, FREIGHT_LEAD_DAYS),
    cartridges: Math.ceil(tests4w * (1 + repeatRate) * (1 + SAFETY_BUFFER)), courses: Math.ceil(tests4w * positivity * (1 + SAFETY_BUFFER))
  };
}

function clinicPlan(today, td, near, fc, an, imp) {
  const weekday = d => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const nextWeekday = (d, wd) => dayOffset(d, (wd - weekday(d) + 7) % 7 || 7);
  const short = d => clinicDate(d, { day: '2-digit', month: 'short' });
  const up = near.filter(n => n.status === 'Above usual' || n.status === 'Rising'), rows = [];
  if (td.untreated.length) rows.push([today, 'Treat', `Follow up ${td.untreated.length} positive result(s) with no treatment recorded`, "Treat on the spot while it's simple, before sores spread or come back."]);
  if (td.followUp.length) rows.push([dayOffset(today, 1), 'Follow up', `Review ${td.followUp.length} follow-up(s) due${td.secondDose.length ? `, including ${td.secondDose.length} second dose(s)` : ''}`, 'A full course is what clears Strep A for good.']);
  rows.push([fc.orderBy, 'Resources', `Order ${fc.cartridges} test cartridges and ${fc.courses} antibiotic courses`, `Covers the next 4 weeks (~${fc.tests4w.toFixed(0)} tests) with a ${pct(SAFETY_BUFFER)} buffer; arrives about ${short(fc.arrives)}.`]);
  if (up.length) {
    rows.push([dayOffset(today, 3), 'Prepare', 'Add an extra walk-in skin check session', `${up.map(n => n.community).join(' and ')} ${up.length === 1 ? 'is' : 'are'} above usual; people travel between you.`]);
    rows.push([nextWeekday(today, 2), 'Prevent', 'School holiday program or playgroup skin checks', 'Children 5-14 carry most of the risk of rheumatic fever.']);
    rows.push([dayOffset(today, 5), 'Prevent', 'Share a skin sore message on community radio and socials', 'Families come in early when they know what to look for.']);
    rows.push([dayOffset(today, 9), 'Prevent', 'Laundry and bedding wash day with the community laundry', 'Clean clothes and bedding cut spread between family members.']);
  }
  if (an && an.daysToExpiry <= 120) rows.push([dayOffset(today, 4), 'Analyser', `Plan cartridge lot change (lot ${an.tubeLot})`, `Current lot expires ${clinicDate(an.tubeExpiry, { day: '2-digit', month: 'short', year: 'numeric' })}.`]);
  if (an && an.runs30 && an.noResult30 / an.runs30 > 0.05) rows.push([dayOffset(today, 6), 'Analyser', 'Quick refresher on swab collection and loading', `${an.noResult30} of ${an.runs30} runs this month needed repeating.`]);
  rows.push([nextWeekday(today, 4), 'Team', "Friday huddle: share this week's wins", `${imp.sameDay} people treated the same day since PoCT started.`]);
  return rows.map(([date, category, action, why]) => ({ done: false, date, category, action, why })).sort((a, b) => a.date.localeCompare(b.date));
}

const clinicIcsEscape = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function clinicIcs(plan, clinic) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hack for Hearts//Clinic plan//EN'];
  plan.forEach((r, i) => {
    if (r.done || !silverDayValid(r.date)) return;
    const day = r.date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:${day}-${i}@hackforhearts`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${dayOffset(r.date, 1).replace(/-/g, '')}`,
      `SUMMARY:${clinicIcsEscape(`[${r.category}] ${r.action}`)}`, `DESCRIPTION:${clinicIcsEscape(`${r.why} (${clinic})`)}`, 'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
function clinicCsv(plan) {
  // Leading formula characters are neutralised so edited text cannot run as a spreadsheet formula.
  const cell = v => { let s = String(v); if (/^[=+\-@]/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return ['done,date,category,action,why', ...plan.map(r => [r.done, r.date, r.category, r.action, r.why].map(cell).join(','))].join('\n') + '\n';
}
function clinicDownload(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function clinicLoad() {
  const extra = Object.fromEntries(await Promise.all(Object.entries(CLINIC_FILES).map(async ([k, v]) => [k, await load(v)])));
  const response = await fetch(CLINIC_HL7);
  if (!response.ok) throw Error(`Could not load ${CLINIC_HL7}`);
  const base = clinicState.base, visits = clinicVisits({ ...base, outcomes: extra.outcomes });
  const today = visits.reduce((max, v) => v.visitDate > max ? v.visitDate : max, '');
  const { days, pos } = clinicDaily(clinicFeed(clinicParseHl7(await response.text()), extra.runs, state.communities, state.regions));
  const treatment = new Map(base.treatment.map(t => [t.visit_id, t]));
  const labDays = clinicMean(base.tests.filter(t => t.test_type === 'Laboratory culture' && t.result_1 === 'Strep A detected').map(t => clinicNum(treatment.get(t.visit_id)?.days_to_treatment)));
  clinicState.engine = {
    visits, today, days, pos, labDays, runs: extra.runs, alerts: clinicAlerts(days, pos), season: clinicSeason(visits, today),
    dob: new Map(extra.participants.map(p => [p.participant_id, p.date_of_birth])),
    links: clinicLinks(extra.participants, base.visits, new Map(state.communities.map(c => [c.community_id, c.community_name])))
  };
}

function clinicAreaChart(rows) {
  if (!rows.length) return '<p class="check-empty">No same-day PoCT treatments recorded yet.</p>';
  const W = 640, H = 230, L = 46, R = 14, T = 14, B = 30, pw = W - L - R, ph = H - T - B, max = Math.max(1, rows.at(-1).people);
  const x = i => L + (rows.length === 1 ? pw / 2 : i * pw / (rows.length - 1)), y = v => T + ph - v / max * ph;
  const points = rows.map((r, i) => `${x(i)},${y(r.people)}`).join(' ');
  const grid = [0, .5, 1].map(f => `<line x1="${L}" x2="${W - R}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="#dce7ea"/>${svgText(L - 8, y(max * f) + 4, Math.round(max * f), 'end')}`).join('');
  const ticks = [0, Math.floor((rows.length - 1) / 2), rows.length - 1].filter((v, i, a) => a.indexOf(v) === i)
    .map(i => svgText(x(i), H - 8, clinicDate(rows[i].week, { month: 'short', year: 'numeric' }), i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle')).join('');
  const hits = rows.map((r, i) => `<circle cx="${x(i)}" cy="${y(r.people)}" r="4" fill="transparent"><title>Week ending ${dateLabel(r.week)}: ${fmt(r.people)} running total</title></circle>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs><linearGradient id="clinic-area" x1="0" x2="0" y1="1" y2="0"><stop offset="0" stop-color="#fde68a"/><stop offset="1" stop-color="#b91c1c"/></linearGradient></defs>${grid}<polygon points="${x(0)},${y(0)} ${points} ${x(rows.length - 1)},${y(0)}" fill="url(#clinic-area)" opacity=".9"/><polyline points="${points}" fill="none" stroke="#b91c1c" stroke-width="2"/>${hits}${ticks}</svg>`;
}

function clinicWeeklyChart(c, today, fc) {
  const hist = clinicWeekGroups(c.filter(v => v.testType === 'PoCT')).filter(g => g.week > dayOffset(today, -182)).map(g => ({ week: g.week, n: g.rows.length, expected: false }));
  const firstSunday = clinicWeekEnd(dayOffset(today, 1));
  const bars = [...hist, ...[0, 1, 2, 3].map(i => ({ week: dayOffset(firstSunday, 7 * i), n: fc.tests4w / 4, expected: true }))];
  const W = 640, H = 240, L = 40, R = 10, T = 12, B = 30, pw = W - L - R, ph = H - T - B, max = Math.max(1, ...bars.map(b => b.n)), slot = pw / bars.length;
  const y = v => T + ph - v / max * ph;
  const grid = [0, .5, 1].map(f => `<line x1="${L}" x2="${W - R}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="#dce7ea"/>${svgText(L - 8, y(max * f) + 4, Math.round(max * f), 'end')}`).join('');
  const rects = bars.map((b, i) => `<rect x="${L + i * slot + slot * .15}" y="${y(b.n)}" width="${slot * .7}" height="${T + ph - y(b.n)}" rx="3" fill="${b.expected ? '#2563eb' : '#94a3b8'}"><title>Week ending ${dateLabel(b.week)}: ${b.expected ? 'about ' : ''}${Math.round(b.n)} tests${b.expected ? ' expected' : ''}</title></rect>`).join('');
  const step = Math.max(1, Math.ceil(bars.length / 6));
  const labels = bars.map((b, i) => i % step === 0 ? svgText(L + i * slot + slot / 2, H - 8, clinicDate(b.week, { day: 'numeric', month: 'short' }), 'middle') : '').join('');
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${grid}${rects}${labels}</svg>`;
}

function clinicPlanChart(plan) {
  const dated = plan.filter(r => silverDayValid(r.date));
  if (!dated.length) return '<p class="check-empty">No dated plan items.</p>';
  const sorted = dated.map(r => r.date).sort(), from = dayOffset(sorted[0], -1), to = dayOffset(sorted.at(-1), 1), span = Math.max(1, clinicDays(from, to));
  const cats = Object.keys(CAT_COLOURS), W = 920, L = 90, R = 20, T = 10, row = 30, H = T + cats.length * row + 30, pw = W - L - R;
  const x = d => L + clinicDays(from, d) / span * pw, y = cat => T + cats.indexOf(cat) * row + row / 2;
  const rows = cats.map(cat => `<line x1="${L}" x2="${W - R}" y1="${y(cat)}" y2="${y(cat)}" stroke="#edf3f2"/>${svgText(L - 10, y(cat) + 4, cat, 'end')}`).join('');
  const days = []; for (let d = dayOffset(from, 1); d < to; d = dayOffset(d, 1)) days.push(d);
  const step = Math.max(1, Math.ceil(days.length / 10));
  const ticks = days.map((d, i) => i % step === 0 ? svgText(x(d), H - 8, clinicDate(d, { weekday: 'short', day: 'numeric', month: 'short' }), 'middle') : '').join('');
  const dots = dated.map(r => `<circle cx="${x(r.date)}" cy="${y(r.category)}" r="9" fill="${CAT_COLOURS[r.category]}" opacity="${r.done ? .3 : .95}"><title>${esc(dateLabel(r.date))} · ${esc(r.category)}: ${esc(r.action)}. ${esc(r.why)}</title></circle>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${rows}${ticks}${dots}</svg>`;
}

function clinicMap(me, near) {
  const lat = Number(me.lat), [mx, my] = mapProject(me.lon, me.lat);
  const ky = 21 / 110.57, kx = 20 / (111.32 * Math.cos(lat * Math.PI / 180));
  const points = [[mx - 200 * kx, my - 200 * ky], [mx + 200 * kx, my + 200 * ky], ...near.map(n => mapProject(n.lon, n.lat))];
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]), W = 600, H = 440;
  let x0 = Math.min(...xs) - 12, x1 = Math.max(...xs) + 12, y0 = Math.min(...ys) - 12, y1 = Math.max(...ys) + 12;
  if ((x1 - x0) / (y1 - y0) < W / H) { const w = (y1 - y0) * W / H, cx = (x0 + x1) / 2; x0 = cx - w / 2; x1 = cx + w / 2; }
  else { const h = (x1 - x0) * H / W, cy = (y0 + y1) / 2; y0 = cy - h / 2; y1 = cy + h / 2; }
  const k = (x1 - x0) / W;
  const rings = [100, 200].map(r => `<ellipse cx="${mx}" cy="${my}" rx="${r * kx}" ry="${r * ky}" fill="none" stroke="#7f1d1d" stroke-opacity=".35" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>`).join('');
  const arcs = near.filter(n => n.people >= 2).map(n => {
    const [tx, ty] = mapProject(n.lon, n.lat), dx = tx - mx, dy = ty - my;
    return `<path d="M${mx} ${my} Q${(mx + tx) / 2 - dy * .2} ${(my + ty) / 2 + dx * .2} ${tx} ${ty}" fill="none" stroke="${STATUS_COLOURS[n.status]}" stroke-opacity=".8" stroke-width="${Math.min(n.people, 20) / 3 + 1}" vector-effect="non-scaling-stroke"/>`;
  }).join('');
  // Place each label near its dot at the first spot that doesn't overlap an earlier label; far spots get a leader line.
  const placed = [];
  const label = (x, y, text) => {
    const w = text.length * 7.2 * k, h = 15 * k;
    const near = [[x, y - 13 * k], [x, y + 22 * k], [x + w / 2 + 12 * k, y + 4 * k], [x - w / 2 - 12 * k, y + 4 * k]];
    const far = [1, 2, 3, 4].flatMap(i => [[x, y - 13 * k - i * h], [x, y + 22 * k + i * h]]);
    const free = ([lx, ly]) => !placed.some(p => Math.abs(p[0] - lx) < (p[2] + w) / 2 && Math.abs(p[1] - ly) < h);
    const spot = near.find(free) || far.find(free) || near[0];
    placed.push([spot[0], spot[1], w]);
    const leader = near.includes(spot) ? '' : `<line x1="${x}" y1="${y}" x2="${spot[0]}" y2="${spot[1] + (spot[1] < y ? 3 * k : -11 * k)}" stroke="#6b7280" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    return `${leader}<text x="${spot[0]}" y="${spot[1]}" font-size="${12 * k}" text-anchor="middle" class="clinic-map-label">${esc(text)}</text>`;
  };
  const meLabel = label(mx, my, me.community_name);
  const dots = near.map(n => { const [x, y] = mapProject(n.lon, n.lat); return `<circle cx="${x}" cy="${y}" r="${7 * k}" fill="${STATUS_COLOURS[n.status]}" stroke="#fff" stroke-width="2" vector-effect="non-scaling-stroke"><title>${esc(n.community)}: ${esc(n.status)}</title></circle>${label(x, y, n.community)}`; }).join('');
  return `<svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" role="img" aria-label="Map of ${esc(me.community_name)} and nearby communities with their status"><rect x="${x0 - 1000}" y="${y0 - 1000}" width="${x1 - x0 + 2000}" height="${y1 - y0 + 2000}" fill="#fdf0ea"/>${mapOutline()}${rings}${arcs}${dots}<circle cx="${mx}" cy="${my}" r="${9 * k}" fill="#7f1d1d" stroke="#fff" stroke-width="3" vector-effect="non-scaling-stroke"><title>${esc(me.community_name)}</title></circle>${meLabel}</svg>`;
}

function clinicTable(rows) {
  if (!rows.length) return '<p class="check-empty">Nothing in this list.</p>';
  return `<div class="table-wrap"><table><thead><tr><th>Visit</th><th>Participant</th><th>Visit date</th><th>Result</th><th>Treatment</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.visitId)}</td><td>${esc(r.participant)}</td><td>${esc(dateLabel(r.visitDate))}</td><td>${esc(r.result)}</td><td>${esc(r.administered || '—')}</td></tr>`).join('')}</tbody></table></div>`;
}

function clinicPlanRows(plan) {
  return plan.map((r, i) => `<tr><td><input type="checkbox" data-plan-row="${i}" data-plan-field="done" ${r.done ? 'checked' : ''} aria-label="Done: ${esc(r.action)}"></td><td><input type="date" data-plan-row="${i}" data-plan-field="date" value="${esc(r.date)}" aria-label="When"></td><td><span class="clinic-cat" style="background:${CAT_COLOURS[r.category]}">${esc(r.category)}</span></td><td><input type="text" data-plan-row="${i}" data-plan-field="action" value="${esc(r.action)}" aria-label="Action"></td><td class="clinic-why">${esc(r.why)}</td></tr>`).join('');
}

function renderClinic() {
  const view = $('clinic-content'), me = state.communities.find(c => c.community_id === $('clinic-select').value);
  $('filter-summary').textContent = me ? `${me.clinic_name} · own records and nearby status` : 'Choose a clinic';
  if (clinicState.error) { view.innerHTML = `<div class="error">${esc(clinicState.error)}</div>`; return; }
  if (!clinicState.engine) {
    view.innerHTML = '<p class="check-empty">Loading clinic records and analyser feed…</p>';
    clinicState.loading ??= clinicLoad().catch(e => { clinicState.error = `Could not load the clinic data. ${e.message}`; console.error(e); }).then(() => { if (state.activeView === 'clinic') update(); });
    return;
  }
  if (!me) { view.innerHTML = '<p class="check-empty">Choose a clinic.</p>'; return; }
  const e = clinicState.engine, today = e.today;
  const c = clinicOwn(e.visits, e.dob, me.community_id);
  const imp = clinicImpact(c, me.poct_start_date, e.labDays), td = clinicTodo(c, today), an = clinicAnalyser(e.runs, me.clinic_name, today);
  const near = clinicNearby(me, e, today), up = near.filter(n => n.status === 'Above usual' || n.status === 'Rising');
  const fc = clinicForecast(c, today, e.season, up.length > 0, an);
  if (!clinicState.plans.has(me.community_id)) clinicState.plans.set(me.community_id, clinicPlan(today, td, near, fc, an, imp));
  const plan = clinicState.plans.get(me.community_id), wins = clinicWins(c, today);
  const tiles = [
    [fmt(Math.round(imp.daysAvoided)), "days of infection that didn't have to wait for a lab result"],
    [`${clinicFixed(imp.daysBefore)} → ${clinicFixed(imp.daysNow)}`, `days from swab to treatment (${imp.baselineLabel} → now)`],
    [fmt(imp.kids), 'children aged 5-14 tested on the spot, the age group most at risk of rheumatic fever'],
    [fmt(imp.negativesSpared), "people with a negative result spared antibiotics they didn't need"]
  ];
  const cards = [
    td.untreated.length ? ['#dc2626', td.untreated.length, 'positive result(s) with no treatment recorded yet'] : ['#16a34a', 0, 'positives waiting for treatment: all caught up'],
    ['#f59e0b', td.followUp.length, `follow-up(s) due, ${td.secondDose.length} with a second dose planned`],
    ['#0d9488', an?.noResult30 || 0, `of ${an?.runs30 || 0} analyser runs this month needed a repeat`],
    ['#2563eb', fc.cartridges, `test cartridges to order by ${clinicDate(fc.orderBy, { weekday: 'short', day: '2-digit', month: 'short' })}`]
  ];
  const nearList = near.map(n => {
    const meta = [`${n.km} km away`];
    if (n.people >= 2) meta.push(`${n.people} people travel between you`);
    if (n.since) meta.push(`since ${clinicDate(n.since, { day: '2-digit', month: 'short' })}`);
    return `<div class="clinic-near" style="border-left-color:${STATUS_COLOURS[n.status]}"><b>${esc(n.community)}</b> · <span class="clinic-status"><i style="background:${STATUS_COLOURS[n.status]}"></i>${esc(n.status)}</span><div class="clinic-meta">${esc(meta.join(' · '))}</div></div>`;
  }).join('') || '<p class="check-empty">No linked or nearby PoCT communities.</p>';
  const reasons = [`usual ${fc.perWeek.toFixed(1)} tests a week`, `season ×${fc.season.toFixed(2)}`];
  if (fc.uplift > 1) reasons.push(`nearby buffer ×${fc.uplift.toFixed(2)}`);
  const longDate = d => clinicDate(d, { weekday: 'long', day: '2-digit', month: 'long' });
  view.innerHTML = `
<div class="clinic-hero"><div class="clinic-date">${esc(clinicDate(today, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }))} · ${esc(me.clinic_name)}</div>
<h2>${fmt(imp.sameDay)} people treated for Strep A on the same day they walked in</h2>
<p>since point-of-care testing arrived in ${esc(clinicDate(imp.start, { month: 'long', year: 'numeric' }))}. Each one is one less chance of a repeat infection turning into rheumatic fever.</p>
<div class="clinic-chain"><span class="clinic-step stop">Strep A · you stop it here</span><span>→</span><span class="clinic-step faded">Rheumatic fever</span><span>→</span><span class="clinic-step faded">Rheumatic heart disease</span></div></div>
<div class="clinic-grid4">${tiles.map(([big, lbl]) => `<div class="clinic-tile"><strong>${esc(big)}</strong><span>${esc(lbl)}</span></div>`).join('')}</div>
<div class="clinic-split"><article class="panel"><h3>Your same-day treatments since PoCT</h3><div class="clinic-chart" role="img" aria-label="Running total of PoCT positives treated the same day, by week">${clinicAreaChart(clinicCumulative(c))}</div></article>
<article class="panel"><h3>Wins worth sharing</h3>${(wins.length ? wins : ['Keep going: every same-day treatment counts.']).map(w => `<div class="clinic-win">${esc(w)}</div>`).join('')}</article></div>
<h2 class="clinic-section">Today</h2>
<div class="clinic-grid4">${cards.map(([colour, big, lbl]) => `<div class="clinic-todo" style="background:${colour}"><strong>${esc(big)}</strong><span>${esc(lbl)}</span></div>`).join('')}</div>
<details class="panel clinic-lists"><summary>Open the lists (clinic staff only)</summary><p class="method-note">Your own clinic's records from the last 21 days. Nothing here leaves the clinic.</p><h3>No treatment recorded</h3>${clinicTable(td.untreated)}<h3>Follow-ups due</h3>${clinicTable(td.followUp)}</details>
<h2 class="clinic-section">Around you</h2>
<div class="clinic-split"><article class="panel"><div class="clinic-map">${clinicMap(me, near)}</div><p class="method-note">Rings at 100 and 200 km. Lines show where people travel between communities. Neighbours share a status against their own usual level, never their numbers: their data, their say.</p></article>
<div>${up.length ? `<div class="clinic-banner alert"><b>${up.length} nearby ${up.length === 1 ? 'community is' : 'communities are'} above usual.</b> Expect more sores to walk in over the next few weeks. Your plan below includes extra testing and outreach.</div>` : '<div class="clinic-banner ok">Nearby communities are at their usual level.</div>'}${nearList}</div></div>
<h2 class="clinic-section">Get ready for the next 4 weeks</h2>
<div class="clinic-split"><article class="panel"><div class="legend"><span><i style="background:#94a3b8;height:10px"></i> Tests done</span><span><i style="background:#2563eb;height:10px"></i> Expected</span></div><div class="clinic-chart" role="img" aria-label="PoCT tests per week over the last 26 weeks and expected tests for the next 4 weeks">${clinicWeeklyChart(c, today, fc)}</div></article>
<div><div class="clinic-order"><div>Order by <b>${esc(longDate(fc.orderBy))}</b> so it arrives about ${esc(clinicDate(fc.arrives, { day: '2-digit', month: 'long' }))}</div><strong>${fc.cartridges} test cartridges · ${fc.courses} antibiotic courses</strong><div>Expecting about ${fc.tests4w.toFixed(0)} tests and ${(fc.tests4w * fc.positivity).toFixed(0)} positives (${esc(reasons.join(' × '))}, plus a ${pct(SAFETY_BUFFER)} safety margin).</div></div>
${an ? `<p class="method-note">Analyser ${esc(an.device)}: cartridge lot ${esc(an.tubeLot)} expires ${esc(clinicDate(an.tubeExpiry, { day: '2-digit', month: 'short', year: 'numeric' }))} (${an.daysToExpiry} days).</p>` : ''}</div></div>
<h2 class="clinic-section">Your plan</h2>
<article class="panel"><div id="clinic-plan-chart" class="clinic-chart" role="img" aria-label="Plan items by date and type">${clinicPlanChart(plan)}</div>
<div class="table-wrap"><table class="clinic-plan-table"><thead><tr><th>Done</th><th>When</th><th>Type</th><th>Action</th><th>Why</th></tr></thead><tbody>${clinicPlanRows(plan)}</tbody></table></div>
<div class="clinic-actions"><button type="button" class="primary" data-clinic-download="ics">Add to calendar (.ics)</button><button type="button" data-clinic-download="csv">Download plan (CSV)</button></div></article>
<p class="method-note">Suggestions only: your team decides what goes ahead. Statuses compare each community with its own recent past and are not a diagnosis, ranking or confirmed outbreak. Synthetic data (Hack for Hearts synthetic dataset, Interfuze).</p>`;
}

function prepareClinicData(data) {
  clinicState.base = { visits: data.visits, tests: data.tests, treatment: data.treatment };
  const select = $('clinic-select');
  state.communities.filter(c => c.poct_start_date).sort((a, b) => a.clinic_name.localeCompare(b.clinic_name)).forEach(c => select.add(new Option(c.clinic_name, c.community_id)));
  const preferred = state.communities.find(c => c.clinic_name === 'Boab Hill Clinic' && c.poct_start_date);
  if (preferred) select.value = preferred.community_id;
}

function setupClinic() {
  $('clinic-tab').tabIndex = -1;
  $('clinic-select').addEventListener('change', update);
  $('reset-button').addEventListener('click', () => {
    if (state.activeView !== 'clinic') return;
    const preferred = state.communities.find(c => c.clinic_name === 'Boab Hill Clinic' && c.poct_start_date);
    if (preferred) $('clinic-select').value = preferred.community_id;
    update();
  });
  const edit = event => {
    const input = event.target.closest('[data-plan-field]');
    if (!input) return;
    const plan = clinicState.plans.get($('clinic-select').value), row = plan?.[Number(input.dataset.planRow)];
    if (!row) return;
    row[input.dataset.planField] = input.type === 'checkbox' ? input.checked : input.value;
    $('clinic-plan-chart').innerHTML = clinicPlanChart(plan);
  };
  $('clinic-view').addEventListener('input', edit);
  $('clinic-view').addEventListener('change', edit);
  $('clinic-view').addEventListener('click', event => {
    const button = event.target.closest('[data-clinic-download]');
    if (!button) return;
    const me = state.communities.find(c => c.community_id === $('clinic-select').value), plan = clinicState.plans.get(me?.community_id);
    if (!plan) return;
    const file = me.community_name.replace(/[^\w-]+/g, '_');
    if (button.dataset.clinicDownload === 'ics') clinicDownload(clinicIcs(plan, me.clinic_name), `${file}_plan.ics`, 'text/calendar');
    else clinicDownload(clinicCsv(plan), `${file}_plan.csv`, 'text/csv');
  });
}
