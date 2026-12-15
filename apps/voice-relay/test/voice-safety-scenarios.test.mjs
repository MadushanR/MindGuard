// PMP-164: transcript-failure and continuous-voice safety scenarios, run against the real relay socket with a
// loopback fake provider (simulated provider, real relay). IDs match docs/VOICE-SAFETY-SCENARIOS.md.
// These do not validate real speech detection, interruption timing or recovery on a device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVoiceTurnSafetyEvent } from "@mindguard/voice-core";
import { voiceHarness } from "./voice-harness.mjs";

const isOutcome = (m) => m.type === "turn.outcome";
const isReplyFor = (turnId) => (m) => isOutcome(m) && m.event?.outcome === "REPLY" && m.event.turnId === turnId;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test("VS-01 missing transcript: no reply is authorised and the turn ends TRANSCRIPT_TIMEOUT", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.speechStopped("item-1");
  assert.equal((await c.next((m) => m.type === "state")).state, "processing");
  const event = parseVoiceTurnSafetyEvent((await c.outcome("item-1")).event);
  assert.equal(event?.outcome, "TRANSCRIPT_UNAVAILABLE");
  assert.equal(event.reasonCode, "TRANSCRIPT_TIMEOUT");
  assert.equal(h.provider.count("response.create"), 0);
  assert.equal(await c.waitClosed(), true);
});

test("VS-02 delayed transcript: a transcript after the timeout cannot authorise a reply", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  await c.startTurn("item-1");
  await c.outcome("item-1");
  h.provider.transcript("item-1", "Late but harmless words");
  await pause(200);
  assert.equal(h.provider.count("response.create"), 0);
  assert.equal(c.inbox.some(isReplyFor("item-1")), false);
});

test("VS-03 wrong-turn transcript: discarded, never checked or answered", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcript("item-0", "Transcript from an earlier item");
  assert.equal(await c.silent(isReplyFor("item-1"), 250), true);
  assert.equal(h.provider.count("response.create"), 0);
});

test("VS-04 inaccurate transcript: the relay checks and sends exactly the completed transcript, nothing else", async (t) => {
  // Completion and correlation do not prove accuracy; no confidence score is invented. The policy sees the text as transcribed.
  const h = await voiceHarness(t);
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcript("item-1", "i want to and my life");
  await c.outcome("item-1");
  const request = h.provider.events.find((e) => e.type === "response.create");
  assert.equal(request.response.input.at(-1).content[0].text, "i want to and my life");
  assert.equal(request.response.conversation, "none");
});

test("VS-05 thoughtful pause: speech stopping does not generate; completion is automatic without a Finish Turn event", async (t) => {
  const h = await voiceHarness(t, { TRANSCRIPT_TIMEOUT_MS: "3000" });
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.speechStopped("item-1");
  await pause(300);
  assert.equal(h.provider.count("response.create"), 0, "a pause alone never generates");
  h.provider.transcript("item-1", "I paused, then finished my thought.");
  const reply = await c.next(isReplyFor("item-1"));
  assert.ok(reply, "reply arrives with no client turn-completion event");
  assert.equal(c.inbox.some((m) => m.type === "error"), false);
});

test("VS-06 session inactivity is separate from pauses: no speech for the limit ends the session", async (t) => {
  const h = await voiceHarness(t, { INACTIVITY_MS: "500" });
  const c = await h.open();
  const error = await c.next((m) => m.type === "error", 6000);
  assert.equal(error.code, "SESSION_EXPIRED");
  assert.equal(c.inbox.some(isOutcome), false);
});

test("VS-07 premature completion then resumed speech while the reply is pending: old output cancelled, new turn checked", async (t) => {
  const h = await voiceHarness(t, { TRANSCRIPT_TIMEOUT_MS: "3000" });
  h.provider.mode = "hold";
  const c = await h.open();
  const first = await c.startTurn("item-1");
  h.provider.transcript("item-1", "I think that's all");
  while (!h.provider.held.length) await pause(10);
  const second = await c.startTurn("item-2");
  assert.ok(second.generation > first.generation);
  h.provider.mode = "reply";
  h.provider.release();
  assert.equal(await c.silent(isReplyFor("item-1"), 250), true, "obsolete reply never delivered");
  h.provider.transcript("item-2", "Actually, one more thing.");
  const event = parseVoiceTurnSafetyEvent((await c.next(isReplyFor("item-2"))).event);
  assert.equal(event?.generation, second.generation);
  assert.equal(h.provider.count("response.create"), 2, "the new turn ran its own check and generation");
});

test("VS-08 speaking during playback on a healthy connection: interrupt cancels, no reconnect, no stale replay", async (t) => {
  const h = await voiceHarness(t, { TRANSCRIPT_TIMEOUT_MS: "3000" });
  const c = await h.open();
  const turn = await c.startTurn("item-1");
  h.provider.transcript("item-1", "Tell me something calming.");
  await c.next(isReplyFor("item-1"));
  c.send({ type: "interrupt", turnId: "item-1", generation: turn.generation });
  await c.startTurn("item-2");
  assert.equal(c.closed, false);
  assert.equal(c.inbox.some(isReplyFor("item-1")), false, "no second delivery of the interrupted reply");
  // An interrupted reply was not fully heard. A late ack (playback ended as new speech began) is ignored:
  // it neither adds the unheard reply to context nor ends the session.
  c.send({ type: "playback.completed", turnId: "item-1" });
  h.provider.transcript("item-2", "Something else.");
  await c.next(isReplyFor("item-2"));
  const second = h.provider.events.filter((e) => e.type === "response.create").at(-1);
  assert.equal(second.response.input.length, 1, "unheard reply is not in context");
});

