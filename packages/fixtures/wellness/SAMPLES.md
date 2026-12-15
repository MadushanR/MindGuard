# Synthetic wellness samples (PMP-27, PMP-11)

`samples.json` holds deterministic, **synthetic** wearable readings for testing and demos. It contains no real health
records. It does not replace `wearable.json`, which is still the default 7-day demo week on the dashboard. The app's
Data Sources screen has a **Sample scenario** picker that feeds any scenario to Trends and Export/Share through
`apps/mobile/src/features/wellness/samples.ts`.

The same generator also writes `sample-observations.json`: synthetic conversation observations (emotion labels) for
this week and last week. Trends shows them in Emotional patterns as read-only, labelled "Sample" cards; they are never
written to a user's saved observations.

## Commands

```bash
npm run generate:wellness     # regenerate samples.json and sample-observations.json from the seeded generator
npm run validate:fixtures     # fails if either file is stale or any scenario breaks its expectation
npm test                      # includes features/wellness/__tests__/samples.test.ts
```

Same seed and parameters always produce the same files. To change the data, edit `SEED` or `PARAMS` in
`scripts/generate-wellness-samples.mjs` and regenerate. Never hand-edit `samples.json` or `sample-observations.json`.
Previous weeks use `SEED + 1` and observations `SEED + 2`, separate streams, so changing them never alters this week's
scenario values.

## Last week

`normal-week`, `elevated-cluster`, `missing-days`, `stale-reading` and `noisy-signal` also hold a complete, ordinary
previous week (77 samples each: daily steps, sleep, resting heart rate and daytime heart samples, all accepted) at
negative offsets, `-10080` to `-1`. Their `expect.accepted` counts include it. `invalid-records`, `duplicate-submission`
and `no-watch` have no previous week. `demoPreviousWeek` is last week for the original demo week in `wearable.json`
(daily records only), and validation requires all of it to be accepted and inside the previous week.

## Format

Each sample has `id`, `metric` (`steps`, `sleep`, `heart` = resting bpm, `heartSample` = a daytime bpm reading), `unit`,
`value`, `offsetMinutes` (minutes from the scenario week's local Monday 00:00; negative is the week before) and
`quality` (`good` or `low`).
`materializeWellnessSamples(scenario, weekStart)` turns offsets into timestamps, for example with
`weekDays(clock, "This week")[0]` from `apps/mobile/src/features/wellness/trends.ts`.

`classifyWellnessSamples(samples)` marks each sample `accepted`, `flagged` (source-reported low quality) or `rejected`
(unknown metric, wrong unit, out of physical range, or duplicate ID / duplicate metric+minute). Every scenario declares
the counts it must produce, and validation fails if the classifier disagrees.

## Scenarios

| id | What it tests | Jira |
|---|---|---|
| `normal-week` | Baseline week, all metrics | PMP-27, PMP-12, PMP-124 |
| `elevated-cluster` | Three high heart readings within 20 minutes on Wednesday | PMP-244, PMP-242, PMP-170 |
| `missing-days` | No steps Thu–Fri, no sleep Sat: show as unavailable, never zero | PMP-12 |
| `stale-reading` | Sync stopped Tuesday; evaluated Sunday evening | PMP-27, PMP-170, PMP-162 |
| `noisy-signal` | Two low-quality motion spikes | PMP-170, PMP-178 |
| `invalid-records` | 5 malformed or out-of-range records, 2 valid | PMP-11, PMP-142, PMP-178 |
| `duplicate-submission` | Retried upload with a repeated ID and a repeated metric+minute | PMP-157 |
| `no-watch` | Disconnected source, no samples | PMP-122, PMP-163 |

## Simulated wearable import (PMP-124)

The app never reads these samples directly. `apps/mobile/src/features/wellness/ingestion.ts` replays each scenario
as a simulated Wear OS watch, using the contract in `packages/contracts/src/wellness-ingestion.ts`
(`mindguard.wellness-ingestion/v1`):

| Metric | Simulated source | Record type |
|---|---|---|
| steps | Health Connect | `StepsRecord` |
| sleep | Health Connect | `SleepSessionRecord` |
| heart (resting) | Health Connect | `RestingHeartRateRecord` |
| heart samples | Health Services | `HeartRate` |

Every record carries its source (kind, record type, data origin `com.mindguard.simulated`, device, `simulated: true`)
and ISO start and end times. Ingestion runs before any trend is built. It rejects a record that is malformed, has no
simulated source, has an invalid or backwards time, or is for a metric the user did not allow. It then applies the
same range, unit, quality and duplicate checks as `classifyWellnessSamples`. Accepted and flagged records keep their
source and timestamps.

Simulation is the project baseline. No watch, Health Connect, Health Services or other platform API is called, and
nothing here is a real reading.

### Watch-free fallback

When the watch is disconnected, sync is paused or every metric is turned off, the source reports `UNAVAILABLE` or
`PERMISSION_DENIED` and ingestion returns `fallback: "WATCH_FREE"` with no records. No watch data reaches trends or
sharing. Data Sources says so, and conversations and support resources keep working without a watch.

## What is deliberately not encoded

The range checks only reject physically implausible input. They are **not** clinical thresholds. Whether a reading is
"elevated", how close readings must be to count as one episode, and how old a reading may be before it is stale are left
to the approved rules (PMP-180, PMP-242). The `elevated-cluster` and `stale-reading` scenarios supply inputs for those
rules without deciding them.

## Calibration

`PARAMS` uses plausible adult defaults (about 7,500 steps/day, 7.2 h sleep, resting heart rate about 64 bpm). To make the
distributions more realistic, you may compute summary statistics (mean and standard deviation per metric) from a public
research dataset such as PMData (Thambawita et al., 2020; Fitbit data from 16 participants) and copy only those numbers
into `PARAMS`, with a citation in this file. Do not commit or bundle any rows from such a dataset: they are real
participants' recordings, and the project plan (PMP-11, PMP-167) allows synthetic data only.
