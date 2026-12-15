import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { DEFAULT_ZEN_VOICE, ZEN_VOICES, isZenVoice, type ZenVoice } from "@mindguard/contracts";
import { Button, Copy, Notice } from "../../../shared/ui";
import { styles } from "../../../shared/theme";
import type { useLiveVoice } from "./LiveVoiceProvider";

type Preferences = { voice: ZenVoice | null; defaultVoice: ZenVoice };
const label = (id: ZenVoice) => ZEN_VOICES.find((voice) => voice.id === id)?.label ?? id;

/**
 * PMP-258: choose Zen's speaking voice before starting voice. The choice is saved to the account on the relay,
 * so it follows the user across devices; the next voice session uses it. Skipping keeps the default voice.
 */
export function ZenVoicePicker({ requestChat, disabled }: Pick<ReturnType<typeof useLiveVoice>, "requestChat"> & { disabled?: boolean }) {
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [saving, setSaving] = useState<ZenVoice | null>(null);
  const [error, setError] = useState(false);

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
              onPress={() => { if (voice.id !== current) void choose(voice.id); }}
            />
          ))}
        </View>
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
