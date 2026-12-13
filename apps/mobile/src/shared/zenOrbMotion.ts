/** Pure motion rules for Zen's orb, kept apart from rendering so they can be tested. */
export type OrbMotion = "static" | "breathe" | "speak";

/** Largest extra scale while Zen speaks at full loudness. */
export const SPEAKING_SCALE_RANGE = 0.18;
/** Extra scale at the top of a slow breath. */
export const BREATH_SCALE = 0.045;
// RMS below the floor is treated as silence; at the ceiling the orb is fully grown.
const LEVEL_FLOOR = 0.01;
const LEVEL_CEILING = 0.25;
const STILL_STATES = ["muted", "stopped", "reconnecting", "error"];

export function orbMotion(state: string, reducedMotion: boolean): OrbMotion {
  if (reducedMotion || STILL_STATES.includes(state)) return "static";
  return state === "speaking" ? "speak" : "breathe";
}

/** Milliseconds for half a breath: slow when idle, a little quicker while Zen works. */
export function breathDuration(state: string) {
  return state === "processing" ? 1400 : state === "listening" ? 2400 : 3200;
}

/** Map an output RMS level (0..1) to the orb's scale. Reduced motion keeps it still. */
export function levelToScale(level: number | null | undefined, reducedMotion = false) {
  if (reducedMotion || level == null || !Number.isFinite(level)) return 1;
  const loudness = Math.min(1, Math.max(0, (level - LEVEL_FLOOR) / (LEVEL_CEILING - LEVEL_FLOOR)));
  // Square root lifts quiet syllables so soft speech still reads as movement.
  return 1 + SPEAKING_SCALE_RANGE * Math.sqrt(loudness);
}

/** Quick attack, slower release, so the orb follows syllables without flicker. */
export function smoothLevel(previous: number, next: number) {
  return previous + (next - previous) * (next > previous ? 0.5 : 0.14);
}

/** A speech-like loudness used when the playback path cannot report a level. */
export function speakingFallbackLevel(elapsedMs: number) {
  const t = elapsedMs / 1000;
  const wave = 0.5 + 0.32 * Math.sin(t * Math.PI * 2 * 3.1) + 0.18 * Math.sin(t * Math.PI * 2 * 1.3 + 1);
  return 0.04 + 0.16 * Math.min(1, Math.max(0, wave));
}
