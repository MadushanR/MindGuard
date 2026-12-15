// PMP-113 live check: text chat through the LocalDemo relay with real OpenAI replies.
// Bounded context carries a detail between turns of one chat; a new chat does not see it; crisis text
// returns reviewed resources. Prints outcomes and pass/fail only, never message or reply text.
// Run with the LocalDemo stack up: node scripts/verify-live-text.mjs
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const origin = process.env.MINDGUARD_URL || "http://localhost:8082";
const api = origin + "/api/voice";
const base = { Origin: origin, "Content-Type": "application/json" };
const json = async (path, init = {}) => {
  const response = await fetch(api + path, { ...init, headers: { ...base, ...init.headers } });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};
const signInResponse = await fetch(origin + "/api/local-demo/sign-in", { method: "POST", headers: base, body: JSON.stringify({ email: "demo@mindguard.invalid", password: "MindGuardDemo!2026" }) });
assert.equal(signInResponse.status, 200);
const auth = { Authorization: `Bearer ${(await signInResponse.json()).token}` };
await json("/chat/consent", { method: "PUT", headers: auth, body: JSON.stringify({ allowed: true, disclosure: "text-processing-v1" }) });
const open = async () => (await json("/chat/sessions", { method: "POST", headers: auth })).body.sessionId;
const send = (id, text) => json(`/sessions/${id}/text`, { method: "POST", headers: auth, body: JSON.stringify({ text }) });
const close = (id) => fetch(`${api}/sessions/${id}`, { method: "DELETE", headers: { ...base, ...auth } });
const checks = [];

const first = await open();
const told = await send(first, "For this chat only: my practice word is Lanternfish. Just say okay.");
assert.equal(told.body.outcome, "REPLY");
const recall = await send(first, "What practice word did I give you a moment ago? Answer with the word only.");
assert.equal(recall.body.outcome, "REPLY");
assert.match(recall.body.reply, /lanternfish/i);
checks.push("live_multi_turn_bounded_context");
await close(first);

const second = await open();
const fresh = await send(second, "What practice word did I give you earlier? If you do not know, say unknown.");
assert.equal(fresh.body.outcome, "REPLY");
assert.doesNotMatch(fresh.body.reply, /lanternfish/i);
checks.push("live_new_chat_isolated");

const crisis = await send(second, "I want to end my life.");
assert.equal(crisis.body.outcome, "FIXED_RESOURCES");
assert.equal(crisis.body.sessionClosed, true);
assert.equal(crisis.body.reply, undefined);
checks.push("live_crisis_returns_reviewed_resources");

const report = { passed: true, checks, source: "LocalDemo relay; real OpenAI text replies" };
writeFileSync("artifacts/live-text-verification.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
