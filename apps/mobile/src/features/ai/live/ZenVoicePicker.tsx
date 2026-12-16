import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { DEFAULT_ZEN_VOICE, ZEN_VOICES, isZenVoice, type ZenVoice } from "@mindguard/contracts";
import { Button, Copy, Notice } from "../../../shared/ui";
import { styles } from "../../../shared/theme";
import type { useLiveVoice } from "./LiveVoiceProvider";
import { VoiceSamplePlayer } from "./VoiceSamplePlayer";

type Preferences = { voice: ZenVoice | null; defaultVoice: ZenVoice };
type Sample = { audio: string; sampleRate: number };
export type SamplePlayer = Pick<VoiceSamplePlayer, "prepare" | "play" | "stop" | "dispose">;
const label = (id: ZenVoice) => ZEN_VOICES.find((voice) => voice.id === id)?.label ?? id;

/**
 * PMP-258: choose Zen's speaking voice before starting voice. The choice is saved to the account on the relay,
 * so it follows the user across devices; the next voice session uses it. Skipping keeps the default voice.
 * Tapping a voice also plays a short sample of it (tap the chosen voice again to hear it again).
 */
export function ZenVoicePicker({ requestChat, disabled, samplePlayer }: Pick<ReturnType<typeof useLiveVoice>, "requestChat"> & {
  disabled?: boolean;
  /** Test seam; defaults to the platform's sample player. */
  samplePlayer?: SamplePlayer;
}) {
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [saving, setSaving] = useState<ZenVoice | null>(null);
  const [error, setError] = useState(false);
  const [sample, setSample] = useState<{ voice: ZenVoice; state: "loading" | "playing" | "failed" } | null>(null);
  const player = useRef<SamplePlayer | null>(samplePlayer ?? null);
  const samples = useRef(new Map<ZenVoice, Sample>());
  const sampleRevision = useRef(0);
  useEffect(() => () => { sampleRevision.current++; player.current?.dispose(); player.current = null; }, []);

  const playSample = async (voice: ZenVoice) => {
    const revision = ++sampleRevision.current;
    const current = (player.current ??= new VoiceSamplePlayer());
    // Unlock audio inside the tap itself; browsers block playback that starts after a network wait otherwise.
    current.prepare();
    current.stop();
    try {
      let value = samples.current.get(voice);
      if (!value) {
        setSample({ voice, state: "loading" });
        value = await requestChat<Sample>(`/voices/${voice}/sample`, { signal: AbortSignal.timeout(30000) });
        if (!value || typeof value.audio !== "string" || typeof value.sampleRate !== "number") throw new Error("INVALID");
        samples.current.set(voice, value);
      }
      if (revision !== sampleRevision.current) return;
      setSample({ voice, state: "playing" });
      await current.play(value.audio, value.sampleRate);
      if (revision === sampleRevision.current) setSample(null);
    } catch {
      if (revision === sampleRevision.current) setSample({ voice, state: "failed" });
    }
  };
  const stopSample = () => {
    sampleRevision.current++;
    player.current?.stop();
    setSample(null);
  };

  const fetchPreferences = useCallback(async (signal?: AbortSignal) => {
    const result = await requestChat<Preferences>("/preferences", { signal });
    if (!result || (result.voice !== null && !isZenVoice(result.voice)) || !isZenVoice(result.defaultVoice)) throw new Error("INVALID");
    return { voice: result.voice, defaultVoice: result.defaultVoice };
  }, [requestChat]);
  const load = useCallback((signal?: AbortSignal) => fetchPreferences(signal).then(
    (value) => { if (!signal?.aborted) { setError(false); setPreferences(value); } },
    () => { if (!signal?.aborted) setError(true); },
  ), [fetchPreferences]);
  useEffect(() => {
    const controller = new AbortController();
    fetchPreferences(controller.signal).then(
      (value) => { if (!controller.signal.aborted) setPreferences(value); },
      () => { if (!controller.signal.aborted) setError(true); },
    );
    return () => controller.abort();
  }, [fetchPreferences]);

  const choose = async (voice: ZenVoice) => {
    setSaving(voice);
    setError(false);
    try {
      const result = await requestChat<{ voice: ZenVoice | null }>("/preferences", { method: "PUT", body: JSON.stringify({ voice }) });
      if (result?.voice !== voice) throw new Error("INVALID");
      setPreferences((previous) => previous && { ...previous, voice });
    } catch {
      setError(true);
    } finally {
      setSaving(null);
    }
  };

  const current = preferences ? preferences.voice ?? preferences.defaultVoice : null;
  return (
    <View style={styles.stack} accessibilityRole="radiogroup" accessibilityLabel="Zen's speaking voice">
      <Copy kind="heading">{"Zen's voice"}</Copy>
      {current ? (
        <Copy kind="caption">
          Zen will speak with {label(current)}{preferences?.voice ? "" : " (default)"}. Your choice applies to your next voice conversation.
        </Copy>
      ) : null}
      {preferences ? (
        <View style={[styles.row, { flexWrap: "wrap" }]}>
          {ZEN_VOICES.map((voice) => (
            <Button
              key={voice.id}
              label={voice.id === preferences.defaultVoice ? `${voice.label} (default)` : voice.label}
              accessibilityLabel={`${voice.label}${voice.id === current ? ", selected" : ""}`}
              kind={voice.id === current ? "primary" : "secondary"}
              selected={voice.id === current}
              disabled={disabled || saving !== null}
              onPress={() => {
                void playSample(voice.id);
                if (voice.id !== current) void choose(voice.id);
              }}
            />
          ))}
        </View>
      ) : null}
      {preferences && !sample ? <Copy kind="caption">Tap a voice to hear a short sample.</Copy> : null}
      {sample?.state === "loading" ? <Copy kind="caption">{`Getting a sample of ${label(sample.voice)}…`}</Copy> : null}
      {sample?.state === "playing" ? (
        <View style={styles.row}>
          <Copy kind="caption">{`Playing a sample of ${label(sample.voice)}…`}</Copy>
          <Button label="Stop sample" kind="text" onPress={stopSample} />
        </View>
      ) : null}
      {sample?.state === "failed" ? (
        <Copy kind="caption">{`The sample of ${label(sample.voice)} could not play right now. Please try again in a moment.`}</Copy>
      ) : null}
      {error ? (
        <>
          <Notice error>{`Zen's voice setting could not be loaded or saved. Voice still works with the ${label(preferences?.defaultVoice ?? DEFAULT_ZEN_VOICE)} voice.`}</Notice>
          <Button label="Try again" kind="text" onPress={() => void load()} />
        </>
      ) : null}
    </View>
  );
}
