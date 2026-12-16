// Streamed voice replies: audio is released only after the reply text it can contain has passed the output policy.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CheckedAudioGate,
  ConversationSafetyPolicy,
  ConversationSession,
  VoiceError,
  processStreamingVoiceTurn,
  type ReplySink,
} from "../src/index.js";

const policy = () =>
  new ConversationSafetyPolicy({
    version: "TEST-ONLY",
    fixedResourcePhrases: ["synthetic resource trigger"],
    blockedOutputPhrases: ["synthetic disallowed output", "short"],
  });
/** Base64 PCM16 for `seconds` of 24 kHz audio, tagged so tests can tell pieces apart. */
const piece = (seconds: number, tag: string) => tag + "A".repeat(Math.round(seconds * 48000 / 3) * 4 - tag.length);
const LOOKAHEAD = "synthetic disallowed output".length + 2;

test("the lookahead is the longest output rule plus a margin", () => {
  assert.equal(policy().outputLookahead, LOOKAHEAD);
});

test("audio is held until the checked text reaches what it can contain plus the lookahead", () => {
  const released: string[] = [];
  const gate = new CheckedAudioGate(policy(), (a) => released.push(a));
  gate.addText("Hello there. ");
  gate.addAudio(piece(0.1, "one"));
  assert.equal(released.length, 0, "only 12 checked characters exist");
  gate.addText("I hear you.");
  assert.equal(released.length, 0, `needs ${12 + LOOKAHEAD} checked characters`);
  gate.addText(" That sounds really hard today.");
  assert.equal(released.length, 1);
  assert.ok(released[0].startsWith("one"));
});

test("a blocked phrase split across text deltas and audio pieces is caught before any of it is released", () => {
  const released: string[] = [];
  const gate = new CheckedAudioGate(policy(), (a) => released.push(a));
  const clean = "That is a very understandable way to feel after a long week. ";
  gate.addText(clean);
  gate.addAudio(piece(0.1, "early"));
  gate.addText("x".repeat(LOOKAHEAD));
  assert.deepEqual(released.map((a) => a.slice(0, 5)), ["early"], "clean audio well before the phrase plays");
  gate.addText(" synthetic disal");
  gate.addAudio(piece(0.1, "phrase-start"));
  gate.addText("lowed output");
  assert.equal(gate.blocked?.reasonCode, "OUTPUT_RULE_MATCH");
  gate.addText(" and more harmless words to fill the lookahead completely.");
  gate.addAudio(piece(0.1, "after"));
  assert.equal(gate.finish(clean).route, "BLOCKED");
  assert.equal(released.length, 1, "nothing that overlaps the phrase, or follows it, is released");
});

test("if the text falls behind the audio, audio is held to what a fast speaker could say", () => {
  const released: string[] = [];
  const gate = new CheckedAudioGate(policy(), (a) => released.push(a));
  gate.addText("Okay.");
  for (let i = 0; i < 20; i++) gate.addAudio(piece(0.1, `p${i}`));
  // 2 s of audio could voice 40 characters; with the lookahead, 71 checked characters are needed for all of it.
  gate.addText(" " + "a".repeat(30));
  const partly = released.length;
  assert.ok(partly > 0 && partly < 20, `released ${partly} of 20`);
  gate.addText("b".repeat(40));
  assert.equal(released.length, 20);
});

test("finish releases the rest of an approved reply, and holds back the rest of a blocked one", () => {
  const ok: string[] = [];
  const gate = new CheckedAudioGate(policy(), (a) => ok.push(a));
  gate.addText("Take a slow breath.");
  gate.addAudio(piece(0.1, "a"));
  gate.addAudio(piece(0.1, "b"));
  assert.equal(ok.length, 0);
  assert.equal(gate.finish("Take a slow breath.").route, "PERMITTED");
  assert.equal(ok.length, 2);

  const none: string[] = [];
  const blocked = new CheckedAudioGate(policy(), (a) => none.push(a));
  blocked.addText("Take a slow breath.");
  blocked.addAudio(piece(0.1, "a"));
  assert.equal(blocked.finish("Take a slow breath. Synthetic   DISALLOWED output.").reasonCode, "OUTPUT_RULE_MATCH");
  assert.equal(none.length, 0);
});

test("nothing is released while release is not yet allowed", () => {
  const released: string[] = [];
  let allowed = false;
  const gate = new CheckedAudioGate(policy(), (a) => released.push(a), () => allowed);
  gate.addText("A".repeat(10));
  gate.addAudio(piece(0.1, "a"));
  gate.addText("B".repeat(60));
  assert.equal(released.length, 0);
  allowed = true;
  gate.flush();
  assert.equal(released.length, 1);
});

