import {
  WELLNESS_INGESTION_CONTRACT,
  type IngestedWellnessRecord,
  type IngestionMetric,
  type IngestionPermission,
  type IngestionRejectReason,
  type WellnessIngestionBatch,
  type WellnessIngestionRecord,
  type WellnessIngestionResult,
  type WellnessRecordSource,
  type WellnessSourceAvailability,
} from "@mindguard/contracts";
import { classifyWellnessSamples, type WellnessSample, type WellnessSampleScenario } from "@mindguard/fixtures";

// PMP-124: the simulated Wear OS / Health Services / Health Connect path and the common ingestion step.
// Simulation is the project baseline, not a stand-in: no physical watch, platform API or real reading is used.

export const SIMULATED_DEVICE = "Simulated Wear OS watch";
export const SIMULATED_ORIGIN = "com.mindguard.simulated";

/** Which platform record each metric is read from. Daytime heart readings are live watch measurements. */
const recordSource: Record<IngestionMetric, Pick<WellnessRecordSource, "kind" | "recordType">> = {
  steps: { kind: "health-connect", recordType: "StepsRecord" },
  sleep: { kind: "health-connect", recordType: "SleepSessionRecord" },
  heart: { kind: "health-connect", recordType: "RestingHeartRateRecord" },
  heartSample: { kind: "health-services", recordType: "HeartRate" },
};
const permissionFor = (metric: string): IngestionPermission | undefined =>
  metric === "steps" || metric === "sleep" ? metric : metric === "heart" || metric === "heartSample" ? "heart" : undefined;

const iso = (weekStart: number, offsetMinutes: number) => new Date(weekStart + offsetMinutes * 60_000).toISOString();

export interface SimulatedSourceOptions {
  /** Metrics the user allowed. Defaults to all three. */
  granted?: IngestionPermission[];
  /** Forces an unavailable source (Health Connect missing, watch disconnected or sync paused). */
  available?: boolean;
}

/**
 * Reads a synthetic scenario as the simulated watch would report it. Only granted metrics are read, so a
 * denied metric's records never leave the source. A disconnected scenario or unavailable source reads nothing.
 * Unknown metrics are passed through so ingestion, not the source, rejects them.
 */
export function readSimulatedSource(
  scenario: Pick<WellnessSampleScenario, "samples" | "sourceState">,
  weekStart: number,
  { granted = ["steps", "sleep", "heart"], available = true }: SimulatedSourceOptions = {},
): WellnessIngestionBatch {
  const availability: WellnessSourceAvailability =
    !available || scenario.sourceState !== "connected" ? "UNAVAILABLE" : granted.length ? "AVAILABLE" : "PERMISSION_DENIED";
  const records = availability !== "AVAILABLE" ? [] : scenario.samples.flatMap((s): WellnessIngestionRecord[] => {
    const permission = permissionFor(s.metric);
    if (permission && !granted.includes(permission)) return [];
    const kind = recordSource[s.metric as IngestionMetric] ?? { kind: "health-connect", recordType: "StepsRecord" };
    // Daily totals cover the day the sample is placed in; point readings have equal start and end.
    const start = s.metric === "steps" || s.metric === "sleep" ? Math.floor(s.offsetMinutes / 1440) * 1440 : s.offsetMinutes;
    return [{
      id: s.id, metric: s.metric, unit: s.unit, value: s.value, quality: s.quality,
      startTime: iso(weekStart, start), endTime: iso(weekStart, s.offsetMinutes),
      source: { ...kind, dataOrigin: SIMULATED_ORIGIN, device: SIMULATED_DEVICE, simulated: true },
    }];
  });
  return { contract: WELLNESS_INGESTION_CONTRACT, availability, granted: [...granted], records };
}

