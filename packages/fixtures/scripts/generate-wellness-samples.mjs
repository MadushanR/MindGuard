#!/usr/bin/env node
// PMP-27: generate deterministic synthetic wellness and wearable samples.
//
//   npm run generate:wellness            writes packages/fixtures/wellness/samples.json
//   npm run generate:wellness -- --check fails if the committed file is out of date
//
// Same seed + same parameters = byte-identical output. No real health records
// are read or stored. Distribution parameters are plausible adult defaults; see
// wellness/SAMPLES.md for how to recalibrate them.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { classifyWellnessSamples, summarize } = require("../wellness-samples.cjs");
const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, "..", "wellness", "samples.json");
const OUT_OBSERVATIONS = join(here, "..", "wellness", "sample-observations.json");

const SEED = 20261208;
// Separate streams, so adding previous weeks and observations leaves this week's values unchanged.
const PREVIOUS_WEEK_SEED = SEED + 1;
const OBSERVATION_SEED = SEED + 2;
const WEEK = 7 * 1440;
const PARAMS = {
  steps: { mean: 7500, sd: 1800, weekendShift: 1200, min: 800 },
  sleep: { mean: 7.2, sd: 0.6, step: 0.25, min: 4.5, max: 9.5 },
  restingHeart: { mean: 64, sd: 2.5 },
  daytimeLift: { mean: 14, sd: 6, min: 2 }, // bpm above resting for daytime samples
  daytimeHours: [8, 10, 12, 14, 16, 18, 20, 22],
};

// mulberry32: tiny deterministic PRNG, identical in every JS runtime.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function normal(rand, mean, sd) {
  const u = Math.max(rand(), 1e-12);
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const at = (day, hour, minute = 0) => day * 1440 + hour * 60 + minute;
const sample = (id, metric, value, offsetMinutes, quality = "good") => ({
  id,
  metric,
  unit: { steps: "steps", sleep: "hours", heart: "bpm", heartSample: "bpm" }[metric] ?? "unknown",
  value,
  offsetMinutes,
  quality,
});

function dailyRecords(rand, prefix, days = [0, 1, 2, 3, 4, 5, 6], skip = {}) {
  const out = [];
  const resting = {};
  for (const d of days) {
    const weekend = d >= 5 ? PARAMS.steps.weekendShift : 0;
    const steps = Math.round(Math.max(PARAMS.steps.min, normal(rand, PARAMS.steps.mean + weekend, PARAMS.steps.sd)));
    const sleepRaw = clamp(normal(rand, PARAMS.sleep.mean, PARAMS.sleep.sd), PARAMS.sleep.min, PARAMS.sleep.max);
    const sleep = Math.round(sleepRaw / PARAMS.sleep.step) * PARAMS.sleep.step;
    resting[d] = Math.round(normal(rand, PARAMS.restingHeart.mean, PARAMS.restingHeart.sd));
    if (!skip.sleep?.includes(d)) out.push(sample(`${prefix}-sleep-d${d}`, "sleep", sleep, at(d, 7)));
    if (!skip.heart?.includes(d)) out.push(sample(`${prefix}-heart-d${d}`, "heart", resting[d], at(d, 8)));
    if (!skip.steps?.includes(d)) out.push(sample(`${prefix}-steps-d${d}`, "steps", steps, at(d, 23, 59)));
  }
  return { out, resting };
}
function daytimeHeart(rand, prefix, resting, days) {
  const out = [];
  for (const d of days)
    for (const h of PARAMS.daytimeHours) {
      const lift = Math.max(PARAMS.daytimeLift.min, normal(rand, PARAMS.daytimeLift.mean, PARAMS.daytimeLift.sd));
      out.push(sample(`${prefix}-hr-d${d}-h${h}`, "heartSample", Math.round(resting[d] + lift), at(d, h)));
    }
  return out;
}
const byTime = (a, b) => a.offsetMinutes - b.offsetMinutes || a.id.localeCompare(b.id);
const shift = (samples, minutes) => samples.map((s) => ({ ...s, offsetMinutes: s.offsetMinutes + minutes }));

