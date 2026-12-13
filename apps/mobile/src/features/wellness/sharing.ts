import { metrics, type Metric, type Recipient } from "./state";
import { DEMO_WEEK, dailyAverage, getDataset, type WellnessDataset } from "./samples";

/** UC-10 preview snapshot: exactly what the user reviews and what a confirmation may submit. */
export type ShareDestination =
  | { readonly kind: "export" }
  | { readonly kind: "recipient"; readonly recipient: Recipient };
export interface SharePreview {
  /** Fingerprint of destination and content; any difference requires a fresh review. */
  readonly key: string;
  readonly destination: ShareDestination;
  readonly metrics: readonly Metric[];
  readonly content: readonly string[];
}

export const sharePeriod = "Synthetic demo week · Monday–Sunday";

/** Days without a record print as "—" and are left out of the average, never counted as zero. */
export function metricLine(metric: Metric, dataset: WellnessDataset = getDataset(DEMO_WEEK)) {
  const records = dataset.records[metric];
  const { label, unit, values } = records;
  const avg = dailyAverage(records);
  const average = avg ? avg.average.toFixed(metric === "steps" ? 0 : 1) : "—";
  const coverage = avg && avg.days < values.length ? ` over ${avg.days} of ${values.length} days` : "";
  return `${label}: ${values.map((v) => v ?? "—").join(", ")} ${unit} (Mon–Sun); daily average${coverage} ${average} ${unit}.`;
}

/**
 * The relay's share validator (apps/voice-relay/src/security.ts, permittedContent) accepts both
 * source lines below and scenario metric lines with "—" days, so keep this format in step with it.
 */
function sourceLine(device: string, dataset: WellnessDataset) {
  const from = device.trim() || "demo smartwatch";
  return dataset.id === DEMO_WEEK
    ? `Source: synthetic demo records from ${from} · ${sharePeriod} · not live measurements.`
    : `Source: synthetic sample scenario "${dataset.title}" from ${from} · Monday–Sunday · not live measurements.`;
}

export function destinationText(destination: ShareDestination) {
  return destination.kind === "export"
    ? "Demo export preview (no file download)"
    : `${destination.recipient.name} · ${destination.recipient.email} · ${destination.recipient.relationship}`;
}

/**
 * Builds the preview from currently permitted, synced records only. Returns null when there
 * is no eligible content or the chosen recipient no longer exists. Unavailable metrics are
 * omitted entirely, never shown as zero, and no fixture value replaces a failed source.
 */
export function buildSharePreview(input: {
  destinationId: string;
  recipients: readonly Recipient[];
  selected: readonly Metric[];
  available(metric: Metric): boolean;
  device: string;
  /** The dataset the demo watch supplies; defaults to the original demo week. */
  dataset?: WellnessDataset;
}): SharePreview | null {
  const dataset = input.dataset ?? getDataset(DEMO_WEEK);
  // Keep a stable metric order so equivalent selections produce the same preview.
  const eligible = metrics.filter((m) => input.selected.includes(m) && input.available(m));
  if (!eligible.length) return null;
  let destination: ShareDestination;
  if (input.destinationId === "export") destination = { kind: "export" };
  else {
    const recipient = input.recipients.find((r) => r.id === input.destinationId);
    if (!recipient) return null;
    destination = { kind: "recipient", recipient: { ...recipient } };
  }
  const content = [
    sourceLine(input.device, dataset),
    ...eligible.map((m) => metricLine(m, dataset)),
  ];
  const target = destination.kind === "export"
    ? ["export"]
    : ["recipient", destination.recipient.id, destination.recipient.name, destination.recipient.email, destination.recipient.relationship];
  return { key: JSON.stringify([target, content]), destination, metrics: eligible, content };
}
