# Silver: PoCT rollout review

The **PoCT impact & checks** tab adds descriptive rollout comparisons, quiet-record checks and an auditable quality review. All data and places are synthetic.

## Controls and dates

The selected community/region limits the rollout communities and the record checks. Controls can come from outside that selection: same region is preferred, then same state/territory, then other program regions. Communities outside the Strep A program are excluded. Blank rollout dates mean a program community remained on laboratory testing and can be a control.

Silver has its own review date and 90- or 180-day before/after window. Overview date filters do not apply to the rollout analysis. Review dates cannot exceed 15 December 2025, the latest sample date. The date is a retrospective event-date cutoff; the dataset cannot reconstruct exactly what a clinic knew at that time.

For each rollout on date `R` with window `W`:

- Treatment before: `R-W` through `R-1`, inclusive.
- Treatment after: `R` through `R+W-1`, inclusive.
- ARF before: the same pre-rollout window.
- ARF after: `R+42` through `R+42+W-1`, inclusive.

The 42-day offset is an explicit exploratory lag assumption, not a fitted or clinically validated effect period. Complete windows are required. Treatment and ARF controls are selected separately; each control must remain without PoCT through its respective outcome endpoint. Controls need testing records in both testing windows. Selection uses data availability and geography, not a favourable outcome.

## Outcomes and arithmetic

**Treatment** is the median recorded visit-to-treatment days among tests with a positive first result and consistent visit/treatment dates, numeric non-negative days, and treatment dated on or before the review date. Missing timing is excluded, not interpreted as no treatment. Repeats and cultures do not change the first-result cohort definition. Sampling deviations remain in the cohort with a separate review flag.

**ARF** includes Definite and Probable episodes, including first and recurrent episodes. Possible and blank certainty are excluded. Duplicate episode IDs are not counted twice. ARF location is joined through `patient_id` to the registered community in `patients.csv`; community at the historic onset is not available. Episode counts are divided by the sum of the selected communities' fixed synthetic `communities.population`, multiplied by 1,000. These are window-specific episode rates, not annual rates or individual infection-to-ARF risks. We do not infer that a positive test caused a later ARF episode.

Within each rollout comparison:

`difference = (enabled after - enabled before) - (control after - control before)`

Negative values mean the outcome changed less/more downwards in the enabled group. For multiple rollout communities, the four cell summaries are averaged with equal rollout weights, using only rollout comparisons with all four cells present for that outcome. Treatment cells are medians; this descriptive difference of changes is **not** a fitted causal difference-in-differences estimate. A control can be reused in different rollout windows; repeated control-window observations are not independent evidence. Treatment and ARF can have different eligible rollout sets, and the screen reports both counts.

No confidence interval, statistical significance, adjusted effect, causal attribution or community ranking is presented. Testing practices, seasonal changes, migration, baseline differences, selection of geography and fixed population denominators can affect the results. Treatment cells with fewer than 10 timed positive tests and ARF cells with fewer than 10 episodes receive a small-sample label; these are disclosure thresholds, not clinical rules.

## Quiet-record checks

Only Strep A program communities are monitored. For the 14 days ending on the review date:

1. Count recorded tests in those 14 days.
2. Count tests in the immediately preceding 84 days.
3. Expected count = baseline count × 14 / 84.
4. Flag only when the full baseline exists, at least 3 tests are expected, and the recent count is at most 25% of expectation.

Results and flags are listed alphabetically, not ranked. This heuristic identifies a pattern to check; it cannot distinguish fewer presentations from changed testing, an outage or missing reporting. Low-volume and incomplete baselines are labelled limited rather than flagged. It is not a disease outbreak threshold or resource-priority score.

## Data quality

For the last 90 available days up to the review date, show:

- Broken test/visit/community joins and duplicate test IDs.
- Results still unreadable after the repeat/available culture fallback.
- Positive first results missing treatment timing.
- Treatment dates after the review date, listed separately as not yet observed.
- Negative/non-numeric days or disagreement with visit/treatment dates.
- Recorded sampling protocol deviations.
- Missing/non-numeric/negative result turnaround.
- PoCT recorded before its community's rollout date (or without a recorded rollout).

Invalid or missing sample/visit dates cannot be assigned to a review period and are checked across the selected scope's entire available history. Checks can overlap; the headline is the number of distinct affected test records. Duplicate test IDs, broken joins and invalid sample/visit dates are excluded from impact and quiet-record calculations. Usable treatment timing has additional consistency checks. These checks do not guarantee that every remaining record is correct.

## Source-checked demonstration

**Boab Hill, 90-day windows, review 15 December 2025:**

- Rollout: 1 August 2023.
- Before: 3 May–31 July 2023; treatment after: 1 August–29 October 2023.
- Treatment controls: Quandong Bay and Bloodwood Valley, neither enabled during that treatment window.
- Treatment medians: Boab Hill 4 → 0 days (17 / 14 timed positive tests); controls 4 → 4 days (39 / 37 timed positive tests).
- Observed difference in median changes: −4 days.
- ARF after: 12 September–10 December 2023. Bloodwood Valley remains eligible for this later control window; Quandong Bay does not.
- ARF episode counts: Boab Hill 6 → 8; Bloodwood Valley 5 → 6. There is no implied matching reduction in ARF.

**Quiet-record example: All locations, review 30 June 2025:** Paperbark Point has 1 test in 14 days versus 5.5 expected; Red Gum Beach has 0 versus about 3.17. Neither is assigned a disease risk or urgency rank.

## Validation

Run from the repository root:

```bash
node --test bronze-dashboard/tests/silver.test.cjs
```

The tests cover complete calendar windows, endpoint-specific untreated controls, lagged follow-up, source-checked medians and ARF counts, paired aggregation, certainty/duplicate handling, historical quiet flags, insufficient baselines, resolved versus unresolved results, missing/inconsistent/future treatment timing, invalid dates and exact-date overview regression checks.

Before interpreting or sharing an output, a clinic manager checks the groups, windows, denominators and flags with a clinician. A community's governance process would be required for real-world data or use.
