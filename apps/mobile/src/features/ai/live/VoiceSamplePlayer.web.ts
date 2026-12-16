import { decodePcm16 } from "./pcm";

/** Plays a short Zen voice preview in the browser. Separate from the live voice audio, which owns the microphone. */
export class VoiceSamplePlayer {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private finish: (() => void) | null = null;

  /** Call synchronously inside the tap, before any await, so the browser allows playback. */
  prepare() {
    this.context ??= new AudioContext();
    void this.context.resume().catch(() => {});
  }
  async play(audio: string, sampleRate: number) {
    this.stop();
    this.prepare();
    const context = this.context!;
    await context.resume();
    const samples = decodePcm16(audio);
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    this.source = source;
    await new Promise<void>((resolve) => {
      this.finish = resolve;
      source.onended = () => {
        if (this.source !== source) return;
        source.disconnect();
        this.source = null;
        this.finish = null;
        resolve();
      };
      source.start();
    });
  }
  stop() {
    const source = this.source;
    this.source = null;
    if (source) { source.onended = null; source.stop(); source.disconnect(); }
    this.finish?.();
    this.finish = null;
  }
  dispose() {
    this.stop();
    const context = this.context;
    this.context = null;
    void context?.close().catch(() => {});
  }
}
