const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodePcm16(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  let result = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    result += alphabet[(n >>> 18) & 63] + alphabet[(n >>> 12) & 63] +
      (i + 1 < bytes.length ? alphabet[(n >>> 6) & 63] : "=") +
      (i + 2 < bytes.length ? alphabet[n & 63] : "=");
  }
  return result;
}

export function decodePcm16(value: string): Float32Array<ArrayBuffer> {
  if (!value.length || value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    throw new Error("INVALID_APPROVED_AUDIO");
  const length = value.length / 4 * 3 - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0);
  if (length % 2 || length > 1440000) throw new Error("INVALID_APPROVED_AUDIO");
  const bytes = new Uint8Array(length);
  for (let i = 0, offset = 0; i < value.length; i += 4) {
    const n = (alphabet.indexOf(value[i]) << 18) | (alphabet.indexOf(value[i + 1]) << 12) |
      (Math.max(0, alphabet.indexOf(value[i + 2])) << 6) | Math.max(0, alphabet.indexOf(value[i + 3]));
    if (offset < length) bytes[offset++] = (n >>> 16) & 255;
    if (offset < length) bytes[offset++] = (n >>> 8) & 255;
    if (offset < length) bytes[offset++] = n & 255;
  }
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  return samples;
}

/**
 * Local interruption aid only; this never authorizes generation or safety routing.
 * Learns the room's background level and reports speech only after about 0.4 s of sound clearly above it
 * (4 of the last 6 100 ms frames), so coughs, clicks, taps, doors and short bursts of Zen's own echo
 * do not count. `strict` raises the bar while Zen is playing, when echo can leak into the microphone.
 */
export class SpeechActivity {
  private floor = 0.01;
  private recent: boolean[] = [];
  private speaking = false;
  accept(samples: Float32Array, strict = false): boolean {
    let energy = 0;
    for (const sample of samples) energy += sample * sample;
    const level = Math.sqrt(energy / Math.max(1, samples.length));
    const threshold = Math.max(strict ? 0.06 : 0.035, this.floor * (strict ? 4 : 3));
    const loud = level > threshold;
    // Quiet frames track the background quickly; loud ones only very slowly, so speech does not raise the bar.
    this.floor += (level - this.floor) * (loud ? 0.005 : level < this.floor ? 0.5 : 0.05);
    this.recent.push(loud);
    if (this.recent.length > 6) this.recent.shift();
    if (this.recent.filter(Boolean).length < 4) {
      if (!this.recent.slice(-3).some(Boolean)) this.speaking = false;
      return false;
    }
    if (this.speaking) return false;
    this.speaking = true;
    return true;
  }
}