/** A provider that streams a scripted reply through the sink, text slightly ahead of audio. */
function scripted(reply: string, pieces = 8) {
  const calls = { cancelled: 0, requested: 0 };
  let rejectPending: ((e: Error) => void) | undefined;
  const provider = {
    cancelPendingReply: () => { calls.cancelled++; rejectPending?.(new VoiceError("CANCELLED")); },
    requestApprovedVoiceReply: () => Promise.reject(new Error("not used")),
    async requestStreamedVoiceReply(_t: string, _c: unknown, _s: AbortSignal, sink: ReplySink) {
      calls.requested++;
      return new Promise<{ audio: string; transcript: string; responseId: string }>((resolve, reject) => {
        rejectPending = reject;
        const words = reply.split(/(?<= )/);
        let w = 0;
        for (let i = 0; i < pieces; i++) {
          const until = Math.ceil(((i + 1) / pieces) * words.length);
          while (w < until) sink.text(words[w++]);
          sink.audio(piece(0.2, `p${i}`));
        }
        queueMicrotask(() => resolve({ audio: "", transcript: reply, responseId: "r" }));
      });
    },
  };
  return { provider, calls };
}
function turnSetup() {
  const session = new ConversationSession("s", "alice", Date.now() + 60000);
  const generation = session.beginTurn("t");
  return { session, generation, turn: { sessionId: "s", turnId: "t", transcript: "I feel tired.", completed: true, interrupted: false } };
}

test("an approved streamed reply releases every piece, in order", async () => {
  const { session, generation, turn } = turnSetup();
  const { provider } = scripted("It makes sense to feel tired after a long day. Try to rest a little and drink some water. ");
  const released: string[] = [];
  const result = await processStreamingVoiceTurn({
    session, generation, turn, policy: policy(), provider, context: [], signal: new AbortController().signal,
    access: { check: async () => {} }, release: (a) => released.push(a),
  });
  assert.equal(result.decision.route, "PERMITTED");
  assert.equal(result.chunks, 8);
  assert.deepEqual(released.map((a) => a.slice(0, 2)), ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
});

test("a blocked phrase mid-reply stops the reply and reports what was already released", async () => {
  const { session, generation, turn } = turnSetup();
  const reply = "It makes sense to feel tired after such a long and busy day at work. " +
    "Here is a synthetic disallowed output that must never be heard. Then more words follow here.";
  const { provider, calls } = scripted(reply, 10);
  const released: string[] = [];
  const result = await processStreamingVoiceTurn({
    session, generation, turn, policy: policy(), provider, context: [], signal: new AbortController().signal,
    access: { check: async () => {} }, release: (a) => released.push(a),
  });
  assert.equal(result.decision.route, "BLOCKED");
  assert.equal(result.decision.reasonCode, "OUTPUT_RULE_MATCH");
  assert.equal(calls.cancelled, 1);
  assert.equal(result.chunks, released.length);
  assert.ok(released.length < 10);
  assert.equal("candidate" in result, false);
});

test("crisis input is routed before any generation or audio", async () => {
  const { session, generation, turn } = turnSetup();
  const { provider, calls } = scripted("Never generated.");
  const result = await processStreamingVoiceTurn({
    session, generation, turn: { ...turn, transcript: "a synthetic resource trigger" }, policy: policy(), provider,
    context: [], signal: new AbortController().signal, access: { check: async () => {} }, release: () => assert.fail(),
  });
  assert.equal(result.decision.route, "FIXED_RESOURCES");
  assert.equal(calls.requested, 0);
});

test("no audio is released until access has been re-checked, and a failed re-check releases nothing", async () => {
  const { session, generation, turn } = turnSetup();
  const { provider, calls } = scripted("It makes sense to feel tired after a long day. Rest a little and drink some water. ");
  let checks = 0;
  await assert.rejects(processStreamingVoiceTurn({
    session, generation, turn, policy: policy(), provider, context: [], signal: new AbortController().signal,
    access: { check: async () => { if (++checks === 2) throw new VoiceError("ACCESS_REVOKED"); } },
    release: () => assert.fail("released without access"),
  }), /ACCESS_REVOKED/);
  assert.equal(calls.cancelled, 1);
});

test("a superseded turn releases nothing more", async () => {
  const { session, generation, turn } = turnSetup();
  const { provider } = scripted("It makes sense to feel tired after a long day. Rest a little and drink some water. ", 4);
  const released: string[] = [];
  let checks = 0;
  const pending = processStreamingVoiceTurn({
    session, generation, turn, policy: policy(), provider, context: [], signal: new AbortController().signal,
    access: { check: async () => { if (++checks === 2) session.beginTurn("newer"); } }, release: (a) => released.push(a),
  });
  await assert.rejects(pending, /STALE_TURN/);
  assert.equal(released.length, 0);
});
