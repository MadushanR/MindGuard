/**
 * PMP-258: the speaking voices a user may choose for Zen. Shared by the relay (allowlist) and the app (picker)
 * through @mindguard/contracts. IDs are OpenAI Realtime voice names. Dependency-free.
 */
export const ZEN_VOICES = [
  { id: "marin", label: "Marin" },
  { id: "cedar", label: "Cedar" },
  { id: "coral", label: "Coral" },
  { id: "sage", label: "Sage" },
  { id: "verse", label: "Verse" },
  { id: "ballad", label: "Ballad" },
  { id: "alloy", label: "Alloy" },
  { id: "echo", label: "Echo" },
] as const;
export type ZenVoice = (typeof ZEN_VOICES)[number]["id"];
/** Used when the account has not chosen a voice and no valid OPENAI_VOICE is configured. */
export const DEFAULT_ZEN_VOICE: ZenVoice = "marin";

export function isZenVoice(value: unknown): value is ZenVoice {
  return typeof value === "string" && ZEN_VOICES.some((voice) => voice.id === value);
}
