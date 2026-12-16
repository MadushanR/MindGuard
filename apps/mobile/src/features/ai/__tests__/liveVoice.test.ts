import {
  VoiceSessionController,
  type VoiceSocket,
  type VoiceAudioPort,
  type VoiceUpdate,
} from "../live/VoiceSessionController";
import {
  voiceDecisionEvent, voiceReplyChunk, voiceReplyEvent, voiceStreamedReplyEvent, voiceTranscriptFailureEvent,
} from "@mindguard/contracts";

const turnRef = (turnId: string, generation: number) => ({ sessionId: "session-1", turnId, generation, policyVersion: "TEST-ONLY" });
/** PMP-193 wire format for an approved reply. */
const approved = (turnId: string, generation: number) => ({ type: "turn.outcome", event: voiceReplyEvent(turnRef(turnId, generation), "AAA=") });

function setup(permission = true) {
  const sent: Record<string, unknown>[] = [];
  const socket: VoiceSocket = {
    readyState: 1,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send: (value) => sent.push(JSON.parse(value)),
    close: jest.fn(),
  };
  const audio: VoiceAudioPort = {
    requestPermission: jest.fn(async () => permission),
    startCapture: jest.fn(async () => {}),
    stopCapture: jest.fn(),
    stopPlayback: jest.fn(),
    playApprovedReply: jest.fn(async () => {}),
    queueApprovedAudio: jest.fn(),
    finishQueuedAudio: jest.fn(async () => {}),
  };
  const updates: VoiceUpdate[] = [];
  const request = jest.fn(async () => ({
    ok: true,
    json: async () => ({ sessionId: "session-1" }),
  })) as unknown as typeof fetch;
  const client = new VoiceSessionController(
    "https://example.invalid",
    "test-token",
    audio,
    (u) => updates.push(u),
    request,
    () => socket,
  );
  const tick = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };
  const event = async (value: unknown) => {
    socket.onmessage?.({ data: JSON.stringify(value) });
    await tick();
  };
  const start = async () => {
    const starting = client.start();
    await tick();
    socket.onopen?.();
    await event({ type: "session.ready", sessionId: "session-1" });
    await starting;
  };
  return { client, audio, socket, updates, sent, request, tick, event, start };
}
test("permission denial never starts capture or creates a backend session", async () => {
  const h = setup(false);
  await h.client.start();
  expect(h.request).not.toHaveBeenCalled();
  expect(h.audio.startCapture).not.toHaveBeenCalled();
  expect(h.updates.at(-1)?.error).toBe("MICROPHONE_PERMISSION_REQUIRED");
});
test("authentication is sent as a first socket event, never in its URL", async () => {
  const h = setup();
  await h.start();
  expect(h.sent[0]).toEqual({
    type: "authenticate",
    token: "test-token",
    sessionId: "session-1",
  });
  expect(h.audio.startCapture).toHaveBeenCalledTimes(1);
  h.client.stop();
});
test("wrong-turn output is discarded and a matching checked reply is played", async () => {
  const h = setup();
  await h.start();
  await h.event({
    type: "turn.started",
    sessionId: "session-1",
    turnId: "turn-2",
    generation: 2,
  });
  await h.event(approved("turn-1", 1));
  expect(h.audio.playApprovedReply).not.toHaveBeenCalled();
  await h.event(approved("turn-2", 2));
  expect(h.audio.playApprovedReply).toHaveBeenCalledTimes(1);
  h.client.stop();
});
test("stop suppresses late events and immediately stops capture and playback", async () => {
  const h = setup();
  await h.start();
  const oldHandler = h.socket.onmessage;
  h.client.stop();
  oldHandler?.({
    data: JSON.stringify(approved("turn", 1)),
  });
  await h.tick();
  expect(h.audio.playApprovedReply).not.toHaveBeenCalled();
  expect(h.audio.stopCapture).toHaveBeenCalled();
  expect(h.audio.stopPlayback).toHaveBeenCalled();
  expect(h.updates.at(-1)?.state).toBe("stopped");
});
test("unmute waits for server authorization before resuming capture", async () => {
  const h = setup();
  await h.start();
  await h.client.setMuted(true);
  await h.client.setMuted(false);
  expect(h.audio.startCapture).toHaveBeenCalledTimes(1);
  await h.event({ type: "state", state: "listening" });
  expect(h.audio.startCapture).toHaveBeenCalledTimes(2);
  h.client.stop();
});
test("stop during recovery prevents a second attempt or microphone restart", async () => {
  const h = setup();
  let finishPermission: (allowed: boolean) => void = () => {};
  h.audio.requestPermission = jest.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finishPermission = resolve;
      }),
  );
  const recovery = h.client.reconnect();
  await h.tick();
  h.client.stop();
  finishPermission(false);
  await recovery;
  expect(h.audio.requestPermission).toHaveBeenCalledTimes(1);
  expect(h.audio.startCapture).not.toHaveBeenCalled();
  expect(h.updates.at(-1)?.state).toBe("stopped");
});
test("interrupted playback is never acknowledged as a fully heard reply", async () => {
  const h = setup();
  await h.start();
  let finishPlayback: () => void = () => {};
  h.audio.playApprovedReply = jest.fn(
    () =>
      new Promise<void>((resolve) => {
        finishPlayback = resolve;
      }),
  );
  await h.event({
    type: "turn.started",
    sessionId: "session-1",
    turnId: "turn-1",
    generation: 1,
  });
  await h.event(approved("turn-1", 1));
  h.client.interrupt();
  finishPlayback();
  await h.tick();
  expect(h.sent.some((event) => event.type === "playback.completed")).toBe(
    false,
  );
  h.client.stop();
});