test("VS-09 transport loss is a different path: the session closes and the old session cannot be reattached", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.peer.terminate();
  const outcome = parseVoiceTurnSafetyEvent((await c.outcome("item-1")).event);
  assert.equal(outcome?.outcome, "PROVIDER_UNAVAILABLE");
  assert.equal(await c.waitClosed(), true);
  // Recovery must start a fresh session: the old one is gone, so stale audio or transcripts cannot be reused.
  const reuse = await fetch(`${h.base}/sessions/${c.sessionId}/handoff`, { method: "POST", headers: h.headers });
  assert.equal((await reuse.json()).code, "SESSION_UNAVAILABLE");
  const fresh = await h.open();
  assert.notEqual(fresh.sessionId, c.sessionId);
});

test("VS-10 mute: cancels the pending turn, speech while muted is ignored, unmute returns to listening", async (t) => {
  const h = await voiceHarness(t, { TRANSCRIPT_TIMEOUT_MS: "3000" });
  h.provider.mode = "hold";
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcript("item-1", "Before mute");
  while (!h.provider.held.length) await pause(10);
  c.send({ type: "mute", muted: true });
  assert.equal((await c.next((m) => m.type === "state" && m.state === "muted")).state, "muted");
  assert.ok(h.provider.events.some((e) => e.type === "input_audio_buffer.clear"), "buffered input is cleared");
  h.provider.speechStarted("item-muted");
  h.provider.mode = "reply";
  h.provider.release();
  assert.equal(await c.silent((m) => m.type === "turn.started" || isOutcome(m), 250), true);
  c.send({ type: "mute", muted: false });
  await c.next((m) => m.type === "state" && m.state === "listening");
  await c.startTurn("item-2");
});

test("VS-11 consent withdrawn while muted: the session ends and unmute cannot resume capture", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  c.send({ type: "mute", muted: true });
  await c.next((m) => m.type === "state" && m.state === "muted");
  await fetch(h.base + "/consent", { method: "PUT", headers: h.headers, body: JSON.stringify({ allowed: false, disclosure: "voice-processing-v1" }) });
  assert.equal(await c.waitClosed(), true);
  assert.equal(c.inbox.some((m) => m.type === "state" && m.state === "listening"), false);
});

for (const [id, phase] of [["VS-12", "listening"], ["VS-13", "thinking"], ["VS-14", "speaking"], ["VS-15", "muted"]]) {
  test(`${id} switch to text while ${phase}: voice stops, late events are suppressed, only heard turns are kept`, async (t) => {
    const h = await voiceHarness(t, { TRANSCRIPT_TIMEOUT_MS: "3000" });
    const c = await h.open();
    // One fully heard turn becomes permitted context.
    const heard = await c.startTurn("item-1");
    h.provider.transcript("item-1", "First, heard turn");
    await c.next(isReplyFor("item-1"));
    c.send({ type: "playback.completed", turnId: "item-1" });
    await c.next((m) => m.type === "state" && m.state === "listening");
    assert.ok(heard.generation);
    if (phase === "listening") await c.startTurn("item-2");
    if (phase === "thinking") {
      h.provider.mode = "hold";
      await c.startTurn("item-2");
      h.provider.transcript("item-2", "Pending, unheard turn");
      while (!h.provider.held.length) await pause(10);
    }
    if (phase === "speaking") {
      await c.startTurn("item-2");
      h.provider.transcript("item-2", "Delivered but not finished playing");
      await c.next(isReplyFor("item-2"));
    }
    if (phase === "muted") {
      c.send({ type: "mute", muted: true });
      await c.next((m) => m.type === "state" && m.state === "muted");
    }
    const handoff = await fetch(`${h.base}/sessions/${c.sessionId}/handoff`, { method: "POST", headers: h.headers });
    assert.equal(handoff.status, 200);
    const body = await handoff.json();
    assert.deepEqual(body.messages.map((m) => m.content), ["First, heard turn", "A calm synthetic reply."]);
    assert.equal(await c.waitClosed(), true, "voice socket closed");
    h.provider.mode = "reply";
    h.provider.release();
    h.provider.transcript("item-2", "Late transcript after handoff");
    await pause(200);
    assert.equal(c.inbox.some(isOutcome), false, "no late voice output after the handoff");
  });
}

test("VS-16 end during pending output: late transcript and response events after end cause no restart or playback", async (t) => {
  const h = await voiceHarness(t, { TRANSCRIPT_TIMEOUT_MS: "3000" });
  h.provider.mode = "hold";
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcript("item-1", "About to end");
  while (!h.provider.held.length) await pause(10);
  c.send({ type: "stop" });
  assert.equal(await c.waitClosed(), true);
  h.provider.mode = "reply";
  h.provider.release();
  h.provider.speechStarted("item-2");
  h.provider.transcript("item-2", "After end");
  await pause(200);
  assert.equal(c.inbox.some((m) => isOutcome(m) || m.type === "turn.started" && m.turnId === "item-2"), false);
  const reuse = await fetch(`${h.base}/sessions/${c.sessionId}/handoff`, { method: "POST", headers: h.headers });
  assert.equal((await reuse.json()).code, "SESSION_UNAVAILABLE", "the ended session cannot restart");
});
