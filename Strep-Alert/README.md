# Strep Alert

**One line:** A community-centred view of synthetic Strep A testing, treatment timing and regional initiative context for an RHD clinic team, plus a single-clinic “My clinic” page for day-to-day follow-up and planning.

## Handover for judges

- **For whom and what:** Clinic and RHD teams select their community or region and a date range, review the number of participants with positive first results, testing and positivity trends, treatment timing and recorded initiatives. The view focuses on one selected community or region and its changes through time. On **My clinic**, a PoCT clinic sees its own same-day treatment record, positives with no treatment recorded, follow-ups due, analyser repeats, neighbours' status against their own usual level, and a suggested 4-week plan it can edit and export.
- **Where a person says yes:** The clinic manager checks the selected view, denominators and missing data with a clinician before using or sharing a readout. Any outreach or resource decision belongs to the local team, in discussion with the community. This is a proposed workflow; the prototype does not implement an approval step. Real-world use would also require community governance and approval.
- **How we used the data:** All people and places are synthetic. We join tests, visits, communities, regions and treatment using IDs, and use regional initiative dates as context. Counts are test rows by sample-collection month (visit month if absent). People are distinct participant IDs with a positive first result at the selected clinic/community in the period, not people currently infected or all affected residents. Positivity is first-result positives divided by readable first results; invalid, indeterminate, aborted and missing first results are excluded from this denominator, but remain in test counts. Repeat and culture results do not alter the first-result measure. Treatment timing is the median recorded visit-to-treatment days among positive first results with a non-negative numeric interval; missing timing is excluded, not interpreted as no treatment. Months without readable results are gaps, not zero positivity.
- **What we would not claim:** Test positivity is not population infection rate. Testing volume is not infection incidence. The regional activities file does not establish what happened in an individual community, and changes around an initiative do not establish its effect. This historical synthetic data cannot establish a current outbreak, hotspot or resource priority. On My clinic, “Above usual” and “Rising” compare a community only with its own recent analyser results; they are prompts for the clinic team to check, not an outbreak declaration, and neighbours' counts are never shown or ranked. The cartridge and antibiotic estimate is a simple stock-planning aid (recent weekly tests × seasonal ratio × buffers), not a forecast of infection, and every plan item is a suggestion the team accepts, edits or drops. Cross-region differences may reflect different testing practices. No community ranking, clinical diagnosis or triage is provided.
- **Not available:** Weather data, verified travel distances and travel times, current surveillance data and a locally agreed outbreak definition. Community coordinates are synthetic and cannot support real-world routing or priority decisions. Future work needs relevant data, validation, community governance and clinical oversight.
- **GitHub:** https://github.com/HannahLZY/CEO-CTO
- **Demo:** Run locally using the instructions below; no public demo has been deployed.

Dataset credit: **Hack for Hearts synthetic dataset, Interfuze**, CC BY-NC 4.0. Do not enter real patient or community data into this prototype.

## Run locally

From the repository root:

```bash
python3 -m http.server 8000
```

