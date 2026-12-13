// PMP-11 / PMP-27: shared rules for the synthetic wellness sample fixtures.
// Used by the generator, by validate.cjs and by the app tests, so the expected
// outcome of every scenario is checked in one place.
//
// The ranges mirror schemas/wellness-wearable.schema.json. They decide only
// whether a reading is physically plausible input. They are NOT clinical
// thresholds: what counts as "elevated" or "stale" is left to the approved
// rules in PMP-180 / PMP-242 and is deliberately not encoded here.

const METRICS = {
  steps: { unit: "steps", min: 0, max: 100000 },
  sleep: { unit: "hours", min: 0, max: 24 },
  heart: { unit: "bpm", min: 0, max: 300 },
  heartSample: { unit: "bpm", min: 25, max: 250 },
};

/**
 * Classify every sample in a scenario.
 * accepted - valid and usable
 * flagged  - valid but marked low quality by the source; keep, label it
 * rejected - unknown metric, wrong unit, out of range, or a duplicate
 */
function classifyWellnessSamples(samples) {
  const seenIds = new Set();
  const seenSlots = new Set();
  return samples.map((sample) => {
    const rule = METRICS[sample.metric];
    let status = "accepted";
    let reason = "ok";
    const slot = `${sample.metric}@${sample.offsetMinutes}`;
    if (!rule) [status, reason] = ["rejected", "unknown-metric"];
    else if (sample.unit !== rule.unit) [status, reason] = ["rejected", "unit-mismatch"];
    else if (typeof sample.value !== "number" || !Number.isFinite(sample.value) || sample.value < rule.min || sample.value > rule.max)
      [status, reason] = ["rejected", "out-of-range"];
    else if (seenIds.has(sample.id) || seenSlots.has(slot)) [status, reason] = ["rejected", "duplicate"];
    else if (sample.quality === "low") [status, reason] = ["flagged", "low-quality"];
    seenIds.add(sample.id);
    if (status !== "rejected" || reason === "duplicate") seenSlots.add(slot);
    return { id: sample.id, status, reason };
  });
}

function summarize(results) {
  const counts = { accepted: 0, flagged: 0, rejected: 0 };
  for (const r of results) counts[r.status] += 1;
  return counts;
}

const WEEK_MINUTES = 7 * 1440;

/** Errors when a scenario's declared `expect` counts do not match the classifier. */
function checkSampleScenarios(bundle) {
  const errors = [];
  // The demo week's previous week must be fully usable and lie entirely in the week before.
  const previous = bundle.demoPreviousWeek?.samples ?? [];
  const rejected = classifyWellnessSamples(previous).filter((r) => r.status !== "accepted");
  if (rejected.length) errors.push(`wellness/samples.json.demoPreviousWeek: ${rejected.length} sample(s) not accepted`);
  if (previous.some((s) => s.offsetMinutes < -WEEK_MINUTES || s.offsetMinutes >= 0))
    errors.push("wellness/samples.json.demoPreviousWeek: every offset must lie in the week before (-10080 to -1)");
  const ids = new Set();
  bundle.scenarios.forEach((scenario, i) => {
    const field = `wellness/samples.json.scenarios[${i}]`;
    if (ids.has(scenario.id)) errors.push(`${field}.id: duplicate ID '${scenario.id}'`);
    ids.add(scenario.id);
    const got = summarize(classifyWellnessSamples(scenario.samples));
    for (const key of Object.keys(got))
      if (got[key] !== scenario.expect[key])
        errors.push(`${field} '${scenario.id}': expected ${scenario.expect[key]} ${key}, classifier found ${got[key]}`);
    if (scenario.sourceState !== "connected" && scenario.samples.length)
      errors.push(`${field} '${scenario.id}': a ${scenario.sourceState} source cannot supply samples`);
  });
  return errors;
}

/** Errors for the synthetic emotional-pattern observations: unique IDs and consistent corrections. */
function checkSampleObservations(bundle) {
  const errors = [];
  const ids = new Set();
  bundle.observations.forEach((o, i) => {
    const field = `wellness/sample-observations.json.observations[${i}]`;
    if (ids.has(o.id)) errors.push(`${field}.id: duplicate ID '${o.id}'`);
    ids.add(o.id);
    if ((o.status === "Corrected") !== Boolean(o.correctedLabel))
      errors.push(`${field}: correctedLabel is required for, and only for, status Corrected`);
    if (o.correctedLabel && o.correctedLabel === o.predictedLabel)
      errors.push(`${field}: correctedLabel must differ from predictedLabel`);
  });
  return errors;
}

/**
 * Turn relative offsets into timestamps for a given week.
 * weekStart = local Monday 00:00 in ms (use weekDays(clock, period)[0] from trends.ts).
 */
function materializeWellnessSamples(scenario, weekStart) {
  return scenario.samples.map((s) => ({ ...s, timestamp: weekStart + s.offsetMinutes * 60000 }));
}

module.exports = {
  METRICS,
  classifyWellnessSamples,
  summarize,
  checkSampleScenarios,
  checkSampleObservations,
  materializeWellnessSamples,
};
