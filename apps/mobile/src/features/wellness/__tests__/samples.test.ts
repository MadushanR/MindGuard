import { rawFixtures, wellnessSampleScenarios } from "@mindguard/fixtures";
import { validateBundle } from "../../../../../../packages/fixtures/validate.cjs";
import {
  classifyWellnessSamples,
  materializeWellnessSamples,
  summarize,
} from "../../../../../../packages/fixtures/wellness-samples.cjs";
import { weekDays } from "../trends";

const scenario = (id: string) => {
  const found = wellnessSampleScenarios.find((s) => s.id === id);
  if (!found) throw new Error(`missing scenario ${id}`);
  return found;
};

test("every synthetic scenario matches its declared accepted, flagged and rejected counts", () => {
  expect(validateBundle(rawFixtures)).toEqual([]);
  for (const s of wellnessSampleScenarios)
    expect(summarize(classifyWellnessSamples(s.samples))).toEqual(s.expect);
});

test("invalid, duplicate and low-quality readings are rejected or flagged with a reason", () => {
  const reasons = (id: string) =>
    classifyWellnessSamples(scenario(id).samples).filter((r) => r.status !== "accepted").map((r) => r.reason).sort();
  expect(reasons("invalid-records")).toEqual(["out-of-range", "out-of-range", "out-of-range", "unit-mismatch", "unknown-metric"]);
  expect(reasons("duplicate-submission")).toEqual(["duplicate", "duplicate"]);
  expect(reasons("noisy-signal")).toEqual(["low-quality", "low-quality"]);
});

test("missing days stay missing rather than becoming zero", () => {
  // This week only; the generated previous week (negative offsets) is complete.
  const steps = scenario("missing-days").samples.filter((s) => s.metric === "steps" && s.offsetMinutes >= 0);
  const days = steps.map((s) => Math.floor(s.offsetMinutes / 1440));
  expect(days).toEqual([0, 1, 2, 5, 6]);
  expect(steps.every((s) => s.value > 0)).toBe(true);
});

test("samples materialize into the selected local week with source-independent timestamps", () => {
  const clock = new Date(2026, 11, 9, 12).getTime(); // Wednesday
  const [monday, , , , , , , nextMonday] = weekDays(clock, "This week");
  const [lastMonday] = weekDays(clock, "Last week");
  const timed = materializeWellnessSamples(scenario("normal-week"), monday);
  const thisWeek = timed.filter((s) => s.offsetMinutes >= 0);
  expect(thisWeek.every((s) => s.timestamp >= monday && s.timestamp < nextMonday)).toBe(true);
  expect(new Date(thisWeek[0].timestamp).getDay()).toBe(1);
  const previous = timed.filter((s) => s.offsetMinutes < 0);
  expect(previous).toHaveLength(77);
  expect(previous.every((s) => s.timestamp >= lastMonday && s.timestamp < monday)).toBe(true);
});

test("the elevated cluster holds three close readings and no watch supplies none", () => {
  const cluster = scenario("elevated-cluster").samples.filter((s) => s.id.startsWith("elevated-hr-cluster"));
  expect(cluster).toHaveLength(3);
  expect(cluster[2].offsetMinutes - cluster[0].offsetMinutes).toBe(20);
  expect(scenario("no-watch").samples).toHaveLength(0);
});

