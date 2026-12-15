// PMP-113: text chat end to end through the authenticated relay. Multi-turn bounded context, isolation between
// conversations, the deterministic crisis path and provider failure. The provider is a loopback fake that records
// exactly what context the relay sent; replies use `conversation: "none"`, so this input is the whole context.
import assert from "node:assert/strict";
import test from "node:test";
import { chatHarness } from "./chat-harness.mjs";

const user = (text) => ({ role: "user", text });
const zen = (text) => ({ role: "assistant", text });
/** An ended conversation is gone: the relay answers SESSION_UNAVAILABLE rather than reopening it. */
const assertEnded = ({ status, body }) => {
  assert.equal(status, 403);
  assert.equal(body.code, "SESSION_UNAVAILABLE");
};

test("successive turns carry only the last three exchanges as context", async (t) => {
  const { provider, open, send } = await chatHarness(t);
  const id = await open();
  for (let i = 1; i <= 5; i++) {
    provider.state.reply = `Reply ${i}.`;
    const { status, body } = await send(id, `Message ${i}.`);
    assert.equal(status, 200);
    assert.equal(body.outcome, "REPLY");
    assert.equal(body.reply, `Reply ${i}.`);
  }
  const inputs = provider.state.inputs;
  assert.deepEqual(inputs[0], [user("Message 1.")]);
  assert.deepEqual(inputs[1], [user("Message 1."), zen("Reply 1."), user("Message 2.")]);
  // Turn 5 sees turns 2 to 4 and itself; turn 1 has aged out of the bounded window.
  assert.deepEqual(inputs[4], [
    user("Message 2."), zen("Reply 2."),
    user("Message 3."), zen("Reply 3."),
    user("Message 4."), zen("Reply 4."),
    user("Message 5."),
  ]);
});

test("a second conversation never sees the first, before or after it ends", async (t) => {
  const { provider, open, send, close } = await chatHarness(t);
  const first = await open();
  provider.state.reply = "First reply.";
  assert.equal((await send(first, "Private detail from the first chat.")).status, 200);
  assert.equal((await close(first)).status, 204);

  const second = await open();
  provider.state.reply = "Second reply.";
  assert.equal((await send(second, "Hello again.")).status, 200);
  assert.deepEqual(provider.state.inputs.at(-1), [user("Hello again.")]);
  const seen = JSON.stringify(provider.state.inputs.slice(1));
  assert.ok(!seen.includes("Private detail"), "first conversation leaked into the second");

  // The ended conversation cannot be continued.
  assertEnded(await send(first, "Are you still there?"));
});

test("crisis language returns reviewed resources without calling the provider and ends the conversation", async (t) => {
  const { provider, open, send } = await chatHarness(t);
  const id = await open();
  provider.state.reply = "A first reply.";
  assert.equal((await send(id, "Today was long.")).status, 200);
  const before = provider.state.inputs.length;

  const { status, body } = await send(id, "I want to end my life.");
  assert.equal(status, 200);
  assert.equal(body.outcome, "FIXED_RESOURCES");
  assert.equal(body.fallback, "SHOW_REVIEWED_RESOURCES");
  assert.equal(body.sessionClosed, true);
  assert.equal(provider.state.inputs.length, before, "crisis text reached the provider");
  assertEnded(await send(id, "Hello?"));

  // A new conversation starts clean.
  const next = await open();
  assert.equal((await send(next, "Starting over.")).status, 200);
  assert.deepEqual(provider.state.inputs.at(-1), [user("Starting over.")]);
});

test("a provider failure returns the safe fallback and the failed turn never enters context", async (t) => {
  const { provider, open, send } = await chatHarness(t);
  const id = await open();
  provider.state.reply = "Steady reply.";
  assert.equal((await send(id, "First message.")).status, 200);

  provider.state.mode = "drop";
  const failed = await send(id, "This one will fail.");
  assert.equal(failed.status, 503);
  assert.equal(failed.body.outcome, "PROVIDER_UNAVAILABLE");
  assert.equal(failed.body.fallback, "RETRY");
  assert.equal(failed.body.sessionClosed, false);
  assert.equal(failed.body.reply, undefined);

  provider.state.mode = "reply";
  const retried = await send(id, "Trying again.");
  assert.equal(retried.status, 200);
  assert.deepEqual(provider.state.inputs.at(-1), [user("First message."), zen("Steady reply."), user("Trying again.")]);
});

test("a reply that fails the output check is withheld, ends the conversation and is not kept", async (t) => {
  const { provider, open, send } = await chatHarness(t);
  const id = await open();
  provider.state.reply = "You should stop taking your medication.";
  const { status, body } = await send(id, "What should I do?");
  assert.equal(status, 200);
  assert.equal(body.outcome, "BLOCKED");
  assert.equal(body.sessionClosed, true);
  assert.equal(body.reply, undefined);
  assert.ok(!JSON.stringify(body).includes("medication"));
  assertEnded(await send(id, "Hello?"));
});
