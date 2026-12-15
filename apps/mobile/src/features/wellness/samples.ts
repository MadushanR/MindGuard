import type { IngestionRejectReason, Observation } from "@mindguard/contracts";
import {
  classifyWellnessSamples,
  wellnessDemoPreviousWeek,
  wellnessRecords,
  wellnessSampleObservations,
  wellnessSampleScenarios,
  type WellnessSample,
  type WellnessSampleScenario,
} from "@mindguard/fixtures";
import { days, type Period } from "./trends";
import { ingestWellnessBatch, readSimulatedSource, toSamples } from "./ingestion";

// PMP-27: adapts the synthetic sample scenarios (packages/fixtures/wellness/samples.json) and the
// original demo week (wearable.json) into one shape the wellness screens and sharing read.
// Facts only: nothing here decides whether a reading is "elevated" or "stale" (PMP-180 / PMP-242).

export type Metric = "steps" | "sleep" | "heart";
export const DEMO_WEEK = "demo-week";

export interface MetricRecords {
  label: string;
  unit: string;
  /** One entry per day, Monday to Sunday. null = no record that day, never zero. */
  values: (number | null)[];
  /** true where the source marked that day's record as low quality. */
  flagged: boolean[];
}
export interface DayReadings {
  min: number;
  max: number;
  count: number;
  flagged: number;
}
export interface RejectedSample {
  id: string;
  metric: string;
  reason: IngestionRejectReason;
}
/** One Monday–Sunday week of records. */
export interface WeekData {
  records: Record<Metric, MetricRecords>;
  /** Daytime heart-rate readings per day, or null when the week has none. */
  daytimeHeart: (DayReadings | null)[] | null;
  /** Minutes from this week's Monday 00:00 of the latest usable reading in the week, or null. */
  lastReading: number | null;
}
/** A dataset's top-level records, daytimeHeart and lastReading are this week's. */
export interface WellnessDataset extends WeekData {
  id: string;
  title: string;
  purpose: string;
  sourceState: WellnessSampleScenario["sourceState"];
  lastWeek: WeekData;
  rejected: RejectedSample[];
}

const demoInfo: Record<Metric, { label: string; unit: string; values: number[] }> = wellnessRecords;
export const metrics = Object.keys(demoInfo) as Metric[];

export const rejectionText: Record<RejectedSample["reason"], string> = {
  "unknown-metric": "unknown metric",
  "unit-mismatch": "wrong unit",
  "out-of-range": "out of range",
  duplicate: "duplicate",
  "missing-source": "no source",
  "invalid-timestamp": "invalid time",
  "not-permitted": "not permitted",
  malformed: "malformed",
};

const WEEK_MINUTES = 7 * 1440;
const dayOf = (offsetMinutes: number) => Math.floor(offsetMinutes / 1440);

/** Builds one week from usable (not rejected) samples; weekOffset is 0 for this week, -1 for last week. */
function weekData(usable: WellnessSample[], weekOffset: number): WeekData {
  const start = weekOffset * WEEK_MINUTES;
  const records = Object.fromEntries(
    metrics.map((m) => [m, { label: demoInfo[m].label, unit: demoInfo[m].unit, values: days.map(() => null), flagged: days.map(() => false) }]),
  ) as Record<Metric, MetricRecords>;
  const hourly: (DayReadings | null)[] = days.map(() => null);
  let lastReading: number | null = null;
  for (const s of usable) {
    if (s.offsetMinutes < start || s.offsetMinutes >= start + WEEK_MINUTES) continue;
    const day = dayOf(s.offsetMinutes - start);
    if (lastReading === null || s.offsetMinutes > lastReading) lastReading = s.offsetMinutes;
    if (s.metric === "heartSample") {
      const d = hourly[day] ?? { min: s.value, max: s.value, count: 0, flagged: 0 };
      hourly[day] = {
        min: Math.min(d.min, s.value),
        max: Math.max(d.max, s.value),
        count: d.count + 1,
        flagged: d.flagged + (s.quality === "low" ? 1 : 0),
      };
    } else if (s.metric in records) {
      const r = records[s.metric as Metric];
      r.values[day] = s.value;
      r.flagged[day] = s.quality === "low";
    }
  }
  return { records, daytimeHeart: hourly.some(Boolean) ? hourly : null, lastReading };
}

