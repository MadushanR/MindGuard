export type WellnessMetric = "steps" | "sleep" | "heart" | "heartSample";
export interface WellnessSample {
  id: string;
  metric: WellnessMetric | string;
  unit: string;
  value: number;
  /** Minutes from the scenario week's local Monday 00:00. Negative = before that week. */
  offsetMinutes: number;
  quality: "good" | "low";
}
export interface WellnessSampleScenario {
  id: string;
  title: string;
  purpose: string;
  jira: string[];
  sourceState: "connected" | "disconnected" | "paused";
  /** Minutes from Monday 00:00 at which the scenario is evaluated ("now"). */
  evaluatedAtOffsetMinutes: number;
  expect: { accepted: number; flagged: number; rejected: number };
  samples: WellnessSample[];
}
export interface SampleResult {
  id: string;
  status: "accepted" | "flagged" | "rejected";
  reason: "ok" | "low-quality" | "unknown-metric" | "unit-mismatch" | "out-of-range" | "duplicate";
}
export const METRICS: Record<WellnessMetric, { unit: string; min: number; max: number }>;
export function classifyWellnessSamples(samples: WellnessSample[]): SampleResult[];
export function summarize(results: SampleResult[]): { accepted: number; flagged: number; rejected: number };
export function checkSampleScenarios(bundle: { scenarios: WellnessSampleScenario[] }): string[];
export function materializeWellnessSamples(
  scenario: WellnessSampleScenario,
  weekStart: number,
): (WellnessSample & { timestamp: number })[];