test("duplicate approval and older turn-start events cannot replay a heard reply", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 3 });
  const reply = approved("t", 3);
  await h.event(reply);
  await h.event(reply);
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "old", generation: 2 });
  await h.event(approved("old", 2));
  expect(h.audio.playApprovedReply).toHaveBeenCalledTimes(1);
  h.client.stop();
});

test("a rejected obsolete playback cannot fail the stopped session", async () => {
  const h = setup();
  await h.start();
  let rejectPlayback: (error: Error) => void = () => {};
  h.audio.playApprovedReply = jest.fn(() => new Promise<void>((_resolve, reject) => { rejectPlayback = reject; }));
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event(approved("t", 1));
  h.client.stop();
  rejectPlayback(new Error("late playback failure"));
  await h.tick();
  expect(h.updates.at(-1)?.state).toBe("stopped");
});

test("text transfer stops local capture before the remote request completes", async () => {
  const h = setup();
  await h.start();
  let finish: (response: Response) => void = () => {};
  (h.request as jest.Mock).mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
  const transfer = h.client.handoff();
  expect(h.audio.stopCapture).toHaveBeenCalled();
  expect(h.audio.stopPlayback).toHaveBeenCalled();
  finish({ ok: true, json: async () => ({ sessionId: "text-1", messages: [], expiresAt: Date.now() + 10000 }) } as Response);
  expect((await transfer).sessionId).toBe("text-1");
  expect(h.updates.at(-1)?.state).toBe("stopped");
});

test("stopping cancels an automatically scheduled recovery", async () => {
  const h = setup();
  await h.start();
  jest.useFakeTimers();
  try {
    h.socket.onclose?.();
    expect(h.updates.at(-1)?.state).toBe("reconnecting");
    h.client.stop();
    await jest.advanceTimersByTimeAsync(1000);
    expect(h.audio.startCapture).toHaveBeenCalledTimes(1);
    expect(h.updates.at(-1)?.state).toBe("stopped");
  } finally { jest.useRealTimers(); }
});

// PMP-193: versioned voice turn outcomes.
test("a fixed-resource outcome stops voice even after a local interrupt, without reconnecting", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  h.client.interrupt();
  await h.event({ type: "turn.outcome", event: voiceDecisionEvent(turnRef("t", 1), { route: "FIXED_RESOURCES", reasonCode: "REVIEWED_RULE_MATCH", policyVersion: "TEST-ONLY" }) });
  expect(h.updates.at(-1)).toMatchObject({ state: "error", error: "RESPONSE_NOT_PERMITTED", resourceRoute: true });
  h.socket.onclose?.();
  await h.tick();
  expect(h.updates.at(-1)?.state).not.toBe("reconnecting");
  expect(h.audio.playApprovedReply).not.toHaveBeenCalled();
});

test("a missing transcript ends voice with its reason and plays nothing", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event({ type: "turn.outcome", event: voiceTranscriptFailureEvent(turnRef("t", 1), "TRANSCRIPT_TIMEOUT") });
  expect(h.updates.at(-1)).toMatchObject({ state: "error", error: "TRANSCRIPT_TIMEOUT" });
  expect(h.audio.playApprovedReply).not.toHaveBeenCalled();
});

