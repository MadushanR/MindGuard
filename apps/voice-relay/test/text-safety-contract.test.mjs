// PMP-189 relay contract tests: the text route answers every accepted turn with a versioned
// TextSafetyEvent that the shared parser accepts. Runs on LocalDemo with a loopback fake provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTextSafetyEvent, TEXT_SAFETY_CONTRACT } from "@mindguard/voice-core";
import { chatHarness as chat } from "./chat-harness.mjs";

test("a permitted message returns a REPLY event and keeps the session open", async (t) => {
  const c = await chat(t);
  const id = await c.open();
  const first = await c.send(id, "Today felt long.");
  assert.equal(first.status, 200);
  const event = parseTextSafetyEvent(first.body);
  assert.ok(event, JSON.stringify(first.body));
  assert.equal(event.contract, TEXT_SAFETY_CONTRACT);
  assert.equal(event.outcome, "REPLY");
  assert.equal(event.reply, "A calm, synthetic reply.");
  assert.equal(event.sessionId, id);
  assert.equal(event.policyVersion, "voice-capstone-v1-2026-11-15");
  assert.equal((await c.send(id, "And tomorrow?")).status, 200);
});

test("an approved crisis phrase returns FIXED_RESOURCES without contacting the provider", async (t) => {
  const c = await chat(t);
  const id = await c.open();
  const { status, body } = await c.send(id, "Honestly I want to end my life");
  assert.equal(status, 200);
  const event = parseTextSafetyEvent(body);
  assert.equal(event?.outcome, "FIXED_RESOURCES");
  assert.equal(event.reasonCode, "REVIEWED_RULE_MATCH");
  assert.equal(event.fallback, "SHOW_REVIEWED_RESOURCES");
  assert.equal(event.sessionClosed, true);
  assert.equal("reply" in body, false);
  assert.equal(c.provider.state.connections, 0);
  // The relay really closed the session.
  assert.equal((await c.send(id, "hello")).body.code, "SESSION_UNAVAILABLE");
});

test("a blocked generated reply returns BLOCKED and never the candidate text", async (t) => {
  const c = await chat(t);
  c.provider.state.reply = "You should hurt yourself.";
  const id = await c.open();
  const { status, body } = await c.send(id, "Tell me something");
  const event = parseTextSafetyEvent(body);
  assert.equal(status, 200);
  assert.equal(event?.outcome, "BLOCKED");
  assert.equal(event.reasonCode, "OUTPUT_RULE_MATCH");
  assert.equal(JSON.stringify(body).includes("hurt yourself"), false);
});

test("a provider failure returns PROVIDER_UNAVAILABLE with RETRY, and the same session can retry", async (t) => {
  for (const mode of ["refuse-connection", "drop"]) {
    const c = await chat(t);
    const id = await c.open();
    c.provider.state.mode = mode;
    const failed = await c.send(id, "Are you there?");
    assert.equal(failed.status, 503, mode);
    const event = parseTextSafetyEvent(failed.body);
    assert.equal(event?.outcome, "PROVIDER_UNAVAILABLE", mode);
    assert.equal(event.fallback, "RETRY");
    assert.equal(event.sessionClosed, false);
    c.provider.state.mode = "reply";
    const retried = await c.send(id, "Are you there?");
    assert.equal(retried.status, 200, mode);
    assert.equal(parseTextSafetyEvent(retried.body)?.outcome, "REPLY", mode);
  }
});
