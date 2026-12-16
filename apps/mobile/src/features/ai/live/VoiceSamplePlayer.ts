import type * as AudioAPI from "react-native-audio-api";
import { decodePcm16 } from "./pcm";

/** Plays a short Zen voice preview on iOS and Android. Separate from the live voice audio, which owns the microphone. */
export class VoiceSamplePlayer {
  private context: AudioAPI.AudioContext | null = null;
  private source: AudioAPI.AudioBufferSourceNode | null = null;
  private finish: (() => void) | null = null;

  prepare() {}
  async play(audio: string, sampleRate: number) {
    this.stop();
    if (!this.context) {
      // Load only when a preview is played; the module requires a rebuilt native app.
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- Native module must load only on demand.
      const api = require("react-native-audio-api") as typeof AudioAPI;
      this.context = new api.AudioContext({ sampleRate });
    }
    const context = this.context;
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
