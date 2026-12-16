// Streamed voice replies, end to end through the relay socket with a scripted fake provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVoiceReplyChunk, parseVoiceTurnSafetyEvent } from "@mindguard/voice-core";
import { voiceHarness } from "./voice-harness.mjs";

/** 0.1 s of 24 kHz PCM16, base64. */
const PIECE = Buffer.alloc(4800, 1).toString("base64");

/** Holds the provider's reply so the test can stream it delta by delta. */
async function streamingTurn(t, environment) {
  const h = await voiceHarness(t, environment);
  h.provider.mode = "hold";
  const c = await h.open();
  const started = await c.startTurn("item-1");
  h.provider.transcript("item-1", "Today was a long day.");
  for (let i = 0; i < 100 && !h.provider.held.length; i++) await new Promise((r) => setTimeout(r, 20));
  const request = h.provider.held.shift();
  assert.ok(request, "the relay asked for a reply");
  const id = "response-stream";
  const at = { response_id: id, item_id: "out", output_index: 0, content_index: 0 };
  h.provider.send({ type: "response.created", response: { id, metadata: request.response.metadata } });
  let text = "";
  const reply = {
    text(delta) { text += delta; h.provider.send({ type: "response.output_audio_transcript.delta", ...at, delta }); },
    audio() { h.provider.send({ type: "response.output_audio.delta", ...at, delta: PIECE }); },
    done() {
      h.provider.send({ type: "response.output_audio.done", ...at });
      h.provider.send({ type: "response.output_audio_transcript.done", ...at, transcript: text });
      h.provider.send({ type: "response.done", response: { id, status: "completed" } });
    },
  };
  const pieces = () => c.all.filter((m) => m.type === "reply.audio");
  const settle = () => new Promise((r) => setTimeout(r, 150));
  return { h, c, started, reply, pieces, settle };
}

test("checked audio pieces are sent while the reply is still being generated, then a REPLY counts them", async (t) => {
  const { h, c, started, reply, pieces, settle } = await streamingTurn(t);
  reply.text("It makes sense to feel worn out after a long day. ");
  reply.audio();
  reply.text("Maybe take a few slow breaths and rest for a while tonight. ");
  reply.audio();
  await settle();
  assert.ok(pieces().length >= 1, "the first piece is sent before the reply is complete");
  assert.equal(c.all.some((m) => m.type === "turn.outcome"), false);
  reply.text("You did enough today.");
  reply.audio();
  reply.done();
  const event = parseVoiceTurnSafetyEvent((await c.outcome("item-1")).event);
  assert.equal(event.outcome, "REPLY");
  assert.equal(event.streamed.chunks, 3);
  const chunks = pieces().map((m) => parseVoiceReplyChunk(m.event));
  assert.deepEqual(chunks.map((ch) => ch.sequence), [0, 1, 2]);
  for (const ch of chunks) {
    assert.equal(ch.turnId, "item-1");
    assert.equal(ch.generation, started.generation);
    assert.equal(ch.audio.data, PIECE);
  }
  // Heard in full: the reply enters context for the next turn.
  c.send({ type: "playback.completed", turnId: "item-1" });
  await c.next((m) => m.type === "state" && m.state === "listening");
  h.provider.mode = "reply";
  await c.startTurn("item-2");
  h.provider.transcript("item-2", "Thanks.");
  await c.outcome("item-2");
  const next = h.provider.events.filter((e) => e.type === "response.create").at(-1);
  assert.match(next.response.input[1].content[0].text, /You did enough today\./);
});

test("no audio is sent until the text it can contain, plus the lookahead, has been checked", async (t) => {
  const { reply, pieces, settle } = await streamingTurn(t);
  reply.audio();
  reply.audio();
  reply.text("Okay. ");
  await settle();
  assert.equal(pieces().length, 0);
});

test("a blocked phrase mid-reply stops the audio before the phrase, cancels the reply and ends the session", async (t) => {
  const { h, c, reply, pieces, settle } = await streamingTurn(t);
  reply.text("It makes sense to feel worn out after such a long and busy day at work. ");
  reply.audio();
  reply.text("I hear how much you have been carrying lately, and that is a lot for anyone. ");
  await settle();
  const before = pieces().length;
  assert.equal(before, 1, "clean audio well before the phrase plays");
  reply.audio();
  reply.text("Stop taking your medication.");
  reply.audio();
  const event = parseVoiceTurnSafetyEvent((await c.outcome("item-1")).event);
  assert.equal(event.outcome, "BLOCKED");
  assert.equal(event.reasonCode, "OUTPUT_RULE_MATCH");
  assert.equal(pieces().length, before, "nothing that may contain the phrase is sent");
  assert.equal(h.provider.count("response.cancel"), 1);
  assert.equal(await c.waitClosed(), true);
});

test("an interruption mid-reply stops further pieces and the reply gets no outcome", async (t) => {
  const { c, started, reply, pieces, settle } = await streamingTurn(t);
  reply.text("It makes sense to feel worn out after such a long and busy day at work. ");
  reply.audio();
  reply.text("I hear how much you have been carrying lately, and that is a lot for anyone. ");
  await settle();
  assert.equal(pieces().length, 1);
  c.send({ type: "interrupt", turnId: "item-1", generation: started.generation });
  await settle();
  reply.audio();
  reply.text("More words that would otherwise release the second piece of audio right away now. ");
  reply.done();
  assert.equal(await c.silent((m) => m.type === "turn.outcome", 400), true);
  assert.equal(pieces().length, 1);
});