const validSource = (s: unknown): s is WellnessRecordSource => {
  const v = s as Partial<WellnessRecordSource> | undefined;
  return !!v && (v.kind === "health-connect" || v.kind === "health-services") && typeof v.recordType === "string" &&
    typeof v.dataOrigin === "string" && !!v.dataOrigin && typeof v.device === "string" && !!v.device && v.simulated === true;
};
const timestamp = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) ? Date.parse(value) : NaN;

/**
 * The common ingestion step. Rejects malformed, unsourced, mistimed and non-permitted records, then applies the
 * shared physical-range, unit and duplicate classifier, all before any trend aggregation. Accepted and flagged
 * records keep their source and timestamps. An unavailable or denied source yields the watch-free fallback.
 */
export function ingestWellnessBatch(batch: WellnessIngestionBatch, weekStart: number): WellnessIngestionResult {
  const result = (status: WellnessIngestionResult["status"]): WellnessIngestionResult => ({
    contract: WELLNESS_INGESTION_CONTRACT, status, fallback: status === "INGESTED" ? "NONE" : "WATCH_FREE", records: [], rejected: [],
  });
  if (batch?.contract !== WELLNESS_INGESTION_CONTRACT || !Array.isArray(batch.records)) return result("UNAVAILABLE");
  if (batch.availability !== "AVAILABLE") return result(batch.availability === "PERMISSION_DENIED" ? "PERMISSION_DENIED" : "UNAVAILABLE");

  const out = result("INGESTED");
  const candidates: { record: WellnessIngestionRecord; sample: WellnessSample }[] = [];
  for (const record of batch.records) {
    const reject = (reason: IngestionRejectReason) =>
      out.rejected.push({ id: typeof record?.id === "string" ? record.id : "", metric: typeof record?.metric === "string" ? record.metric : "", reason });
    if (!record || typeof record.id !== "string" || typeof record.metric !== "string" || typeof record.value !== "number" ||
        typeof record.unit !== "string" || (record.quality !== "good" && record.quality !== "low")) { reject("malformed"); continue; }
    if (!validSource(record.source)) { reject("missing-source"); continue; }
    const start = timestamp(record.startTime), end = timestamp(record.endTime);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) { reject("invalid-timestamp"); continue; }
    const permission = permissionFor(record.metric);
    if (permission && !batch.granted.includes(permission)) { reject("not-permitted"); continue; }
    candidates.push({
      record,
      sample: { id: record.id, metric: record.metric as WellnessSample["metric"], unit: record.unit, value: record.value,
        quality: record.quality, offsetMinutes: Math.round((end - weekStart) / 60_000) },
    });
  }
  const classified = classifyWellnessSamples(candidates.map((c) => c.sample));
  classified.forEach((r, i) => {
    const { record } = candidates[i];
    if (r.status === "rejected") out.rejected.push({ id: record.id, metric: record.metric, reason: r.reason as IngestionRejectReason });
    else out.records.push({
      id: record.id, metric: record.metric as IngestionMetric, unit: record.unit, value: record.value, quality: record.quality,
      startTime: record.startTime, endTime: record.endTime, source: record.source, status: r.status,
    } satisfies IngestedWellnessRecord);
  });
  return out;
}

/** Converts ingested records back to week-relative samples for the existing trend builder. */
export function toSamples(records: IngestedWellnessRecord[], weekStart: number): WellnessSample[] {
  return records.map((r) => ({
    id: r.id, metric: r.metric, unit: r.unit, value: r.value, quality: r.quality,
    offsetMinutes: Math.round((Date.parse(r.endTime) - weekStart) / 60_000),
  }));
}

/**
 * The availability the simulated source reports for the current Data Sources settings. Anything but AVAILABLE
 * means the app runs watch-free: no watch records are read, and the rest of the app keeps working.
 */
export function simulatedAvailability(state: { connected: boolean; paused: boolean; granted: IngestionPermission[] }): WellnessSourceAvailability {
  return !state.connected || state.paused ? "UNAVAILABLE" : state.granted.length ? "AVAILABLE" : "PERMISSION_DENIED";
}
