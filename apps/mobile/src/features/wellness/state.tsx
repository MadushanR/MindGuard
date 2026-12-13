import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  type PropsWithChildren,
} from "react";
import { useSecuritySessionOptional } from "../security/SecuritySessionProvider";
import { DEMO_WEEK, getDataset, hasRecords, metrics, weekOf, type Metric, type MetricRecords } from "./samples";
import type { Period } from "./trends";

// No wellness/security integration contracts exist yet. These demo models stay
// session-only and never enter the existing AI AsyncStorage profile.
export type { Metric };
export { metrics };
export interface Recipient {
  id: string;
  name: string;
  email: string;
  relationship: string;
}
/** Labels, units and values of the original demo week. Screens read the selected dataset instead. */
export const metricInfo: Record<Metric, MetricRecords> = getDataset(DEMO_WEEK).records;
export function recipientErrors(
  name: string,
  email: string,
  relationship: string,
  recipients: Recipient[],
) {
  return {
    name: name.trim() ? "" : "Enter a full name.",
    email: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ? "Enter a valid email address."
      : recipients.some(
        (r) => r.email.toLowerCase() === email.trim().toLowerCase(),
      )
        ? "This email is already a recipient."
        : "",
    relationship: relationship.trim()
      ? ""
      : "Enter your relationship to this person.",
  };
}
function useController() {
  const [watch, setWatch] = useState<
    "disconnected" | "connecting" | "connected" | "failed"
  >("disconnected");
  const [device, setDevice] = useState("My smartwatch");
  const [permissions, setPermissions] = useState<Record<Metric, boolean>>({
    steps: false,
    sleep: false,
    heart: false,
  });
  const [paused, setPaused] = useState(false);
  const [synced, setSynced] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const [simulateSyncFailure, setSimulateSyncFailure] = useState(false);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [destination, setDestination] = useState("export");
  const [selected, setSelected] = useState<Metric[]>([]);
  const [recipientOrigin, setRecipientOrigin] = useState<"share" | "settings">(
    "settings",
  );
  // PMP-27: which synthetic dataset the demo watch supplies. Defaults to the original demo week.
  const [datasetId, setDatasetId] = useState(DEMO_WEEK);
  const dataset = getDataset(datasetId);
  const chooseDataset = useCallback((id: string) => {
    setDatasetId(id);
    // New data needs a fresh sync, which also invalidates any open share preview.
    setSynced(false);
    setSyncFailed(false);
  }, []);
  /** The connection, sync and permission gates pass for this metric. */
  const permitted = (metric: Metric) =>
    watch === "connected" && !paused && synced && !syncFailed && permissions[metric];
  /** Permitted and the selected dataset holds at least one record for it. Gates Export/Share. */
  const available = (metric: Metric) =>
    permitted(metric) && dataset.sourceState === "connected" && hasRecords(dataset, metric);
  /**
   * Trends shows the synthetic records straight away, without connect/allow/sync: they are
   * labelled samples, not the user's data. Pausing wearable sync still hides them.
   */
  const visible = (metric: Metric, period: Period = "This week") =>
    !paused && dataset.sourceState === "connected" && hasRecords(weekOf(dataset, period), metric);
  /** Display-only synthetic emotional-pattern observations on Trends. */
  const [showSampleObservations, setShowSampleObservations] = useState(true);
  const sync = () => {
    if (watch !== "connected" || paused || !metrics.some((m) => permissions[m])) return;
    setSyncFailed(simulateSyncFailure);
    setSynced(!simulateSyncFailure);
  };
  const reset = useCallback(() => {
    setWatch("disconnected");
    setDevice("My smartwatch");
    setPermissions({ steps: false, sleep: false, heart: false });
    setPaused(false);
    setSynced(false);
    setSyncFailed(false);
    setSimulateSyncFailure(false);
    setRecipients([]);
    setDestination("export");
    setSelected([]);
    setRecipientOrigin("settings");
    setDatasetId(DEMO_WEEK);
    setShowSampleObservations(true);
  }, []);
  return {
    watch,
    setWatch,
    device,
    setDevice,
    permissions,
    setPermissions,
    paused,
    setPaused,
    synced,
    setSynced,
    syncFailed,
    simulateSyncFailure,
    setSimulateSyncFailure,
    sync,
    recipients,
    setRecipients,
    destination,
    setDestination,
    selected,
    setSelected,
    recipientOrigin,
    setRecipientOrigin,
    dataset,
    setDataset: chooseDataset,
    permitted,
    available,
    visible,
    showSampleObservations,
    setShowSampleObservations,
    reset,
  };
}
const Context = createContext<ReturnType<typeof useController> | null>(null);
export function WellnessProvider({ children }: PropsWithChildren) {
  const value = useController();
  const subscribe = useSecuritySessionOptional()?.subscribe;
  useEffect(() => subscribe?.(value.reset), [subscribe, value.reset]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useWellness() {
  const value = useContext(Context);
  if (!value) throw new Error("Mount WellnessProvider in root layout");
  return value;
}
