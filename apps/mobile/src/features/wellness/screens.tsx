import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, View } from "react-native";
import * as Linking from "expo-linking";
import { wellnessResources } from "@mindguard/fixtures";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import type { Observation, ScreenId } from "@mindguard/contracts";
import Svg, { Path } from "react-native-svg";
import { useBrowserLayout } from "../../shared/responsive";
import { Page } from "../../shared/Page";
import {
  Button,
  Card,
  Copy,
  Dialog,
  Field,
  Icon,
  Intro,
  MenuRow,
  Notice,
  Toggle,

} from "../../shared/ui";
import { styles, useTheme } from "../../shared/theme";
import { destination, route } from "../../shared/navigation";
import { ObservationCard, useAI } from "../ai";
import { useLiveVoiceOptional } from "../ai/live/LiveVoiceProvider";
import { useRecipients, useSharedInformation, type ShareErrorCode } from "../security";
import trustedContactCopy from "../../../../../packages/fixtures/security/trusted-contacts.json";
import { validContactEmail } from "../security/recipients";
import sharedInformationCopy from "../../../../../packages/fixtures/security/shared-information.json";
import { EmotionTrends } from "./EmotionTrends";
import { days, visibleObservations, weekDays, type Period } from "./trends";
import { simulatedAvailability } from "./ingestion";
import {
  metricInfo,
  metrics,
  recipientErrors,
  useWellness,
} from "./state";
import {
  DEMO_WEEK,
  dailyAverage,
  datasets,
  formatOffset,
  isSampleObservation,
  rejectionText,
  sampleObservations,
  weekOf,
} from "./samples";
import { destinationText, sharePeriod, type SharePreview } from "./sharing";
import { useShareWorkflow } from "./useShareWorkflow";
import { useSecuritySessionOptional } from "../security/SecuritySessionProvider";