Open [http://localhost:8000/bronze-dashboard/](http://localhost:8000/bronze-dashboard/). An HTTP server is needed to load CSVs; opening the HTML as a file will not work. No packages or build step are required.

## Two-minute demo

1. Select a community and period. Show distinct positive participants, test positivity and the plain-English readout.
2. Select a community on the map, adjust the date range and open the monthly figures to inspect its trends, denominators and gaps.
3. Review secondary prophylaxis by selected community or region: share of register patients meeting the 80% BPG target, injections given on time or late, and the yearly delivery-band mix. Switch the map colour to “BPG ≥80%” to compare communities.
4. Show treatment timing and recorded regional initiatives. Explain that the team checks local context before taking action and that the display cannot establish causation.
5. Open **My clinic** (Boab Hill Clinic). Show same-day treatments since PoCT, today's to-do cards, nearby status on the map, the stock estimate, then tick off or edit a plan item and download it as a calendar file.

## Interactive map

The map uses the synthetic latitude/longitude fields in `communities.csv`, with a local Australia outline from [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) (public domain; `ne_110m_admin_0_countries`). The outline is bundled in `australia.geojson`, so there is no external map service or API key at runtime. Click a community, use the keyboard, or use the community dropdown to select it. Marker sizes show recorded test counts during the selected period; the size legend rescales with that period. Marker colour shows first-result positivity on a fixed 0–100% scale. Grey symbols indicate no readable results. A dark outer ring indicates selection and preserves the positivity colour inside. The sidebar’s monthly bar chart switches between tests and distinct participants with positive first results. People are deduplicated within each month; monthly counts should not be added to infer the distinct total for the entire period. Clicking the treatment median opens the treatment trend. It is not an urgency, outbreak or hotspot score. Use “Focus selected region” to separate nearby markers. The detail panel and trends use the same date filters and first-result definitions as the map. Synthetic coordinates are for exploration and cannot support real-world routing.

## Exact-date filters and trend intervals

Date filters include both selected dates and apply to sample collection dates (visit date fallback). Available testing dates are 1 January 2023 through 15 December 2025. Auto uses daily bins for up to 62 days and monthly bins for longer periods; Daily and Monthly can also be selected explicitly. The map, sidebar, trend charts, table and summary use the same filtered cohort. Empty dates have zero recorded tests and unknown positivity/treatment timing. The summary compares equal-length adjacent windows inside the selected range (30 days per window for ranges of at least 60 days; 7 for ranges of at least 14 days; otherwise half the selected range). Activity overlap uses exact dates. Monthly endpoint bins may cover partial months. Treatment intervals remain in days because the supplied treatment data has dates, not administration times.

Secondary prophylaxis joins `adherence_summary.csv` and `prophylaxis_doses.csv` to the patient's registered community and region. Headline figures use calendar years overlapping the selected dates. “Met 80% target” is the share of patient-years with `met_80pct_target = Y`; injections given counts `Given` (on time) plus `Given Late` over scheduled doses with a known status. The chart shows AIHW delivery bands for 2023–2025; the yearly table covers all recorded years. The map's BPG colour uses the same patient-year share. Figures are descriptive and do not indicate current treatment or clinical eligibility.

## Silver: PoCT impact & checks

Select **PoCT impact & checks** to review 90- or 180-day before/after rollout windows against same-calendar-date, not-yet-enabled program communities. The view includes treatment timing, lagged ARF episode rates, quiet testing-record flags and record-quality checks. Silver uses its own review date. Full definitions, limitations, source-checked examples and validation instructions are in [SILVER_METHOD.md](SILVER_METHOD.md).

Demo: choose Boab Hill and review 15 December 2025 for the rollout comparison; choose All locations and review 30 June 2025 for two historical quiet-record flags. Clinic manager/clinician review is required before interpreting or sharing findings; these synthetic comparisons are descriptive, not causal estimates.

## My clinic

Select **My clinic** and choose a clinic with PoCT. “Today” is the last visit date in the data (15 December 2025). Extra files load the first time the tab opens: `gas_outcomes.csv`, `gas_participants.csv`, `gas_poct_runs.csv` and `gas_poct_hl7_messages.txt`.

- **Own records:** tested visits at the clinic's community, using the final result (repeat, then first result, then lab culture). Same-day means a positive PoCT test with treatment recorded at 0 days. The “before” treatment time is the clinic's own pre-PoCT mean when it has at least 10 treated positives, otherwise the program-wide lab-culture mean.
- **Today:** positives in the last 21 days with no treatment recorded, and referrals without a completed follow-up. Missing treatment may be a recording gap. Participant IDs are shown for the clinic's own staff; the prototype has no access control.
- **Analyser feed:** HL7 messages are de-duplicated by message ID, placed in a community through the device serial, and dated in clinic local time.
- **Around you:** communities linked by at least 2 travelling participants, or PoCT communities within 200 km. “Above usual” means a Poisson alert (p < 0.01, at least 3 positives in 7 days, versus the community's own prior 84 days) in the last 30 days; “Rising” and “Lower than usual” compare the last 28 days with the previous 84.
- **Plan:** items are generated from the cards above; dates and actions can be edited, done items are excluded from the `.ics` export, and nothing is saved after the page is closed.
