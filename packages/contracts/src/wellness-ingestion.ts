/**
 * PMP-124: common ingestion contract for wearable wellness records.
 *
 * Every wearable record reaches trend aggregation through this contract. The project baseline is a simulated
 * Wear OS watch whose readings arrive in Android Health Connect and Wear OS Health Services record shapes. No
 * physical watch or real health data is involved. A future real adapter would produce the same batch shape.
 */
export const WELLNESS_INGESTION_CONTRACT = "mindguard.wellness-ingestion/v1" as const;

/** health-connect: stored daily records. health-services: live readings measured on the watch. */
export type WellnessSourceKind = "health-connect" | "health-services";
/** The platform record type a metric is read from. */
export type WellnessRecordType = "StepsRecord" | "SleepSessionRecord" | "RestingHeartRateRecord" | "HeartRate";
export type IngestionMetric = "steps" | "sleep" | "heart" | "heartSample";
/** Metric permissions as the user grants them: "heart" covers resting heart rate and daytime readings. */
export type IngestionPermission = "steps" | "sleep" | "heart";

export interface WellnessRecordSource {
  kind: WellnessSourceKind;
  recordType: WellnessRecordType;
  /** The app that wrote the record (Health Connect "data origin"). */
  dataOrigin: string;
  device: string;
  /** Always true in this project: no record comes from a real device. */
  simulated: true;
}

export interface WellnessIngestionRecord {
  id: string;
  metric: string;
  unit: string;
  value: number;
  quality: "good" | "low";
  /** ISO 8601 start and end of the measurement. A point reading has equal start and end. */
  startTime: string;
  endTime: string;
  source: WellnessRecordSource;
}

/**
 * AVAILABLE: records were read for the granted metrics.
 * PERMISSION_DENIED: no metric was granted, so nothing was read.
 * UNAVAILABLE: Health Connect or the watch could not be reached (not installed, disconnected or paused).
 */
export type WellnessSourceAvailability = "AVAILABLE" | "PERMISSION_DENIED" | "UNAVAILABLE";

export interface WellnessIngestionBatch {
  contract: typeof WELLNESS_INGESTION_CONTRACT;
  availability: WellnessSourceAvailability;
  /** Metrics the user granted; records for any other metric are rejected. */
  granted: IngestionPermission[];
  records: WellnessIngestionRecord[];
}

export type IngestionRejectReason =
  | "unknown-metric" | "unit-mismatch" | "out-of-range" | "duplicate"
  | "missing-source" | "invalid-timestamp" | "not-permitted" | "malformed";

/** A record that passed ingestion. Source and timestamps are kept for trends, sharing and audit. */
export interface IngestedWellnessRecord {
  id: string;
  metric: IngestionMetric;
  unit: string;
  value: number;
  quality: "good" | "low";
  startTime: string;
  endTime: string;
  source: WellnessRecordSource;
  status: "accepted" | "flagged";
}

export interface WellnessIngestionResult {
  contract: typeof WELLNESS_INGESTION_CONTRACT;
  /** INGESTED, or the batch's unavailability. WATCH_FREE means no wearable records enter trends. */
  status: "INGESTED" | "PERMISSION_DENIED" | "UNAVAILABLE";
  fallback: "NONE" | "WATCH_FREE";
  records: IngestedWellnessRecord[];
  rejected: { id: string; metric: string; reason: IngestionRejectReason }[];
}