function usableSamples(samples: WellnessSample[], results = classifyWellnessSamples(samples)) {
  return samples.filter((_, i) => results[i].status !== "rejected");
}

function demoWeek(): WellnessDataset {
  const records = Object.fromEntries(
    metrics.map((m) => [m, { ...demoInfo[m], values: [...demoInfo[m].values], flagged: demoInfo[m].values.map(() => false) }]),
  ) as Record<Metric, MetricRecords>;
  return {
    id: DEMO_WEEK,
    title: "Demo week",
    purpose: "The original seven-day demo week used across the wellness screens.",
    sourceState: "connected",
    records,
    daytimeHeart: null,
    lastReading: null,
    lastWeek: weekData(usableSamples(wellnessDemoPreviousWeek), -1),
    rejected: [],
  };
}

/** Any fixed Monday: datasets only use minutes from the week start, so the date itself never shows. */
const REFERENCE_MONDAY = Date.UTC(2026, 0, 5);

/** PMP-124: every scenario reaches the trend builder through the simulated source and the ingestion contract. */
export function scenarioDataset(scenario: WellnessSampleScenario): WellnessDataset {
  const ingested = ingestWellnessBatch(readSimulatedSource(scenario, REFERENCE_MONDAY), REFERENCE_MONDAY);
  const usable = toSamples(ingested.records, REFERENCE_MONDAY);
  const rejected: RejectedSample[] = ingested.rejected;
  return {
    id: scenario.id,
    title: scenario.title,
    purpose: scenario.purpose,
    sourceState: scenario.sourceState,
    ...weekData(usable, 0),
    lastWeek: weekData(usable, -1),
    rejected,
  };
}

/** The dataset's records for the selected Trends period. */
export function weekOf(dataset: WellnessDataset, period: Period): WeekData {
  return period === "Last week" ? dataset.lastWeek : dataset;
}

export const datasets: WellnessDataset[] = [demoWeek(), ...wellnessSampleScenarios.map(scenarioDataset)];

export function getDataset(id: string): WellnessDataset {
  return datasets.find((d) => d.id === id) ?? datasets[0];
}

export function hasRecords(week: WeekData, metric: Metric) {
  return week.records[metric].values.some((v) => v !== null);
}

const sampleObservationIds = new Set(wellnessSampleObservations.map((o) => o.id));
/** True for the display-only synthetic observations, which have no confirm/correct/dismiss actions. */
export function isSampleObservation(observation: Pick<Observation, "id">) {
  return sampleObservationIds.has(observation.id);
}
/**
 * Synthetic conversation observations for this week and last week, timed from this week's local
 * Monday 00:00 (weekDays(clock, "This week")[0]). Display-only: never saved to the AI store.
 */
export function sampleObservations(thisWeekStart: number): Observation[] {
  return wellnessSampleObservations.map(({ offsetMinutes, ...o }) => ({
    ...o,
    dismissed: false,
    createdAt: thisWeekStart + offsetMinutes * 60_000,
  }));
}

/** Average over the days that have a record; null when none do. */
export function dailyAverage(records: MetricRecords) {
  const present = records.values.filter((v): v is number => v !== null);
  return present.length ? { average: present.reduce((a, b) => a + b, 0) / present.length, days: present.length } : null;
}

/** "Tue 23:00" from minutes after Monday 00:00; days of the previous week read "last Tue". */
export function formatOffset(offsetMinutes: number) {
  const day = dayOf(offsetMinutes);
  const minutes = offsetMinutes - day * 1440;
  const time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const name = day >= 0 && day <= 6 ? days[day] : day >= -7 && day < 0 ? `last ${days[day + 7]}` : "earlier";
  return `${name} ${time}`;
}
