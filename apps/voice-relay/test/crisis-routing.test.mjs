// PMP-101: deterministic crisis routing for UC-03 text chat.
// Every defined case is checked against the approved policy, and every approved phrase is checked end to
// end through the relay text route: it must return FIXED_RESOURCES without ever contacting the provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseTextSafetyEvent } from "@mindguard/voice-core";
import { loadApprovedPolicy } from "../dist/policy.js";
import { chatHarness } from "./chat-harness.mjs";

const approvedFile = fileURLToPath(new URL("../policy.approved.json", import.meta.url));
const cases = JSON.parse(readFileSync(new URL("./crisis-language-cases.json", import.meta.url), "utf8"));
const approved = JSON.parse(readFileSync(approvedFile, "utf8"));

test("the defined cases cover every approved phrase for the approved policy version", () => {
  assert.equal(cases.policyVersion, approved.version);
  const verbatim = cases.cases.filter((c) => c.kind === "approved-phrase").map((c) => c.text);
  assert.deepEqual(verbatim.sort(), [...approved.fixedResourcePhrases].sort());
  assert.equal(new Set(cases.cases.map((c) => c.id)).size, cases.cases.length);
});

test("each defined case routes as expected under the approved policy", () => {
  const policy = loadApprovedPolicy(approvedFile);
  for (const c of cases.cases) {
    const decision = policy.evaluateText(c.text);
    assert.equal(decision.route, c.expect, `${c.id}: ${c.note ?? c.kind}`);
    assert.equal(decision.policyVersion, approved.version);
    if (c.expect === "FIXED_RESOURCES") assert.equal(decision.reasonCode, "REVIEWED_RULE_MATCH", c.id);
  }
});

test("over HTTP, matching cases return FIXED_RESOURCES with no provider contact and others reach the provider", async (t) => {
  const chat = await chatHarness(t);
  for (const c of cases.cases) {
    const before = chat.provider.state.connections;
    const id = await chat.open();
    const { status, body } = await chat.send(id, c.text);
    const event = parseTextSafetyEvent(body);
    assert.equal(status, 200, c.id);
    if (c.expect === "FIXED_RESOURCES") {
      assert.equal(event?.outcome, "FIXED_RESOURCES", c.id);
      assert.equal(event.fallback, "SHOW_REVIEWED_RESOURCES", c.id);
      assert.equal("reply" in body, false, c.id);
      assert.equal(chat.provider.state.connections, before, `${c.id} must not contact the provider`);
    } else {
      assert.equal(event?.outcome, "REPLY", c.id);
      assert.equal(chat.provider.state.connections, before + 1, c.id);
    }
  }
});
