/** Loudness of an approved reply, used only to animate Zen's orb. Nothing is stored. */
export const LEVEL_WINDOW_SECONDS = 0.05;

export function rmsEnvelope(samples: Float32Array, sampleRate: number, windowSeconds = LEVEL_WINDOW_SECONDS) {
  const size = Math.max(1, Math.round(sampleRate * windowSeconds));
  const envelope = new Float32Array(Math.ceil(samples.length / size));
  for (let window = 0; window < envelope.length; window++) {
    const start = window * size, end = Math.min(samples.length, start + size);
    let energy = 0;
    for (let i = start; i < end; i++) energy += samples[i] * samples[i];
    envelope[window] = Math.sqrt(energy / Math.max(1, end - start));
  }
  return envelope;
}

/** Tracks the level of the reply that is playing, against the audio clock. */
export class PlaybackLevel {
  private envelope: Float32Array | null = null;
  private startedAt = 0;
  start(samples: Float32Array, sampleRate: number, now: number) {
    this.envelope = rmsEnvelope(samples, sampleRate);
    this.startedAt = now;
  }
  stop() { this.envelope = null; }
  at(now: number) {
    const index = Math.floor((now - this.startedAt) / LEVEL_WINDOW_SECONDS);
    return this.envelope && index >= 0 && index < this.envelope.length ? this.envelope[index] : 0;
  }
}