test("malformed outcomes are rejected and outcomes for another session are ignored", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event({ type: "turn.outcome", event: { ...voiceReplyEvent({ ...turnRef("t", 1), sessionId: "other" }, "AAA=") } });
  expect(h.audio.playApprovedReply).not.toHaveBeenCalled();
  expect(h.updates.at(-1)?.state).toBe("listening");
  await h.event({ type: "turn.outcome", event: { ...voiceReplyEvent(turnRef("t", 1), "AAA="), sessionClosed: true } });
  expect(h.updates.at(-1)).toMatchObject({ state: "error", error: "INVALID_SERVER_EVENT" });
  expect(h.audio.playApprovedReply).not.toHaveBeenCalled();
});

// PMP-164 client scenarios: visible state and microphone status (IDs in docs/VOICE-SAFETY-SCENARIOS.md).
test("VS-10 client: mute shows muted with the microphone off and drops a reply for the muted turn", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.client.setMuted(true);
  expect(h.updates.at(-1)).toMatchObject({ state: "muted", microphoneActive: false });
  expect(h.audio.stopCapture).toHaveBeenCalled();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "while-muted", generation: 2 });
  await h.event(approved("t", 1));
  expect(h.audio.playApprovedReply).not.toHaveBeenCalled();
  expect(h.updates.at(-1)?.state).toBe("muted");
});

test("VS-08 client: speaking over Zen stops playback, returns to listening and keeps the connection", async () => {
  const h = setup();
  await h.start();
  h.audio.playApprovedReply = jest.fn(() => new Promise<void>(() => {}));
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event(approved("t", 1));
  expect(h.updates.at(-1)?.state).toBe("speaking");
  h.client.interrupt();
  expect(h.audio.stopPlayback).toHaveBeenCalled();
  expect(h.updates.at(-1)).toMatchObject({ state: "listening" });
  expect(h.sent.at(-1)).toMatchObject({ type: "interrupt", turnId: "t", generation: 1 });
  expect(h.socket.close).not.toHaveBeenCalled();
});

test("VS-09 client: transport loss shows reconnecting, separate from an interruption", async () => {
  const h = setup();
  await h.start();
  h.socket.onclose?.();
  await h.tick();
  expect(h.updates.at(-1)).toMatchObject({ state: "reconnecting", microphoneActive: false, error: "CONNECTION_CLOSED" });
  h.client.stop();
});

test("VS-01 client: a transcript timeout outcome ends voice with the microphone off", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event({ type: "turn.outcome", event: voiceTranscriptFailureEvent(turnRef("t", 1), "TRANSCRIPT_TIMEOUT") });
  expect(h.updates.at(-1)).toMatchObject({ state: "error", microphoneActive: false, error: "TRANSCRIPT_TIMEOUT" });
});

/** Captures the microphone callbacks the controller hands to the audio port. */
function microphone(h: ReturnType<typeof setup>) {
  const [onAudio, onSpeech] = (h.audio.startCapture as jest.Mock).mock.calls[0] as [(audio: string) => void, () => void];
  const audioSent = () => h.sent.filter((e) => e.type === "audio").map((e) => e.audio);
  return { onAudio, onSpeech, audioSent };
}

test("while Zen speaks, noise is held back and never interrupts; confirmed speech interrupts and sends the held audio first", async () => {
  const h = setup();
  await h.start();
  const mic = microphone(h);
  mic.onAudio("listening-frame");
  expect(mic.audioSent()).toEqual(["listening-frame"]);
  h.audio.playApprovedReply = jest.fn(() => new Promise<void>(() => {}));
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event(approved("t", 1));
  expect(h.updates.at(-1)?.state).toBe("speaking");
  for (let i = 0; i < 10; i++) mic.onAudio(`held-${i}`);
  expect(mic.audioSent()).toEqual(["listening-frame"]);
  expect(h.sent.some((e) => e.type === "interrupt")).toBe(false);
  mic.onSpeech();
  expect(h.sent.find((e) => e.type === "interrupt")).toMatchObject({ turnId: "t", generation: 1 });
  expect(h.audio.stopPlayback).toHaveBeenCalled();
  // Only the most recent 0.8 s is kept, then live audio follows.
  expect(mic.audioSent()).toEqual(["listening-frame", ...[2, 3, 4, 5, 6, 7, 8, 9].map((i) => `held-${i}`)]);
  mic.onAudio("live");
  expect(mic.audioSent().at(-1)).toBe("live");
  h.client.stop();
});