/** A complete, ordinary week immediately before the scenario week (negative offsets). */
function previousWeek(prand, prefix, withDaytime = true) {
  const days = [0, 1, 2, 3, 4, 5, 6];
  const { out, resting } = dailyRecords(prand, `${prefix}-prev`, days);
  return shift([...out, ...(withDaytime ? daytimeHeart(prand, `${prefix}-prev`, resting, days) : [])], -WEEK);
}
const PREVIOUS_WEEK_COUNT = 21 + 56;

function build() {
  const rand = rng(SEED);
  const prand = rng(PREVIOUS_WEEK_SEED);
  const scenarios = [];
  const add = (s) => scenarios.push({ ...s, samples: s.samples.sort(byTime) });
  const allDays = [0, 1, 2, 3, 4, 5, 6];

  {
    const { out, resting } = dailyRecords(rand, "normal");
    add({
      id: "normal-week",
      title: "Typical week, all metrics present",
      purpose: "Baseline weekly trend: seven daily steps, sleep and resting heart-rate records plus daytime heart samples.",
      jira: ["PMP-27", "PMP-12", "PMP-124"],
      sourceState: "connected",
      evaluatedAtOffsetMinutes: at(6, 23, 59),
      expect: { accepted: PREVIOUS_WEEK_COUNT + 21 + 56, flagged: 0, rejected: 0 },
      samples: [...previousWeek(prand, "normal"), ...out, ...daytimeHeart(rand, "normal", resting, allDays)],
    });
  }
  {
    const { out, resting } = dailyRecords(rand, "elevated");
    const hr = daytimeHeart(rand, "elevated", resting, allDays).filter((s) => !(s.offsetMinutes >= at(2, 14) && s.offsetMinutes <= at(2, 14, 30)));
    // One cluster of three high readings on Wednesday afternoon. Whether this is
    // "elevated" and whether it counts as ONE episode is decided by PMP-242 rules.
    const cluster = [0, 10, 20].map((m, i) =>
      sample(`elevated-hr-cluster-${i + 1}`, "heartSample", Math.round(normal(rand, 112, 4)), at(2, 14, m)),
    );
    add({
      id: "elevated-cluster",
      title: "Three high heart-rate readings close together",
      purpose: "Input for the weekly mood/elevated-vital episode count: repeated readings inside one window should count once. No threshold is encoded here.",
      jira: ["PMP-244", "PMP-242", "PMP-170"],
      sourceState: "connected",
      evaluatedAtOffsetMinutes: at(6, 23, 59),
      expect: { accepted: PREVIOUS_WEEK_COUNT + 21 + hr.length + 3, flagged: 0, rejected: 0 },
      samples: [...previousWeek(prand, "elevated"), ...out, ...hr, ...cluster],
    });
  }
  {
    const skip = { steps: [3, 4], sleep: [5] };
    const { out, resting } = dailyRecords(rand, "missing", allDays, skip);
    add({
      id: "missing-days",
      title: "Gaps: no steps Thursday-Friday, no sleep Saturday",
      purpose: "The dashboard must show the gap as unavailable, never as zero.",
      jira: ["PMP-12", "PMP-27"],
      sourceState: "connected",
      evaluatedAtOffsetMinutes: at(6, 23, 59),
      expect: { accepted: PREVIOUS_WEEK_COUNT + 21 - 3 + 56, flagged: 0, rejected: 0 },
      samples: [...previousWeek(prand, "missing"), ...out, ...daytimeHeart(rand, "missing", resting, allDays)],
    });
  }
  {
    const { out, resting } = dailyRecords(rand, "stale", [0, 1]);
    add({
      id: "stale-reading",
      title: "Watch stopped syncing on Tuesday",
      purpose: "Latest heart sample is days older than the evaluation time; freshness rules decide whether it may be used.",
      jira: ["PMP-27", "PMP-170", "PMP-162"],
      sourceState: "connected",
      evaluatedAtOffsetMinutes: at(6, 20),
      expect: { accepted: PREVIOUS_WEEK_COUNT + 6 + 16, flagged: 0, rejected: 0 },
      samples: [...previousWeek(prand, "stale"), ...out, ...daytimeHeart(rand, "stale", resting, [0, 1])],
    });
  }
  {
    const { out, resting } = dailyRecords(rand, "noisy");
    const hr = daytimeHeart(rand, "noisy", resting, allDays).map((s) =>
      s.id === "noisy-hr-d1-h12" || s.id === "noisy-hr-d4-h18"
        ? { ...s, value: s.id.endsWith("h12") ? 41 : 178, quality: "low" }
        : s,
    );
    add({
      id: "noisy-signal",
      title: "Two motion-artefact spikes flagged by the source",
      purpose: "Low-quality readings are kept but flagged so trends and check-ins can exclude or label them.",
      jira: ["PMP-170", "PMP-178"],
      sourceState: "connected",
      evaluatedAtOffsetMinutes: at(6, 23, 59),
      expect: { accepted: PREVIOUS_WEEK_COUNT + 21 + 54, flagged: 2, rejected: 0 },
      samples: [...previousWeek(prand, "noisy"), ...out, ...hr],
    });
  }
  add({
    id: "invalid-records",
    title: "Malformed and out-of-range inputs",
    purpose: "Each bad record must be rejected before aggregation; the two valid ones pass.",
    jira: ["PMP-11", "PMP-142", "PMP-178"],
    sourceState: "connected",
    evaluatedAtOffsetMinutes: at(0, 23, 59),
    expect: { accepted: 2, flagged: 0, rejected: 5 },
    samples: [
      sample("invalid-ok-sleep", "sleep", 7.5, at(0, 7)),
      sample("invalid-ok-heart", "heart", 63, at(0, 8)),
      sample("invalid-sleep-25h", "sleep", 25, at(0, 7, 1)),
      sample("invalid-heart-320", "heart", 320, at(0, 8, 1)),
      sample("invalid-steps-negative", "steps", -10, at(0, 23, 59)),
      { ...sample("invalid-steps-wrong-unit", "steps", 2400, at(0, 23, 58)), unit: "kcal" },
      { ...sample("invalid-unknown-metric", "spo2", 97, at(0, 9)), unit: "%" },
    ],
  });
  add({
    id: "duplicate-submission",
    title: "Retried upload sends the same readings twice",
    purpose: "A repeated ID, or a second reading for the same metric and minute, must not create a second record.",
    jira: ["PMP-157", "PMP-11"],
    sourceState: "connected",
    evaluatedAtOffsetMinutes: at(0, 23, 59),
    expect: { accepted: 3, flagged: 0, rejected: 2 },
    samples: [
      sample("dup-steps-d0", "steps", 6800, at(0, 23, 59)),
      sample("dup-sleep-d0", "sleep", 7, at(0, 7)),
      sample("dup-heart-d0", "heart", 66, at(0, 8)),
      sample("dup-steps-d0", "steps", 6800, at(0, 23, 59)),
      sample("dup-heart-d0-retry", "heart", 66, at(0, 8)),
    ],
  });
  add({
    id: "no-watch",
    title: "No watch connected",
    purpose: "Watch-free fallback: no wearable samples; the rest of MindGuard keeps working.",
    jira: ["PMP-122", "PMP-163"],
    sourceState: "disconnected",
    evaluatedAtOffsetMinutes: at(6, 23, 59),
    expect: { accepted: 0, flagged: 0, rejected: 0 },
    samples: [],
  });

  // Previous week for the original demo week (wearable.json holds only this week).
  const demoPreviousWeek = previousWeek(prand, "demo", false).sort(byTime);

  // Fail generation if any scenario disagrees with its declared expectation.
  for (const s of scenarios) {
    const got = summarize(classifyWellnessSamples(s.samples));
    if (JSON.stringify(got) !== JSON.stringify(s.expect))
      throw new Error(`${s.id}: expected ${JSON.stringify(s.expect)}, got ${JSON.stringify(got)}`);
  }
  return {
    generator: { script: "packages/fixtures/scripts/generate-wellness-samples.mjs", version: 1, seed: SEED },
    source: { id: "synthetic-demo-watch", label: "Simulated demo watch", synthetic: true },
    timeBase: "offsetMinutes counts from the scenario week's local Monday 00:00; negative offsets are the week before",
    demoPreviousWeek: {
      purpose: "Last week for the original demo week in wearable.json: daily steps, sleep and resting heart rate.",
      samples: demoPreviousWeek,
    },
    scenarios,
  };
}

