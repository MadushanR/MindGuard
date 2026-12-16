import { act, cleanup, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo, Animated, StyleSheet } from "react-native";
import { ORB_FLOW_MS } from "../ZenOrbArt";
import { ZenOrb } from "../ui";
import {
  SPEAKING_SCALE_RANGE,
  levelToScale,
  orbMotion,
  smoothLevel,
  speakingFallbackLevel,
} from "../zenOrbMotion";
import { PlaybackLevel, rmsEnvelope } from "../../features/ai/live/outputLevel";

let mockReducedPreference = false;
jest.mock("../../features/ai/AIProvider", () => ({
  useAI: () => ({ model: { saved: { preferences: { reducedMotion: mockReducedPreference } } } }),
}));

describe("level-to-scale mapping", () => {
  test("silence and missing levels keep the orb at rest", () => {
    expect(levelToScale(0)).toBe(1);
    expect(levelToScale(0.005)).toBe(1);
    expect(levelToScale(null)).toBe(1);
    expect(levelToScale(undefined)).toBe(1);
    expect(levelToScale(Number.NaN)).toBe(1);
  });
  test("louder speech grows the orb, capped at full loudness", () => {
    const quiet = levelToScale(0.03), normal = levelToScale(0.1), loud = levelToScale(0.25);
    expect(quiet).toBeGreaterThan(1);
    expect(normal).toBeGreaterThan(quiet);
    expect(loud).toBeGreaterThan(normal);
    expect(loud).toBeCloseTo(1 + SPEAKING_SCALE_RANGE);
    expect(levelToScale(1)).toBeCloseTo(1 + SPEAKING_SCALE_RANGE);
  });
  test("reduced motion keeps the orb static at any loudness", () => {
    for (const level of [0, 0.1, 0.25, 1]) expect(levelToScale(level, true)).toBe(1);
  });
  test("smoothing rises quickly and falls gently", () => {
    expect(smoothLevel(0, 0.2)).toBeCloseTo(0.1);
    expect(smoothLevel(0.2, 0)).toBeGreaterThan(0.15);
  });
  test("the fallback pulse stays within speech-like levels", () => {
    for (let ms = 0; ms < 3000; ms += 37) {
      const level = speakingFallbackLevel(ms);
      expect(level).toBeGreaterThanOrEqual(0.04);
      expect(level).toBeLessThanOrEqual(0.2);
    }
  });
});

describe("motion by voice state", () => {
  test("speaking follows loudness; idle and listening breathe; paused states rest", () => {
    expect(orbMotion("speaking", false)).toBe("speak");
    expect(orbMotion("ready", false)).toBe("breathe");
    expect(orbMotion("listening", false)).toBe("breathe");
    expect(orbMotion("muted", false)).toBe("static");
    expect(orbMotion("error", false)).toBe("static");
  });
  test("reduced motion is static in every state", () => {
    for (const state of ["speaking", "ready", "listening", "processing"])
      expect(orbMotion(state, true)).toBe("static");
  });
});

describe("playback loudness", () => {
  test("the envelope measures RMS per 50 ms window", () => {
    const samples = new Float32Array(2400);
    for (let i = 0; i < 1200; i++) samples[i] = 0.5 * Math.sin((i / 24) * Math.PI * 2);
    const envelope = rmsEnvelope(samples, 24000);
    expect(envelope).toHaveLength(2);
    expect(envelope[0]).toBeCloseTo(0.5 / Math.SQRT2, 2);
    expect(envelope[1]).toBe(0);
  });
  test("the level follows the audio clock and clears when playback stops", () => {
    const meter = new PlaybackLevel();
    expect(meter.at(0)).toBe(0);
    meter.start(new Float32Array(2400).fill(0.2), 24000, 10);
    expect(meter.at(10.02)).toBeCloseTo(0.2);
    expect(meter.at(10.2)).toBe(0);
    expect(meter.at(9)).toBe(0);
    meter.stop();
    expect(meter.at(10.02)).toBe(0);
  });
  test("a streamed reply's pieces are followed one after another", () => {
    const meter = new PlaybackLevel();
    meter.add(new Float32Array(2400).fill(0.2), 24000, 10);
    meter.add(new Float32Array(2400).fill(0.4), 24000, 10.1);
    expect(meter.at(10.02)).toBeCloseTo(0.2);
    expect(meter.at(10.12)).toBeCloseTo(0.4);
    expect(meter.at(10.25)).toBe(0);
  });
});

describe("ZenOrb while Zen speaks", () => {
  const scale = () => {
    const style = StyleSheet.flatten(screen.getByTestId("zen-orb-body", { includeHiddenElements: true }).props.style);
    const transform = (style.transform ?? []) as { scale?: number }[];
    return transform.find((entry) => entry.scale !== undefined)?.scale ?? 1;
  };
  beforeEach(() => {
    jest.useFakeTimers();
    mockReducedPreference = false;
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  });
  afterEach(async () => {
    await cleanup();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  test("grows with the playback level", async () => {
    const outputLevel = jest.fn(() => 0.25);
    await render(<ZenOrb state="speaking" outputLevel={outputLevel} />);
    await act(async () => { jest.advanceTimersByTime(500); });
    expect(outputLevel).toHaveBeenCalled();
    expect(scale()).toBeGreaterThan(1.1);
  });
  test("falls back to the speaking state when no level is available", async () => {
    await render(<ZenOrb state="speaking" outputLevel={() => null} />);
    await act(async () => { jest.advanceTimersByTime(500); });
    expect(scale()).toBeGreaterThan(1);
  });
  test("stays static when the in-app reduced-motion preference is on", async () => {
    mockReducedPreference = true;
    const outputLevel = jest.fn(() => 0.25);
    await render(<ZenOrb state="speaking" outputLevel={outputLevel} />);
    await act(async () => { jest.advanceTimersByTime(500); });
    expect(outputLevel).not.toHaveBeenCalled();
    expect(scale()).toBe(1);
  });
  test("stays static when the system asks for reduced motion", async () => {
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
    const outputLevel = jest.fn(() => 0.25);
    await render(<ZenOrb state="speaking" outputLevel={outputLevel} />);
    await act(async () => { jest.advanceTimersByTime(500); });
    expect(outputLevel).not.toHaveBeenCalled();
    expect(scale()).toBe(1);
  });
});

describe("ZenOrb live rings", () => {
  // Jest's native-driver mock does not move values in JS, so check which animations start.
  const ringAnimations = (timing: jest.SpyInstance) =>
    timing.mock.calls.filter(([, config]) => (config as { duration?: number }).duration === ORB_FLOW_MS);
  beforeEach(() => {
    jest.useFakeTimers();
    mockReducedPreference = false;
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  });
  afterEach(async () => {
    await cleanup();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  test("the rings drift around the sphere while Zen is idle", async () => {
    const timing = jest.spyOn(Animated, "timing");
    await render(<ZenOrb />);
    await act(async () => { jest.advanceTimersByTime(100); });
    expect(ringAnimations(timing).length).toBeGreaterThan(0);
  });
  test("reduced motion holds the rings still", async () => {
    mockReducedPreference = true;
    const timing = jest.spyOn(Animated, "timing");
    await render(<ZenOrb />);
    await act(async () => { jest.advanceTimersByTime(100); });
    expect(ringAnimations(timing)).toHaveLength(0);
    expect(screen.getByTestId("zen-orb-bands", { includeHiddenElements: true })).toBeTruthy();
  });
});
