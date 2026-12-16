import { decodePcm16, encodePcm16, SpeechActivity } from "../live/pcm";

test("PCM frames use signed little-endian 16-bit samples and saturate safely", () => {
  const encoded = encodePcm16(new Float32Array([-2, -1, 0, 1, 2]));
  expect(encoded).toBe("AIAAgAAA/3//fw==");
  const decoded = decodePcm16(encoded);
  expect(decoded[0]).toBe(-1);
  expect(decoded[2]).toBe(0);
  expect(decoded[3]).toBeCloseTo(1, 4);
});
test("malformed and incomplete approved audio never reaches a playback buffer", () => {
  for (const value of ["", "?abc", "AAA", "AA==", "AAA==="]) {
    expect(() => decodePcm16(value)).toThrow("INVALID_APPROVED_AUDIO");
  }
});
const frame = (level: number) => new Float32Array(2400).fill(level);
test("local speech activity needs about 0.4 s of sustained sound and resets after silence", () => {
  const detector = new SpeechActivity();
  const speech = frame(0.1);
  expect([1, 2, 3].map(() => detector.accept(speech))).toEqual([false, false, false]);
  expect(detector.accept(speech)).toBe(true);
  expect(detector.accept(speech)).toBe(false);
  for (let i = 0; i < 6; i++) expect(detector.accept(frame(0))).toBe(false);
  expect([1, 2, 3].map(() => detector.accept(speech))).toEqual([false, false, false]);
  expect(detector.accept(speech)).toBe(true);
});
test("short noises such as a cough, click or door are not speech", () => {
  const detector = new SpeechActivity();
  for (let i = 0; i < 20; i++) {
    expect(detector.accept(frame(0.3))).toBe(false);
    expect(detector.accept(frame(0.3))).toBe(false);
    for (let j = 0; j < 4; j++) expect(detector.accept(frame(0.002))).toBe(false);
  }
});
test("a steady background is learned, so only sound clearly above it counts", () => {
  const detector = new SpeechActivity();
  for (let i = 0; i < 30; i++) detector.accept(frame(0.03));
  for (let i = 0; i < 6; i++) expect(detector.accept(frame(0.05))).toBe(false);
  expect([1, 2, 3, 4].map(() => detector.accept(frame(0.2))).some(Boolean)).toBe(true);
});
test("while Zen is playing, quieter echo does not count but clear speech does", () => {
  const echo = new SpeechActivity();
  for (let i = 0; i < 8; i++) expect(echo.accept(frame(0.05), true)).toBe(false);
  const speech = new SpeechActivity();
  expect([1, 2, 3, 4].map(() => speech.accept(frame(0.15), true)).some(Boolean)).toBe(true);
});