// Synthetic conversation observations for the Trends emotional-patterns view: this week and
// last week. Display-only samples; they never enter a user's saved observations.
const EMOTIONS = ["Calm", "Hopeful", "Tense", "Low"];
function pick(rand, weights) {
  let roll = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) if ((roll -= weights[i]) < 0) return i;
  return weights.length - 1;
}
function buildObservations() {
  const rand = rng(OBSERVATION_SEED);
  const observations = [];
  for (let day = -7; day < 7; day++) {
    const weekday = (day + 7) % 7;
    // A mild mid-week dip, so the weekly chart has a visible pattern.
    const weights = weekday === 2 || weekday === 3 ? [2, 1.5, 4.5, 2] : [4, 3, 1.5, 1.5];
    const count = 1 + Math.floor(rand() * 3);
    const times = Array.from({ length: count }, () => at(day, 9 + Math.floor(rand() * 13), Math.floor(rand() * 60))).sort((a, b) => a - b);
    times.forEach((offsetMinutes, i) => {
      const predictedLabel = EMOTIONS[pick(rand, weights)];
      const source = rand() < 0.7 ? "Chat" : "Voice tone";
      const confidence = Math.round((0.5 + rand() * 0.35) * 100) / 100;
      const roll = rand();
      const status = roll < 0.15 ? "Confirmed" : roll < 0.25 ? "Corrected" : "Estimated";
      const correctedLabel = status === "Corrected" ? EMOTIONS.filter((e) => e !== predictedLabel)[Math.floor(rand() * 3)] : undefined;
      observations.push({
        id: `sample-obs-${day < 0 ? "prev" : "this"}-d${weekday}-${i + 1}`,
        source,
        predictedLabel,
        ...(correctedLabel ? { correctedLabel } : {}),
        confidence,
        status,
        offsetMinutes,
      });
    });
  }
  return {
    generator: { script: "packages/fixtures/scripts/generate-wellness-samples.mjs", version: 1, seed: OBSERVATION_SEED },
    synthetic: true,
    timeBase: "offsetMinutes counts from the current week's local Monday 00:00; negative offsets are last week",
    observations,
  };
}

const outputs = [
  ["wellness/samples.json", OUT, build()],
  ["wellness/sample-observations.json", OUT_OBSERVATIONS, buildObservations()],
];
for (const [name, file, data] of outputs) {
  const text = JSON.stringify(data, null, 2) + "\n";
  if (process.argv.includes("--check")) {
    let current = "";
    try { current = readFileSync(file, "utf8"); } catch {}
    if (current.replace(/\r\n/g, "\n") !== text) {
      console.error(`${name} is out of date. Run: npm run generate:wellness`);
      process.exit(1);
    }
    console.log(`${name} matches the generator.`);
  } else {
    writeFileSync(file, text);
    console.log(`Wrote ${file}`);
  }
}