test("while Zen is thinking, noise does not cancel the reply", async () => {
  const h = setup();
  await h.start();
  const mic = microphone(h);
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event({ type: "state", state: "processing" });
  mic.onAudio("cough");
  expect(mic.audioSent()).toEqual([]);
  await h.event(approved("t", 1));
  expect(h.audio.playApprovedReply).toHaveBeenCalledTimes(1);
  h.client.stop();
});

test("held audio from an earlier reply is never sent later", async () => {
  const h = setup();
  await h.start();
  const mic = microphone(h);
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event({ type: "state", state: "processing" });
  mic.onAudio("stale");
  await h.event(approved("t", 1));
  expect(h.updates.at(-1)?.state).toBe("listening");
  mic.onAudio("fresh");
  mic.onSpeech();
  expect(mic.audioSent()).toEqual(["fresh"]);
  h.client.stop();
});

/** PCM16 base64 for one streamed piece. */
const PIECE = "AAAA";
const piece = (turnId: string, generation: number, sequence: number) =>
  ({ type: "reply.audio", event: voiceReplyChunk(turnRef(turnId, generation), sequence, PIECE) });
const streamedReply = (turnId: string, generation: number, chunks: number) =>
  ({ type: "turn.outcome", event: voiceStreamedReplyEvent(turnRef(turnId, generation), chunks) });

test("streamed pieces play back to back as they arrive, and the reply is acknowledged after the last one plays", async () => {
  const h = setup();
  await h.start();
  let drained: () => void = () => {};
  h.audio.finishQueuedAudio = jest.fn(() => new Promise<void>((resolve) => { drained = resolve; }));
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event(piece("t", 1, 0));
  expect(h.updates.at(-1)?.state).toBe("speaking");
  await h.event(piece("t", 1, 1));
  expect(h.audio.queueApprovedAudio).toHaveBeenCalledTimes(2);
  expect(h.audio.queueApprovedAudio).toHaveBeenCalledWith(PIECE, 24000);
  await h.event(streamedReply("t", 1, 2));
  expect(h.sent.some((e) => e.type === "playback.completed")).toBe(false);
  drained();
  await h.tick();
  expect(h.sent.at(-1)).toEqual({ type: "playback.completed", turnId: "t" });
  expect(h.updates.at(-1)?.state).toBe("listening");
  expect(h.audio.playApprovedReply).not.toHaveBeenCalled();
  h.client.stop();
});

test("pieces for another turn, a stale generation or out of order are never played", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 2 });
  await h.event(piece("other", 2, 0));
  await h.event(piece("t", 1, 0));
  await h.event(piece("t", 2, 1));
  expect(h.audio.queueApprovedAudio).not.toHaveBeenCalled();
  await h.event(piece("t", 2, 0));
  await h.event(piece("t", 2, 0));
  await h.event(piece("t", 2, 2));
  expect(h.audio.queueApprovedAudio).toHaveBeenCalledTimes(1);
  h.client.stop();
});

test("a streamed reply missing a counted piece is never acknowledged as heard", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event(piece("t", 1, 0));
  await h.event(streamedReply("t", 1, 2));
  expect(h.audio.finishQueuedAudio).not.toHaveBeenCalled();
  expect(h.sent.some((e) => e.type === "playback.completed")).toBe(false);
  h.client.stop();
});

test("interrupting a streamed reply stops its pieces and it is never acknowledged", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event(piece("t", 1, 0));
  h.client.interrupt();
  expect(h.audio.stopPlayback).toHaveBeenCalled();
  await h.event(piece("t", 1, 1));
  await h.event(streamedReply("t", 1, 2));
  expect(h.audio.queueApprovedAudio).toHaveBeenCalledTimes(1);
  expect(h.sent.some((e) => e.type === "playback.completed")).toBe(false);
  h.client.stop();
});

test("a blocked outcome after some pieces stops playback and voice", async () => {
  const h = setup();
  await h.start();
  await h.event({ type: "turn.started", sessionId: "session-1", turnId: "t", generation: 1 });
  await h.event(piece("t", 1, 0));
  await h.event({ type: "turn.outcome", event: voiceDecisionEvent(turnRef("t", 1), { route: "BLOCKED", reasonCode: "OUTPUT_RULE_MATCH", policyVersion: "TEST-ONLY" }) });
  expect(h.audio.stopPlayback).toHaveBeenCalled();
  expect(h.updates.at(-1)).toMatchObject({ state: "error", error: "RESPONSE_NOT_PERMITTED" });
});