const go = (id: ScreenId) => router.push(route(id));
function Link({ id, label }: { id: ScreenId; label?: string }) {
  return (
    <MenuRow label={label ?? destination(id).title} onPress={() => go(id)} />
  );
}
/** Why a metric shows no records on Trends, when it doesn't. */
function hiddenReason(paused: boolean, period: Period) {
  return paused
    ? "Hidden while wearable sync is paused."
    : period === "Last week"
      ? "No records for last week in the selected sample scenario."
      : "No records from this source in the selected sample scenario.";
}
function Summary({ period }: { period: Period }) {
  const w = useWellness();
  const week = weekOf(w.dataset, period);
  const demo = w.dataset.id === DEMO_WEEK;
  return (
    <Card soft>
      <Copy kind="heading">Weekly wellness overview</Copy>
      <Copy kind="caption">
        {`${demo ? "Demo week" : `Sample scenario · ${w.dataset.title}`} · ${period} · Monday–Sunday · synthetic wearable records`}
      </Copy>
      {metrics.map((m) => {
        const records = week.records[m];
        const avg = dailyAverage(records);
        return (
          <View key={m}>
            <Copy>{records.label}</Copy>
            <Copy kind="muted">
              {w.visible(m, period) && avg
                ? `${avg.average.toFixed(m === "steps" ? 0 : 1)} ${records.unit} daily average${avg.days < 7 ? ` over ${avg.days} of 7 days` : ""}`
                : hiddenReason(w.paused, period)}
            </Copy>
          </View>
        );
      })}
      {week.lastReading !== null && !w.paused ? (
        <Copy kind="caption">Last reading: {formatOffset(week.lastReading)}</Copy>
      ) : null}
      <Link id={10} label="Manage data sources" />
    </Card>
  );
}
/** Read-only card for a synthetic observation: it is not the user's data, so it has no actions. */
function SampleObservationCard({ observation }: { observation: Observation }) {
  const label = observation.correctedLabel ?? observation.predictedLabel;
  return (
    <Card soft>
      <Copy kind="caption">Sample · synthetic, not from your conversations</Copy>
      <Copy kind="heading">{label}</Copy>
      <Copy kind="muted">
        {`${observation.source} · ${Math.round(observation.confidence * 100)}% confidence · ${observation.status}${observation.correctedLabel ? ` (estimated ${observation.predictedLabel})` : ""}`}
      </Copy>
    </Card>
  );
}
export function HomeScreen() {
  const { desktop } = useBrowserLayout();
  const { colors } = useTheme();
  return (
    <Page wide>
      <Copy kind="title">How are you feeling?</Copy>
      <View style={{ backgroundColor: colors.sage, borderRadius: 24, padding: desktop ? 36 : 20, gap: 14, overflow: "hidden" }}>
        <Copy kind="title">Talk with Zen</Copy>
        <Copy>A calm, supportive space to talk through your thoughts, feelings, and stress.</Copy>
        <View pointerEvents="none" accessible={false} style={desktop ? { position: "absolute", right: 0, bottom: 5, width: "43%" } : {}}>
          <Svg width="100%" height={desktop ? 120 : 65} viewBox="0 0 400 100" preserveAspectRatio="none">
            {Array.from({ length: 18 }, (_, i) => <Path key={i} d={`M-5 65 C50 ${95-i},65 ${28+i},110 55 S160 ${85+i},195 ${42-i} S245 ${8+i},285 ${57+i} S345 ${82-i},405 ${15+i}`} fill="none" stroke={colors.teal} strokeOpacity={0.3} strokeWidth={1} />)}
          </Svg>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          <Button label="Start voice" icon="mic" kind="primary" onPress={() => go(7)} />
          <Button label="Open chat" icon="chat" onPress={() => go(6)} />
        </View>
      </View>
      <View style={{ flexDirection: desktop ? "row" : "column", gap: 14 }}>
        <View style={desktop && { flex: 1 }}><Card><MenuRow label="Wellness trends" description="Explore your wellness patterns over time." icon="trend" onPress={() => go(9)} /></Card></View>
        <View style={desktop && { flex: 1 }}><Card><MenuRow label="For you" description="Personalized activities and wellness tools." icon="spark" onPress={() => go(21)} /></Card></View>
      </View>
      <Link id={22} label="Conversation history" />
    </Page>
  );
}
export function TrendsScreen() {
  const { colors } = useTheme();
  const ai = useAI();
  const w = useWellness();
  const [period, setPeriod] = useState<Period>("This week");
  const [filter, setFilter] = useState("All");
  const [day, setDay] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const update = () => setClock(Date.now());
    const pending = setTimeout(update, 0);
    const timer = setInterval(update, 60_000);
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") update(); });
    return () => { clearTimeout(pending); clearInterval(timer); subscription.remove(); };
  }, [ai.observations]);
  const boundaries = weekDays(clock, period);
  const thisWeekStart = weekDays(clock, "This week")[0];
  const samples = w.showSampleObservations
    ? sampleObservations(thisWeekStart).filter(
        (o) => o.createdAt >= boundaries[0] && o.createdAt < boundaries[7] && o.createdAt <= clock &&
          (filter === "All" || o.source === filter),
      )
    : [];
  const observations = [...visibleObservations(ai.observations, ai.consent, clock, period, filter), ...samples];
  const week = weekOf(w.dataset, period);
  const recent = day === null ? observations : observations.filter((o) => o.createdAt >= boundaries[day] && o.createdAt < boundaries[day + 1]);
  return (
    <Page>
      <Intro
        eyebrow="WELLNESS"
        title="Your trends"
        description="Wearable records and conversation observations, kept distinct."
      />
      <View style={styles.row}>
        {(["This week", "Last week"] as const).map((p) => (
          <Button
            key={p}
            label={p}
            kind={period === p ? "primary" : "secondary"}
            selected={period === p}
            onPress={() => { setPeriod(p); setDay(null); }}
          />
        ))}
      </View>
      <Summary period={period} />
      <Card>
        <Copy kind="heading">Daily wearable records</Copy>
        <Copy kind="caption">
          {w.dataset.id === DEMO_WEEK
            ? "Synthetic demo week; values are not live measurements."
            : `Synthetic sample scenario (${w.dataset.title}); values are not live measurements.`}
        </Copy>
        {metrics.map((m) => {
          const records = week.records[m];
          const peak = Math.max(...records.values.map((v) => v ?? 0));
          const heart = m === "heart" ? week.daytimeHeart : null;
          return (
            <View key={m} style={styles.stack}>
              <Copy>{records.label}</Copy>
              {w.visible(m, period) ? (
                records.values.map((v, i) => (
                  <View key={i} style={{ gap: 4 }}>
                    <Copy kind="caption">
                      {v === null
                        ? `${days[i]} · No record`
                        : `${days[i]} · ${v} ${records.unit}${records.flagged[i] ? " · low quality" : ""}`}
                    </Copy>
                    {v === null ? null : (
                      <View
                        accessible={false}
                        style={{
                          height: 7,
                          borderRadius: 4,
                          width: `${peak ? (v / peak) * 100 : 0}%`,
                          backgroundColor: colors.teal,
                          opacity: records.flagged[i] ? 0.45 : 1,
                        }}
                      />
                    )}
                  </View>
                ))
              ) : (
                <Copy kind="muted">{hiddenReason(w.paused, period)}</Copy>
              )}
              {heart && w.visible(m, period) ? (
                <View style={{ gap: 4 }}>
                  <Copy>Daytime heart readings</Copy>
                  {heart.map((d, i) => (
                    <Copy key={i} kind="caption">
                      {d === null
                        ? `${days[i]} · No readings`
                        : `${days[i]} · ${d.min === d.max ? d.min : `${d.min}–${d.max}`} bpm · ${d.count} ${d.count === 1 ? "reading" : "readings"}${d.flagged ? ` · ${d.flagged} low quality` : ""}`}
                    </Copy>
                  ))}
                </View>
              ) : null}
            </View>
          );
        })}
        {period === "This week" && !w.paused && w.dataset.rejected.length ? (
          <Notice>
            {`Records not used (${w.dataset.rejected.length}): ${w.dataset.rejected
              .map((r) => `${r.metric} · ${rejectionText[r.reason]}`)
              .join("; ")}.`}
          </Notice>
        ) : null}
      </Card>
      <Copy kind="heading">Emotional patterns</Copy>
      <Copy kind="muted">
        Inferred observations from conversations, not wearable measurements or
        diagnoses.
      </Copy>
      {samples.length ? (
        <Notice>
          Includes synthetic sample observations, marked “Sample”. They are not from your
          conversations and are never saved. Turn them off in Wellness data sources.
        </Notice>
      ) : null}
      {!ai.consent.chatObservations || !ai.consent.tone ? (
        <Notice>
          Some observation sources are disabled. Existing saved observations
          remain governed by your conversation preferences.
        </Notice>
      ) : null}
      <View style={styles.row}>
        {["All", "Chat", "Voice tone"].map((f) => (
          <Button
            key={f}
            label={f}
            kind={filter === f ? "primary" : "secondary"}
            selected={filter === f}
            onPress={() => { setFilter(f); setDay(null); }}
          />
        ))}
      </View>
      <EmotionTrends observations={observations} boundaries={boundaries} day={day} onDay={setDay} />
      <Copy kind="heading">{day === null ? "Recent observations" : `${days[day]} observations`}</Copy>
      {recent.length ? (
        [...recent]
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((o) => (
            <View key={o.id}>
              <Copy kind="caption">
                {new Date(o.createdAt).toLocaleString()}
              </Copy>
              {isSampleObservation(o) ? <SampleObservationCard observation={o} /> : <ObservationCard observation={o} />}
            </View>
          ))
      ) : (
        <Notice>No observations available for this period and filter{day === null ? "." : " and day."}</Notice>
      )}
      <Link id={10} />
      <Link id={13} label="Export or share" />
    </Page>
  );
}
export function SourcesScreen() {
  const w = useWellness(),
    ai = useAI();
  return (
    <Page>
      <Intro
        eyebrow="YOUR DATA"
        title="Wellness data sources"
        description="Choose which demo records are available to your wellness screens."
      />
      <Card>
        <Icon name="activity" />
        <Copy kind="heading">Smartwatch · {w.watch}</Copy>
        <Copy>{w.device}</Copy>
        <Link
          id={19}
          label={
            w.watch === "connected" ? "Manage smartwatch" : "Connect smartwatch"
          }
        />
        <Toggle
          label="Pause wearable sync"
          value={w.paused}
          onChange={w.setPaused}
          disabled={w.watch !== "connected"}
        />
        {metrics.map((m) => (
          <Toggle
            key={m}
            label={`Allow ${metricInfo[m].label.toLowerCase()} records`}
            description="Demo access only; no device permission is requested."
            value={w.permissions[m]}
            onChange={(v) => {
              w.setPermissions({ ...w.permissions, [m]: v });
            }}
          />
        ))}
        <Toggle label="Simulate sync failure" value={w.simulateSyncFailure} onChange={w.setSimulateSyncFailure} />
        <Button
          label={w.syncFailed ? "Retry sync" : "Sync demo records"}
          disabled={
            w.watch !== "connected" ||
            w.paused ||
            !metrics.some((m) => w.permissions[m])
          }
          onPress={w.sync}
        />
        {simulatedAvailability({ connected: w.watch === "connected", paused: w.paused, granted: metrics.filter((m) => w.permissions[m]) }) !== "AVAILABLE" ? (
          <Notice>
            Watch-free mode: no watch records are read. Conversations with Zen and support resources work without a watch.
          </Notice>
        ) : null}
        {w.syncFailed ? <Notice error>Demo sync failed. Turn off simulated sync failure, then retry. Records are unavailable until sync succeeds.</Notice> : null}
        <Copy kind="muted">
          {w.paused
            ? "Sync paused. Records are unavailable across wellness and sharing."
            : w.watch !== "connected"
              ? "Connect a demo watch before syncing."
              : w.syncFailed
                ? "No demo records available after the failed sync."
                : w.synced
                  ? "Demo records synced. Only permitted records are available."
                  : "No demo records synced yet."}
        </Copy>
      </Card>
      <Card>
        <Copy kind="heading">Sample scenario</Copy>
        <Copy kind="caption">
          Choose which synthetic data the demo watch supplies. Synthetic test data, not real health records.
        </Copy>
        <Copy kind="caption">
          Records arrive through a simulated Wear OS watch (Health Services and Health Connect record types) and are
          checked for source, time, permission, range and duplicates before any trend uses them.
        </Copy>
        <View style={styles.row}>
          {datasets.map((d) => (
            <Button
              key={d.id}
              label={d.title}
              kind={w.dataset.id === d.id ? "primary" : "secondary"}
              selected={w.dataset.id === d.id}
              onPress={() => w.setDataset(d.id)}
            />
          ))}
        </View>
        <Copy kind="muted">{w.dataset.purpose}</Copy>
        {w.dataset.sourceState !== "connected" ? (
          <Notice>This scenario simulates a disconnected source, so it supplies no records.</Notice>
        ) : null}
      </Card>
      <Card>
        <Copy kind="heading">Conversation observations</Copy>
        <Toggle
          label="Show synthetic sample observations"
          description="Adds labelled, display-only sample observations to Trends for this week and last week. They are never saved."
          value={w.showSampleObservations}
          onChange={w.setShowSampleObservations}
        />
        <Toggle
          label="Chat emotion observations"
          value={ai.consent.chatObservations}
          onChange={(v) => ai.setConsent("chatObservations", v)}
        />
        <Copy kind="muted">
          Voice tone:{" "}
          {ai.consent.tone && ai.consent.voice ? "enabled" : "disabled"}
        </Copy>
        <Link id={8} />
        <Link id={16} />
      </Card>
      <Notice>
        Watch permissions and demo records stay in this session. Existing
        conversation preferences keep their current device storage behavior.
      </Notice>
    </Page>
  );
}
export function WatchScreen() {
  const { colors } = useTheme();
  const w = useWellness();
  const { watch, setWatch } = w;
  const [name, setName] = useState(w.device),
    [fail, setFail] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (watch !== "connecting") return;
    const timer = setTimeout(
      () => setWatch(fail ? "failed" : "connected"),
      900,
    );
    return () => clearTimeout(timer);
  }, [watch, setWatch, fail]);
  // Leaving during connection cancels the simulation instead of leaving a stuck status.
  useEffect(
    () => () =>
      setWatch((current) =>
        current === "connecting" ? "disconnected" : current,
      ),
    [setWatch],
  );
  const connect = () => {
    if (!name.trim()) {
      setError("Enter a device name.");
      return;
    }
    setError("");
    w.setDevice(name.trim());
    w.setSynced(false);
    w.setWatch("connecting");
  };
  return (
    <Page>
      <Intro
        eyebrow="WEARABLES"
        title="Connect smartwatch"
        description="Explore a simulated wearable connection."
      />
      <Card soft>
        <View
          style={{
            alignSelf: "center",
            borderWidth: 5,
            borderColor: colors.teal,
            borderRadius: 24,
            padding: 24,
            marginVertical: 20,
          }}
        >
          <Icon name="activity" size={48} />
        </View>
        <Copy kind="heading">Your wellness, at a glance</Copy>
        <Copy kind="muted">
          No live devices or platforms are supported yet. This demo does not use
          Bluetooth, Apple Health, or Health Connect.
        </Copy>
      </Card>
      <Field
        label="Device name"
        value={name}
        onChangeText={setName}
        maxLength={100}
        editable={w.watch !== "connecting" && w.watch !== "connected"}
      />
      {error ? <Notice error>{error}</Notice> : null}
      <Notice error={w.watch === "failed"}>
        {w.watch === "connected"
          ? `Demo connected: ${w.device}. Allow records and sync in Data Sources.`
          : w.watch === "connecting"
            ? "Connecting demo watch…"
            : w.watch === "failed"
              ? "Demo connection failed. Turn off simulated failure and retry."
              : "No smartwatch connected."}
      </Notice>
      {w.watch === "connected" ? (
        <Button
          label="Disconnect smartwatch"
          onPress={() => {
            w.setWatch("disconnected");
            w.setSynced(false);
          }}
        />
      ) : (
        <>
          <Toggle
            label="Simulate connection failure"
            value={fail}
            onChange={setFail}
            disabled={w.watch === "connecting"}
          />
          <Button
            label={
              w.watch === "failed" ? "Retry connection" : "Connect demo watch"
            }
            kind="primary"
            disabled={w.watch === "connecting"}
            onPress={connect}
          />
        </>
      )}
      <Link id={10} label="Return to data sources" />
    </Page>
  );
}
export function ResourcesScreen() {
  const liveAccount = useLiveVoiceOptional();
  const showMemberLinks = Platform.OS !== "web" || liveAccount?.signedIn;
  const [pending, setPending] = useState<{ label: string; url: string } | null>(null);
  const [linkError, setLinkError] = useState("");
  const open = async (url: string) => {
    setLinkError("");
    try { await Linking.openURL(url); }
    catch { setLinkError("This device could not open that link. Use the contact details shown here on a phone, or try the website when internet access is available."); }
  };
  return (
    <Page>
      <Intro
        eyebrow="SUPPORT"
        title="Wellness and crisis resources"
        description="Canadian support information, available without starting a conversation."
      />
      <Copy kind="caption">Region: {wellnessResources.region} · Sources checked {wellnessResources.reviewedOn}</Copy>
      {wellnessResources.items.map((resource) => <Card key={resource.id} soft={resource.id === "crisis"}>
        <Copy kind="heading">{resource.title}</Copy>
        <Copy>{resource.description}</Copy>
        {resource.actions.map((action) => <Button key={action.url} label={action.label} onPress={() => {
          if (/^(tel|sms):/.test(action.url)) { setLinkError(""); setPending(action); }
          else void open(action.url);
        }} />)}
      </Card>)}
      <Notice>{wellnessResources.offline}</Notice>
      {linkError ? <Notice error>{linkError}</Notice> : null}
      {showMemberLinks ? (
        <>
          <Card>
            <Copy kind="heading">Support contacts</Copy>
            <Copy kind="muted">
              Manage support contacts in Trusted Contacts. Adding a sharing
              recipient does not create a trusted contact.
            </Copy>
            <Link id={12} />
          </Card>
          <Card>
            <Copy kind="heading">Wellness suggestions</Copy>
            <Copy kind="muted">
              Existing illustrative guides and videos are separate from crisis
              resources. They are not reviewed crisis support.
            </Copy>
            <Link id={21} label="Explore wellness suggestions" />
          </Card>
        </>
      ) : null}
      {pending ? <Dialog title="Open another app?" onClose={() => setPending(null)}>
        <Copy>{pending.label} opens your phone or messaging app. MindGuard does not place a call, send a message, or attach your records automatically.</Copy>
        <Button label="Continue to phone or messaging app" kind="primary" onPress={() => { const url = pending.url; setPending(null); void open(url); }} />
      </Dialog> : null}
    </Page>
  );
}
const shareErrors: Record<ShareErrorCode, string> = {
  AUTH_REQUIRED: "Sign in again before sharing. Your session is unavailable or expired.",
  CONSENT_REQUIRED: "Sharing and wellness-data consent are required. Review Privacy and consent.",
  RECIPIENT_UNAVAILABLE: "This recipient must first sign in with their verified account email. Check the reviewed destination.",
  CAPACITY: "This capstone account has reached its bounded record limit. Review existing information before retrying.",
  UNAVAILABLE: "The simulated sharing service is unavailable. Nothing was shared. Your selections are kept; try again.",
  CONFLICT: "This request no longer matches what was submitted earlier. Nothing new was shared. Cancel and preview again.",
  INVALID: "The simulated sharing service rejected this content. Nothing was shared. Cancel and update your selection.",
};
const liveShareErrors = { ...shareErrors,
  UNAVAILABLE: "The sharing request was rejected. Refresh your account and review its status before trying again.",
  INVALID: "The server rejected the selected content or destination. Cancel and review an eligible selection.",
};
function SharePreviewDetails({ preview }: { preview: SharePreview }) {
  return (
    <>
      <Copy kind="heading">Destination</Copy>
      <Copy>{destinationText(preview.destination)}</Copy>
      <Copy kind="heading">Content</Copy>
      {preview.content.map((line) => <Copy key={line}>{line}</Copy>)}
    </>
  );
}
export function ShareScreen() {
  const w = useWellness();
  const shares = useSharedInformation();
  const flow = useShareWorkflow();
  const { phase } = flow;
  const busy = phase.kind === "checking" || phase.kind === "submitting";
  const add = () => {
    w.setRecipientOrigin("share");
    go(20);
  };
  const choose = (id: string) => { w.setDestination(id); flow.dismissResult(); };
  const dialogOpen = phase.kind !== "draft" && phase.kind !== "succeeded" && phase.kind !== "checking";
  return (
    <Page>
      <Intro
        eyebrow="YOU CHOOSE WHAT TO INCLUDE"
        title="Export and share"
        description={shares.simulated ? "Choose permitted records and a destination, review the exact preview, then explicitly confirm the simulation." : "Choose permitted records and a signed-in recipient, review the exact destination and content, then confirm in-app access."}
      />
      <Notice>{shares.simulated ? <>
        No sending or file export service is connected. Recipient shares are
        simulated in this session; nothing reaches the recipient. Recipients and
        selections stay in this session.
      </> : <>Recipient sharing uses authenticated in-app access stored in AWS. The recipient must have signed in with their verified email and opens Shared information to view it. No email, public link or file is sent. Source wellness records remain explicitly synthetic. Export remains a local preview.</>}</Notice>
      <Card>
        <Copy kind="heading">Destination</Copy>
        <MenuRow
          label="Demo export preview"
          selected={w.destination === "export"}
          onPress={() => choose("export")}
        />
        {w.recipients.map((r) => (
          <MenuRow
            key={r.id}
            label={r.name}
            description={`${r.email} · ${r.relationship}`}
            selected={w.destination === r.id}
            onPress={() => choose(r.id)}
          />
        ))}
        <Button label="Add recipient" onPress={add} />
        <Copy kind="caption">
          Sharing with a recipient requires Sharing to be on in Privacy and
          consent. It is checked again when you confirm.
        </Copy>
      </Card>
      <Card>
        <Copy kind="heading">Select wellness records</Copy>
        <Copy kind="caption">
          {w.dataset.id === DEMO_WEEK ? sharePeriod : `Sample scenario · ${w.dataset.title} · Monday–Sunday`}
        </Copy>
        {metrics.map((m) => (
          <Toggle
            key={m}
            label={metricInfo[m].label}
            description={(() => {
              const present = dailyAverage(w.dataset.records[m])?.days ?? 0;
              return w.available(m)
                ? present === 7
                  ? "Includes seven daily values and their average."
                  : `Includes ${present} of 7 daily values and their average; missing days show as a dash.`
                : w.permitted(m)
                  ? "No records for this metric in the selected sample scenario."
                  : "Unavailable. Connect, allow access, and sync first.";
            })()}
            disabled={!w.available(m)}
            value={w.available(m) && w.selected.includes(m)}
            onChange={(v) => {
              w.setSelected(
                v
                  ? [...w.selected.filter((x) => x !== m), m]
                  : w.selected.filter((x) => x !== m),
              );
              flow.dismissResult();
            }}
          />
        ))}
        <Link id={10} label="Manage eligible data" />
      </Card>
      <Copy kind="muted">
        Excluded: full conversations, transcripts, raw audio, emotion
        observations, and remembered details. No trusted-contact status or
        notification eligibility is granted.
      </Copy>
      {shares.simulated ? (
        <Toggle
          label="Simulate sharing service failure"
          description="Demo control. The simulated service reports it is unavailable for new shares and revocations."
          value={shares.simulateFailure}
          onChange={shares.setSimulateFailure}
          disabled={busy}
        />
      ) : null}
      <Button
        label={phase.kind === "checking" ? "Checking sharing permission…" : "Preview selected content"}
        kind="primary"
        disabled={!flow.current || busy}
        onPress={() => { void flow.preview(); }}
      />
      {phase.kind === "succeeded" ? (
        phase.preview.destination.kind === "export" ? (
          <Notice>
            Simulation complete. No information was sent and no file was
            downloaded.
          </Notice>
        ) : (
          <>
            <Notice>
              {shares.simulated ? `Simulated share confirmed for ${phase.preview.destination.recipient.name}. Nothing was sent and the recipient received nothing.` : `In-app access confirmed for ${phase.preview.destination.recipient.name}. The recipient can open Shared information in their account.`} Review or revoke it in Shared information.
            </Notice>
            <Button label="View shared information" kind="text" onPress={() => go(14)} />
          </>
        )
      ) : null}
      {flow.detached ? (
        <>
          <Notice>
            You stopped waiting. The request may still complete; if it
            does, it appears in Shared information. Check there before sharing
            again.
          </Notice>
          <Button label="View shared information" kind="text" onPress={() => go(14)} />
        </>
      ) : null}
      {dialogOpen ? (
        <Dialog title={shares.simulated ? "Review exact demo content" : "Review exact content and recipient"} onClose={flow.close}>
          {phase.kind === "denied" ? (
            <>
              <Notice error>
                {phase.reason === "consent"
                  ? "Sharing is turned off in Privacy and consent, so nothing was shared. Turn Sharing on and save, then preview again."
                  : "Your sharing preference could not be read, so nothing was shared. Open Privacy and consent to retry loading it."}
              </Notice>
              <Button label="Open privacy and consent" onPress={() => { flow.close(); go(16); }} />
            </>
          ) : phase.kind === "invalidated" ? (
            <>
              <Notice error>
                The records, destination, or their availability changed. This
                preview is out of date and cannot be confirmed. Nothing was
                shared.
              </Notice>
              <Button
                label="Review updated content"
                kind="primary"
                disabled={!flow.current}
                onPress={() => { void flow.preview(); }}
              />
              {!flow.current ? (
                <Copy kind="caption">No eligible content or destination is selected. Cancel and update your selection.</Copy>
              ) : null}
            </>
          ) : (
            <>
              <SharePreviewDetails preview={phase.preview} />
              <Notice>{shares.simulated ? sharedInformationCopy.previewNotice : "Confirmation grants this signed-in recipient in-app access to exactly the synthetic records above. No trusted-contact or alert eligibility is granted."}</Notice>
              {phase.kind === "failed" ? <Notice error>{(shares.simulated ? shareErrors : liveShareErrors)[phase.error]}</Notice> : null}
              {phase.kind === "unknown" ? (
                <Notice error>
                  No response from the {shares.simulated ? "simulated " : ""}sharing service. The share may or
                  may not have been recorded. Trying again is safe: it reuses this
                  request and cannot create a duplicate.
                </Notice>
              ) : null}
              {phase.kind === "submitting" ? (
                <Notice>Confirming with the {shares.simulated ? "simulated " : ""}sharing service… Cancel stops waiting here; it does not undo a request already received.</Notice>
              ) : null}
              <Button
                label={
                  phase.kind === "submitting"
                    ? "Confirming…"
                    : phase.kind === "ready"
                      ? shares.simulated || phase.preview.destination.kind === "export" ? "Confirm simulated action" : "Confirm in-app sharing"
                      : "Try again"
                }
                disabled={phase.kind === "submitting" || (phase.kind === "failed" && phase.error !== "UNAVAILABLE")}
                kind="primary"
                onPress={() => { void flow.confirm(); }}
              />
            </>
          )}
        </Dialog>
      ) : null}
    </Page>
  );
}
export function RecipientScreen() {
  const account = useSecuritySessionOptional();
  const w = useWellness();
  const contacts = useRecipients();
  const { origin } = useLocalSearchParams<{ origin?: string }>();
  const trusted = origin === "trusted-contacts";
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const focused = useRef(true);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; };
  }, []));
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [relationship, setRelationship] = useState(""),
    [attempted, setAttempted] = useState(false);
  const errors = trusted ? {
    name: name.trim() ? "" : trustedContactCopy.nameError,
    email: validContactEmail(email) ? "" : "Enter a valid email address.",
    relationship: relationship.trim() ? "" : trustedContactCopy.relationshipError,
  } : recipientErrors(name, email, relationship, w.recipients);
  const finish = () => {
    if (router.canGoBack()) router.back();
    else router.replace(route(trusted ? 12 : w.recipientOrigin === "share" ? 13 : 18));
  };
  const save = async () => {
    if (pending.current) return;
    setAttempted(true);
    setSaveError("");
    if (Object.values(errors).some(Boolean)) return;
    if (trusted) {
      if (!contacts.ready) return;
      pending.current = true;
      setSaving(true);
      try {
        await contacts.addRecipient({ name, relationship, email });
        if (focused.current) finish();
      } catch {
        if (focused.current) setSaveError(trustedContactCopy.addError);
      } finally {
        pending.current = false;
        if (focused.current) setSaving(false);
      }
      return;
    }
    const id = `recipient-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    w.setRecipients([
      ...w.recipients,
      {
        id,
        name: name.trim(),
        email: email.trim(),
        relationship: relationship.trim(),
      },
    ]);
    if (w.recipientOrigin === "share") w.setDestination(id);
    finish();
  };
  return (
    <Page>
      <Intro
        eyebrow={trusted ? trustedContactCopy.eyebrow : "SHARING DESTINATION"}
        title={trusted ? "Add trusted contact" : "Add recipient"}
        description={trusted ? trustedContactCopy.addDescription : "Saving a recipient does not send information."}
      />
      <Card>
        <Field
          label="Full name"
          value={name}
          onChangeText={setName}
          autoComplete="name"
          maxLength={120}
          editable={!saving}
        />
        {attempted && errors.name ? <Notice error>{errors.name}</Notice> : null}
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          maxLength={254}
          editable={!saving}
        />
        {attempted && errors.email ? (
          <Notice error>{errors.email}</Notice>
        ) : null}
        <Field
          label="Relationship"
          value={relationship}
          onChangeText={setRelationship}
          placeholder="For example, friend"
          maxLength={120}
          editable={!saving}
        />
        {attempted && errors.relationship ? (
          <Notice error>{errors.relationship}</Notice>
        ) : null}
      </Card>
      {trusted ? <Notice>{account ? "Save their name, email and relationship to your account. You can email them from Trusted Contacts; they do not need a MindGuard account." : trustedContactCopy.addNotice}</Notice> : <Notice>
        A recipient is a demo sharing destination, not a trusted contact.
        Check-in eligibility and notifications are unavailable until the team’s
        security integration is implemented. Use invented details; this form
        stays in session memory.
      </Notice>}
      {trusted && contacts.readError ? <>
        <Notice error>{trustedContactCopy.readError}</Notice>
        <Button label="Retry opening contacts" onPress={() => void contacts.restoreRecipients()} />
      </> : trusted && !contacts.ready ? <Notice>{trustedContactCopy.loading}</Notice> : null}
      {saveError ? <Notice error>{saveError}</Notice> : null}
      <Button label={saving ? "Saving recipient…" : "Save recipient"} kind="primary" onPress={() => void save()} disabled={trusted && (!contacts.ready || saving)} />
      <Button label="Cancel" onPress={finish} disabled={saving} />
    </Page>
  );
}
export function SettingsScreen() {
  const account = useSecuritySessionOptional();
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);
  const { clearShareSession } = useSharedInformation();
  const ai = useAI(),
    w = useWellness();
  const [action, setAction] = useState<"signout" | "delete" | "reset" | null>(null);
  const settings: [ScreenId, string][] = [
    [19, "Smartwatch"],
    [12, "Trusted contacts"],
    [13, "Export and sharing"],
    [22, "Conversation history"],
    [23, "Retention and auto-delete"],
    [24, "Remembered details"],
    [16, "Privacy and consent"],
    [8, "Voice tone settings"],
    [10, "Wellness data sources"],
    [17, "Saved information and deletion"],
    [14, "Shared information"],
    [15, "Contact alert review"],
  ];
  return (
    <Page>
      <Intro
        eyebrow="YOUR PREFERENCES"
        title="Settings and account"
        description="Manage your experience, connected sources, and privacy preferences."
      />
      <Card>
        <Copy kind="heading">Accessibility</Copy>
        <Toggle
          label="Larger text"
          value={ai.model.saved.preferences.largerText}
          onChange={(v) =>
            ai.savePreferences({ ...ai.model.saved.preferences, largerText: v })
          }
        />
        <Toggle
          label="Reduced motion"
          value={ai.model.saved.preferences.reducedMotion}
          onChange={(v) =>
            ai.savePreferences({
              ...ai.model.saved.preferences,
              reducedMotion: v,
            })
          }
        />
      </Card>
      <Card>
        {settings.map(([id, label]) => (
          <Link key={id} id={id} label={label} />
        ))}
      </Card>
      <Button
        label="Add sharing recipient"
        onPress={() => {
          w.setRecipientOrigin("settings");
          go(20);
        }}
      />
      <Notice>
        {account ? account.identity ? `Signed in as ${account.identity.email}. Authentication is shared with voice and sharing.` : "Sign in to manage your account. Existing synthetic device data stays separate." : "Account authentication and deletion are not connected in this prototype."}
      </Notice>
      {accountError ? <Notice error>{accountError}</Notice> : null}
      {account && !account.identity ? <Button label="Sign in" onPress={() => go(3)} /> : null}
      <Button label={account ? "Sign out" : "Sign out of demo"} onPress={() => setAction("signout")} />
      <Button
        label={account?.snapshot?.accountDeletionAvailable ? "Delete account" : "Account deletion information"}
        kind="danger"
        onPress={() => setAction("delete")}
      />
      <Button
        label="Reset wellness session"
        onPress={() => setAction("reset")}
      />
      {action ? (
        <Dialog
          title={
            action === "signout"
              ? account ? "Sign out of MindGuard?" : "Leave the demo?"
              : action === "reset" ? "Reset wellness session?"
                : account?.snapshot?.accountDeletionAvailable ? "Delete your account?" : "Account deletion unavailable"
          }
          onClose={() => setAction(null)}
        >
          <Copy>
            {account && action !== "reset" ? action === "signout" ? "Stop active voice and sign out. Your saved account data stays available for your next sign-in." : !account.snapshot?.accountDeletionAvailable ? "Account deletion is disabled because the AWS login lacks the required table Query and DeleteItem permissions. Nothing is deleted by this action. Selected saved categories can still be deleted in Saved information." : "Permanently delete your Cognito account, AWS security records, contacts, saved categories, shares and related inbox access. This device's account-scoped AI cache is removed after confirmation. Legacy synthetic stores and other accounts are preserved. Copies already seen or downloaded cannot be recalled. This cannot be undone." : action === "signout"
              ? "This clears the active conversation, wellness session, and simulated share history, then returns to Welcome. Saved AI history, preferences, and trusted contacts remain on this device. No authenticated account is signed out."
              : action === "reset" ? "This removes all sharing recipients, selections, and simulated share history in this session, disconnects the demo watch, and resets wearable permissions and sync state. Saved AI records and trusted contacts stay on this device. This cannot be undone."
                : "No account deletion backend or security confirmation flow exists yet. Use the team's saved-information destination for future integration. This action does not delete local AI records."}
          </Copy>
          <Button
            label={
              action === "signout"
                ? account ? "Confirm sign out" : "Confirm leave demo"
                : action === "reset" ? "Confirm reset wellness session"
                  : account?.snapshot?.accountDeletionAvailable ? "Confirm delete account" : "Open saved information"
            }
            kind={action === "reset" ? "danger" : "secondary"}
            disabled={accountBusy}
            onPress={() => {
              if (account && action !== "reset") {
                if (action === "delete" && !account.snapshot?.accountDeletionAvailable) { setAction(null); go(17); return; }
                if (action === "signout") { account.logout(); router.replace(route(1)); }
                else {
                  setAccountBusy(true); setAccountError(null);
                  void account.deleteAccount().then(async () => { await ai.removeAccountCache(); router.replace(route(1)); })
                    .catch(e => setAccountError(e instanceof Error ? e.message : "Deletion outcome unknown. Retry deletion."))
                    .finally(() => setAccountBusy(false));
                }
                return;
              }
              setAction(null);
              if (action === "signout") {
                ai.leave();
                w.reset();
                clearShareSession();
                router.replace(route(1));
              } else if (action === "reset") {
                w.reset();
                clearShareSession();
              }
              else go(17);
            }}
          />
        </Dialog>
      ) : null}
    </Page>
  );
}
