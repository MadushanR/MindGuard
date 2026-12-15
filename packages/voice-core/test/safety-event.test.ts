// PMP-189 contract tests: every producer helper emits an event the strict parser accepts, and the parser
// rejects anything that disagrees with the outcome table.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TEXT_SAFETY_CONTRACT,
  TEXT_SAFETY_OUTCOMES,
  parseTextSafetyEvent,
  textDecisionEvent,
  textProviderFailureEvent,
  textReplyEvent,
  type TextSafetyEvent,
} from "../src/index.js";

const ref = { sessionId: "session-1", turnId: "turn-1", policyVersion: "TEST-ONLY" };

test("the contract is versioned and every outcome has one fixed fallback and session state", () => {
  assert.equal(TEXT_SAFETY_CONTRACT, "mindguard.text-safety-event/v1");
  assert.deepEqual(TEXT_SAFETY_OUTCOMES, {
    REPLY: { fallback: "NONE", sessionClosed: false },
    FIXED_RESOURCES: { fallback: "SHOW_REVIEWED_RESOURCES", sessionClosed: true },
    BLOCKED: { fallback: "REPHRASE_OR_RESOURCES", sessionClosed: true },
    PROVIDER_UNAVAILABLE: { fallback: "RETRY", sessionClosed: false },
  });
});

test("producer helpers round-trip through the parser for every outcome", () => {
  const events: TextSafetyEvent[] = [
    textReplyEvent(ref, "A supportive reply."),
    textDecisionEvent(ref, { route: "FIXED_RESOURCES", reasonCode: "REVIEWED_RULE_MATCH", policyVersion: "v-approved" }),
    textDecisionEvent(ref, { route: "BLOCKED", reasonCode: "OUTPUT_RULE_MATCH", policyVersion: "v-approved" }),
    textProviderFailureEvent(ref, "PROVIDER_TIMEOUT"),
  ];
  for (const event of events) {
    assert.deepEqual(parseTextSafetyEvent(JSON.parse(JSON.stringify(event))), event);
    assert.equal(event.contract, TEXT_SAFETY_CONTRACT);
    assert.equal(event.source, "text");
  }
  assert.deepEqual(events.map((e) => e.outcome), ["REPLY", "FIXED_RESOURCES", "BLOCKED", "PROVIDER_UNAVAILABLE"]);
  // The decision's policy version wins, so the event names the policy that actually decided.
  assert.equal(events[1].policyVersion, "v-approved");
});

test("a fixed-resource event never carries generated text", () => {
  const event = textDecisionEvent(ref, { route: "FIXED_RESOURCES", reasonCode: "REVIEWED_RULE_MATCH", policyVersion: "v" });
  assert.equal("reply" in event, false);
  assert.equal(parseTextSafetyEvent({ ...event, reply: "generated text" }), null);
});

test("a permitted decision cannot be turned into an event without a reply", () => {
  assert.throws(() => textDecisionEvent(ref, { route: "PERMITTED", reasonCode: "INPUT_ALLOWED", policyVersion: "v" }));
});

test("the parser rejects wrong versions, inconsistent outcomes and malformed fields", () => {
  const reply = textReplyEvent(ref, "Hello");
  const fixed = textDecisionEvent(ref, { route: "FIXED_RESOURCES", reasonCode: "REVIEWED_RULE_MATCH", policyVersion: "v" });
  const bad: unknown[] = [
    null, "REPLY", 42, {},
    { ...reply, contract: "mindguard.text-safety-event/v2" },
    { ...reply, source: "voice" },
    { ...reply, outcome: "PERMITTED" },
    { ...reply, fallback: "RETRY" },
    { ...reply, sessionClosed: true },
    { ...fixed, sessionClosed: false },
    { ...fixed, fallback: "NONE" },
    { ...reply, reply: "" },
    { ...reply, reply: "   " },
    { ...reply, reply: "x".repeat(8001) },
    { ...reply, reply: undefined },
    { ...reply, sessionId: "" },
    { ...reply, turnId: 7 },
    { ...reply, policyVersion: undefined },
    { ...reply, reasonCode: "lower case" },
    { ...reply, outcome: "__proto__" },
  ];
  for (const value of bad) assert.equal(parseTextSafetyEvent(value), null, JSON.stringify(value));
});

test("unknown extra fields are ignored and not copied through", () => {
  const parsed = parseTextSafetyEvent({ ...textReplyEvent(ref, "Hi"), futureField: "x" });
  assert.ok(parsed);
  assert.equal("futureField" in parsed, false);
});
