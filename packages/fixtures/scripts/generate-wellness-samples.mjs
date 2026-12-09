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

const SEED = 20261208;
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

function build() {
  const rand = rng(SEED);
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
      expect: { accepted: 21 + 56, flagged: 0, rejected: 0 },
      samples: [...out, ...daytimeHeart(rand, "normal", resting, allDays)],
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
      expect: { accepted: 21 + hr.length + 3, flagged: 0, rejected: 0 },
      samples: [...out, ...hr, ...cluster],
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
      expect: { accepted: 21 - 3 + 56, flagged: 0, rejected: 0 },
      samples: [...out, ...daytimeHeart(rand, "missing", resting, allDays)],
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
      expect: { accepted: 6 + 16, flagged: 0, rejected: 0 },
      samples: [...out, ...daytimeHeart(rand, "stale", resting, [0, 1])],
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
      expect: { accepted: 21 + 54, flagged: 2, rejected: 0 },
      samples: [...out, ...hr],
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

  // Fail generation if any scenario disagrees with its declared expectation.
  for (const s of scenarios) {
    const got = summarize(classifyWellnessSamples(s.samples));
    if (JSON.stringify(got) !== JSON.stringify(s.expect))
      throw new Error(`${s.id}: expected ${JSON.stringify(s.expect)}, got ${JSON.stringify(got)}`);
  }
  return {
    generator: { script: "packages/fixtures/scripts/generate-wellness-samples.mjs", version: 1, seed: SEED },
    source: { id: "synthetic-demo-watch", label: "Simulated demo watch", synthetic: true },
    timeBase: "offsetMinutes counts from the scenario week's local Monday 00:00",
    scenarios,
  };
}

const text = JSON.stringify(build(), null, 2) + "\n";
if (process.argv.includes("--check")) {
  let current = "";
  try { current = readFileSync(OUT, "utf8"); } catch {}
  if (current.replace(/\r\n/g, "\n") !== text) {
    console.error("wellness/samples.json is out of date. Run: npm run generate:wellness");
    process.exit(1);
  }
  console.log("wellness/samples.json matches the generator.");
} else {
  writeFileSync(OUT, text);
  console.log(`Wrote ${OUT}`);
}