describe("UI datasets (samples.ts)", () => {
  // Imported lazily so the fixture checks above run even if the adapter breaks.
  const ui = () => jest.requireActual<typeof import("../samples")>("../samples");

  test("the demo week stays the default and matches wearable.json", () => {
    const { datasets, DEMO_WEEK, getDataset } = ui();
    expect(datasets[0].id).toBe(DEMO_WEEK);
    expect(getDataset("unknown").id).toBe(DEMO_WEEK);
    expect(getDataset(DEMO_WEEK).records.steps.values).toEqual(rawFixtures["wellness/wearable"].steps.values);
    expect(datasets.map((d) => d.id).slice(1)).toEqual(wellnessSampleScenarios.map((s) => s.id));
  });

  test("missing days are null, never zero, and averages use only present days", () => {
    const { getDataset, dailyAverage } = ui();
    const d = getDataset("missing-days");
    expect(d.records.steps.values.map((v) => v === null)).toEqual([false, false, false, true, true, false, false]);
    expect(d.records.sleep.values[5]).toBeNull();
    expect(d.records.steps.values).not.toContain(0);
    expect(dailyAverage(d.records.steps)?.days).toBe(5);
  });

  test("low-quality readings are kept and flagged; rejected readings are listed with a reason", () => {
    const { getDataset } = ui();
    const noisy = getDataset("noisy-signal");
    expect(noisy.daytimeHeart?.reduce((n, d) => n + (d?.flagged ?? 0), 0)).toBe(2);
    const invalid = getDataset("invalid-records");
    expect(invalid.rejected.map((r) => r.reason).sort()).toEqual(["out-of-range", "out-of-range", "out-of-range", "unit-mismatch", "unknown-metric"]);
    expect(invalid.records.sleep.values[0]).toBe(7.5);
    expect(invalid.records.steps.values.every((v) => v === null)).toBe(true);
    expect(getDataset("duplicate-submission").rejected).toHaveLength(2);
  });

  test("the elevated cluster widens Wednesday's daytime range and stale data ends on Tuesday", () => {
    const { getDataset, formatOffset } = ui();
    const cluster = getDataset("elevated-cluster").daytimeHeart!;
    expect(cluster[2]!.max).toBeGreaterThan(cluster[1]!.max);
    const stale = getDataset("stale-reading");
    expect(formatOffset(stale.lastReading!)).toMatch(/^Tue /);
    expect(stale.records.steps.values.slice(2)).toEqual([null, null, null, null, null]);
  });

  test("last week is a complete generated week for full scenarios and the demo week", () => {
    const { getDataset, weekOf, metrics, hasRecords, formatOffset } = ui();
    for (const id of ["demo-week", "normal-week", "elevated-cluster", "missing-days", "stale-reading", "noisy-signal"]) {
      const last = weekOf(getDataset(id), "Last week");
      for (const m of metrics) expect(last.records[m].values.every((v) => v !== null && v > 0)).toBe(true);
      expect(formatOffset(last.lastReading!)).toMatch(/^last Sun /);
    }
    expect(weekOf(getDataset("demo-week"), "Last week").daytimeHeart).toBeNull();
    expect(weekOf(getDataset("normal-week"), "Last week").daytimeHeart?.every(Boolean)).toBe(true);
    for (const id of ["invalid-records", "duplicate-submission", "no-watch"])
      expect(metrics.some((m) => hasRecords(weekOf(getDataset(id), "Last week"), m))).toBe(false);
  });

  test("sample observations cover this week and last week, read-only and deterministic", () => {
    const { sampleObservations, isSampleObservation } = ui();
    const clock = new Date(2026, 11, 13, 20).getTime(); // Sunday
    const [monday, , , , , , , nextMonday] = weekDays(clock, "This week");
    const [lastMonday] = weekDays(clock, "Last week");
    const obs = sampleObservations(monday);
    expect(obs.filter((o) => o.createdAt >= monday && o.createdAt < nextMonday).length).toBeGreaterThan(0);
    expect(obs.filter((o) => o.createdAt >= lastMonday && o.createdAt < monday).length).toBeGreaterThan(0);
    expect(obs.every((o) => o.createdAt >= lastMonday && o.createdAt < nextMonday && !o.dismissed)).toBe(true);
    expect(obs.every(isSampleObservation)).toBe(true);
    expect(isSampleObservation({ id: "sample-tense" })).toBe(false);
    expect(obs.filter((o) => o.status === "Corrected").every((o) => o.correctedLabel && o.correctedLabel !== o.predictedLabel)).toBe(true);
  });

  test("no watch supplies no records", () => {
    const { getDataset, hasRecords, metrics } = ui();
    const none = getDataset("no-watch");
    expect(metrics.some((m) => hasRecords(none, m))).toBe(false);
    expect(none.daytimeHeart).toBeNull();
    expect(none.lastReading).toBeNull();
  });
});
