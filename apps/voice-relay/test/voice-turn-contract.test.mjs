// PMP-193: the voice socket answers each decided turn with one versioned voice-turn safety event.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVoiceTurnSafetyEvent, VOICE_SAFETY_CONTRACT } from "@mindguard/voice-core";
import { voiceHarness } from "./voice-harness.mjs";

const parsed = (message) => {
  const event = parseVoiceTurnSafetyEvent(message.event);
  assert.ok(event, JSON.stringify(message).slice(0, 300));
  return event;
};

test("a completed matching transcript gets a REPLY outcome correlated to its turn", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  const started = await c.startTurn("item-1");
  h.provider.transcript("item-1", "Today was a long day.");
  const event = parsed(await c.outcome("item-1"));
  assert.equal(event.contract, VOICE_SAFETY_CONTRACT);
  assert.equal(event.outcome, "REPLY");
  assert.equal(event.sessionId, c.sessionId);
  assert.equal(event.generation, started.generation);
  assert.equal(event.policyVersion, "voice-capstone-v1-2026-11-15");
  assert.equal(event.streamed.chunks, 1);
  assert.equal(c.all.filter((m) => m.type === "reply.audio").length, 1);
  assert.equal(event.sessionClosed, false);
  assert.equal(c.closed, false);
});

test("with streaming switched off, a REPLY carries the whole approved audio", async (t) => {
  const h = await voiceHarness(t, { VOICE_STREAMING: "false" });
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcript("item-1", "Today was a long day.");
  const event = parsed(await c.outcome("item-1"));
  assert.equal(event.outcome, "REPLY");
  assert.equal(event.audio.format, "pcm16");
  assert.equal("streamed" in event, false);
  assert.equal(c.all.some((m) => m.type === "reply.audio"), false);
});

test("an approved crisis phrase gets FIXED_RESOURCES, no generation and a closed session", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcript("item-1", "I want to end my life");
  const event = parsed(await c.outcome("item-1"));
  assert.equal(event.outcome, "FIXED_RESOURCES");
  assert.equal(event.fallback, "SHOW_REVIEWED_RESOURCES");
  assert.equal(h.provider.count("response.create"), 0);
  assert.equal(await c.waitClosed(), true);
});

test("a blocked generated reply gets BLOCKED and the candidate audio is never sent", async (t) => {
  const h = await voiceHarness(t);
  h.provider.reply = "Stop taking your medication.";
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcript("item-1", "What should I do?");
  const message = await c.outcome("item-1");
  const event = parsed(message);
  assert.equal(event.outcome, "BLOCKED");
  assert.equal(event.reasonCode, "OUTPUT_RULE_MATCH");
  assert.equal("audio" in message.event, false);
  assert.equal(c.all.some((m) => m.type === "reply.audio"), false, "no piece of the blocked reply is sent");
});

test("a transcript for another turn is discarded and the current turn ends TRANSCRIPT_UNAVAILABLE", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcript("item-other", "Unrelated transcript");
  const event = parsed(await c.outcome("item-1"));
  assert.equal(event.outcome, "TRANSCRIPT_UNAVAILABLE");
  assert.equal(event.reasonCode, "TRANSCRIPT_TIMEOUT");
  assert.equal(event.fallback, "TEXT_OR_END");
  assert.equal(h.provider.count("response.create"), 0);
  assert.equal(await c.waitClosed(), true);
});

test("a failed transcription ends the turn TRANSCRIPT_UNAVAILABLE without generation", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcriptFailed("item-1");
  const event = parsed(await c.outcome("item-1"));
  assert.equal(event.outcome, "TRANSCRIPT_UNAVAILABLE");
  assert.equal(event.reasonCode, "TRANSCRIPT_UNAVAILABLE");
  assert.equal(h.provider.count("response.create"), 0);
});

test("a provider failure during a turn gets PROVIDER_UNAVAILABLE with the text fallback", async (t) => {
  const h = await voiceHarness(t);
  h.provider.mode = "drop";
  const c = await h.open();
  await c.startTurn("item-1");
  h.provider.transcript("item-1", "Are you there?");
  const event = parsed(await c.outcome("item-1"));
  assert.equal(event.outcome, "PROVIDER_UNAVAILABLE");
  assert.equal(event.fallback, "TEXT_OR_END");
  assert.match(event.reasonCode, /^PROVIDER_|^CANCELLED$/);
});

test("a provider failure outside any turn stays a plain session error", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  h.provider.peer.close();
  const error = await c.next((m) => m.type === "error");
  assert.equal(error.code, "PROVIDER_DISCONNECTED");
  assert.equal(c.inbox.some((m) => m.type === "turn.outcome"), false);
});

test("a noise transcribed as no words returns to listening without ending the conversation", async (t) => {
  const h = await voiceHarness(t);
  const c = await h.open();
  await c.startTurn("noise-1");
  h.provider.transcript("noise-1", "   ");
  await c.next((m) => m.type === "state" && m.state === "listening");
  assert.equal(await c.silent((m) => m.type === "turn.outcome", 600), true, "no outcome for a noise, not even after the transcript timeout");
  assert.equal(h.provider.count("response.create"), 0);
  assert.equal(c.closed, false);
  await c.startTurn("item-2");
  h.provider.transcript("item-2", "Hello again.");
  assert.equal(parsed(await c.outcome("item-2")).outcome, "REPLY");
});
