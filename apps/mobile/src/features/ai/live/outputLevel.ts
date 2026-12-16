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

/** Tracks the level of the reply that is playing, against the audio clock. A streamed reply adds one segment per piece. */
export class PlaybackLevel {
  private segments: { envelope: Float32Array; startedAt: number }[] = [];
  start(samples: Float32Array, sampleRate: number, now: number) {
    this.segments = [];
    this.add(samples, sampleRate, now);
  }
  add(samples: Float32Array, sampleRate: number, startAt: number) {
    this.segments.push({ envelope: rmsEnvelope(samples, sampleRate), startedAt: startAt });
  }
  stop() { this.segments = []; }
  at(now: number) {
    for (let i = this.segments.length - 1; i >= 0; i--) {
      const { envelope, startedAt } = this.segments[i];
      if (now < startedAt) continue;
      const index = Math.floor((now - startedAt) / LEVEL_WINDOW_SECONDS);
      return index < envelope.length ? envelope[index] : 0;
    }
    return 0;
  }
}
