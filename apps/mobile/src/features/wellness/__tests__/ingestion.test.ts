import { WELLNESS_INGESTION_CONTRACT, type WellnessIngestionBatch } from "@mindguard/contracts";
import { wellnessSampleScenarios } from "@mindguard/fixtures";
import {
  SIMULATED_DEVICE,
  ingestWellnessBatch,
  readSimulatedSource,
  simulatedAvailability,
  toSamples,
} from "../ingestion";

// PMP-124: the simulated Wear OS / Health Services / Health Connect path and the common ingestion step.

const MONDAY = Date.UTC(2026, 0, 5);
const scenario = (id: string) => {
  const found = wellnessSampleScenarios.find((s) => s.id === id);
  if (!found) throw new Error(`missing scenario ${id}`);
  return found;
};
const batch = (records: unknown[], granted: WellnessIngestionBatch["granted"] = ["steps", "sleep", "heart"]) =>
  ({ contract: WELLNESS_INGESTION_CONTRACT, availability: "AVAILABLE", granted, records }) as WellnessIngestionBatch;

test("ingested records keep their simulated source and timestamps", () => {
  const out = ingestWellnessBatch(readSimulatedSource(scenario("normal-week"), MONDAY), MONDAY);
  expect(out.status).toBe("INGESTED");
  expect(out.fallback).toBe("NONE");
  expect(out.records.length).toBeGreaterThan(0);
  for (const r of out.records) {
    expect(r.source).toMatchObject({ device: SIMULATED_DEVICE, simulated: true });
    expect(r.source.kind === "health-connect" || r.source.kind === "health-services").toBe(true);
    expect(Date.parse(r.startTime)).toBeLessThanOrEqual(Date.parse(r.endTime));
  }
  const heart = out.records.find((r) => r.metric === "heart");
  expect(heart?.source.recordType).toBe("RestingHeartRateRecord");
});

test("round-tripping through ingestion keeps every scenario's samples", () => {
  for (const s of wellnessSampleScenarios) {
    const out = ingestWellnessBatch(readSimulatedSource(s, MONDAY), MONDAY);
    const back = toSamples(out.records, MONDAY);
    for (const sample of back) {
      const original = s.samples.find((o) => o.id === sample.id);
      expect(sample).toEqual(original);
    }
  }
});

test("invalid records are rejected before any trend aggregation", () => {
  const [good] = readSimulatedSource(scenario("normal-week"), MONDAY).records;
  const out = ingestWellnessBatch(
    batch([
      good,
      { ...good, id: "no-source", source: undefined },
      { ...good, id: "real-device", source: { ...good.source, simulated: false } },
      { ...good, id: "bad-time", startTime: "yesterday" },
      { ...good, id: "backwards", startTime: good.endTime, endTime: good.startTime },
      { ...good, id: "text-value", value: "12" },
      null,
    ]),
    MONDAY,
  );
  expect(out.records.map((r) => r.id)).toEqual([good.id]);
  expect(out.rejected.map((r) => [r.id, r.reason])).toEqual([
    ["no-source", "missing-source"],
    ["real-device", "missing-source"],
    ["bad-time", "invalid-timestamp"],
    ["backwards", "invalid-timestamp"],
    ["text-value", "malformed"],
    ["", "malformed"],
  ]);
});

test("range, unit and duplicate checks still apply after the source checks", () => {
  const out = ingestWellnessBatch(readSimulatedSource(scenario("invalid-records"), MONDAY), MONDAY);
  expect(out.rejected.map((r) => r.reason).sort()).toEqual(["out-of-range", "out-of-range", "out-of-range", "unit-mismatch", "unknown-metric"]);
  const dupes = ingestWellnessBatch(readSimulatedSource(scenario("duplicate-submission"), MONDAY), MONDAY);
  expect(dupes.rejected.map((r) => r.reason)).toEqual(["duplicate", "duplicate"]);
});

test("a denied metric is never read, and a forged one is rejected", () => {
  const source = readSimulatedSource(scenario("normal-week"), MONDAY, { granted: ["steps"] });
  expect(new Set(source.records.map((r) => r.metric))).toEqual(new Set(["steps"]));
  const all = readSimulatedSource(scenario("normal-week"), MONDAY).records;
  const out = ingestWellnessBatch({ ...source, records: all }, MONDAY);
  expect(out.records.every((r) => r.metric === "steps")).toBe(true);
  expect(out.rejected.length).toBeGreaterThan(0);
  expect(out.rejected.every((r) => r.reason === "not-permitted")).toBe(true);
});

test("a denied or unavailable source falls back to watch-free with no records", () => {
  const denied = ingestWellnessBatch(readSimulatedSource(scenario("normal-week"), MONDAY, { granted: [] }), MONDAY);
  expect(denied).toMatchObject({ status: "PERMISSION_DENIED", fallback: "WATCH_FREE", records: [], rejected: [] });
  const off = ingestWellnessBatch(readSimulatedSource(scenario("normal-week"), MONDAY, { available: false }), MONDAY);
  expect(off).toMatchObject({ status: "UNAVAILABLE", fallback: "WATCH_FREE", records: [] });
  const noWatch = ingestWellnessBatch(readSimulatedSource(scenario("no-watch"), MONDAY), MONDAY);
  expect(noWatch.fallback).toBe("WATCH_FREE");
  expect(ingestWellnessBatch({ contract: "other" } as unknown as WellnessIngestionBatch, MONDAY).fallback).toBe("WATCH_FREE");
});

test("Data Sources settings map to the source availability", () => {
  expect(simulatedAvailability({ connected: true, paused: false, granted: ["heart"] })).toBe("AVAILABLE");
  expect(simulatedAvailability({ connected: true, paused: false, granted: [] })).toBe("PERMISSION_DENIED");
  expect(simulatedAvailability({ connected: true, paused: true, granted: ["heart"] })).toBe("UNAVAILABLE");
  expect(simulatedAvailability({ connected: false, paused: false, granted: ["heart"] })).toBe("UNAVAILABLE");
});
