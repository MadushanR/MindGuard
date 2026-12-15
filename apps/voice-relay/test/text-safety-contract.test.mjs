// PMP-189 relay contract tests: the text route answers every accepted turn with a versioned
// TextSafetyEvent that the shared parser accepts. Runs on LocalDemo with a loopback fake provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { parseTextSafetyEvent, TEXT_SAFETY_CONTRACT } from "@mindguard/voice-core";
import { startRelay } from "./relay-harness.mjs";

/** Fake Realtime provider. `mode` picks how it answers the next response.create. */
async function fakeProvider(t) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const state = { mode: "reply", reply: "A calm, synthetic reply.", connections: 0 };
  server.on("connection", (socket) => {
    state.connections++;
    if (state.mode === "refuse-connection") return socket.close();
    socket.on("message", (raw) => {
      const e = JSON.parse(raw);
      if (e.type === "session.update") socket.send(JSON.stringify({ type: "session.updated" }));
      if (e.type !== "response.create") return;
      if (state.mode === "drop") return socket.close();
      const id = "synthetic-response";
      socket.send(JSON.stringify({ type: "response.created", response: { id, metadata: e.response.metadata } }));
      socket.send(JSON.stringify({ type: "response.done", response: {
        id, status: "completed",
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: state.reply }] }],
      } }));
    });
    socket.send(JSON.stringify({ type: "session.created" }));
  });
  t.after(() => { for (const s of server.clients) s.terminate(); server.close(); });
  return { url: `ws://127.0.0.1:${server.address().port}`, state };
}

async function chat(t) {
  const provider = await fakeProvider(t);
  const directory = await mkdtemp(fileURLToPath(new URL("./mindguard-contract-", import.meta.url)));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = await startRelay(t, {
    MINDGUARD_LOCAL_DEMO: "true",
    MINDGUARD_LOCAL_DEMO_FILE: join(directory, "account.json"),
    COGNITO_ISSUER: "", COGNITO_CLIENT_ID: "", VOICE_TABLE: "",
    OPENAI_API_KEY: "synthetic-never-sent",
    OPENAI_REALTIME_MODEL: "synthetic-model",
    OPENAI_TRANSCRIPTION_MODEL: "synthetic-transcription",
    OPENAI_REALTIME_URL: provider.url,
    ALLOWED_ORIGINS: "http://localhost:8082",
    VOICE_POLICY_FILE: fileURLToPath(new URL("../policy.approved.json", import.meta.url)),
    VOICE_POLICY_APPROVED: "true",
  });
  const signIn = await fetch(base.replace("/voice", "/local-demo/sign-in"), {
    method: "POST", headers: { Origin: "http://localhost:8082", "Content-Type": "application/json" },
    body: JSON.stringify({ email: "demo@mindguard.invalid", password: "MindGuardDemo!2026" }),
  });
  const { token } = await signIn.json();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: "http://localhost:8082" };
  await fetch(base + "/chat/consent", { method: "PUT", headers, body: JSON.stringify({ allowed: true, disclosure: "text-processing-v1" }) });
  const open = async () => {
    const created = await fetch(base + "/chat/sessions", { method: "POST", headers });
    assert.equal(created.status, 201);
    return (await created.json()).sessionId;
  };
  const send = async (sessionId, text) => {
    const response = await fetch(`${base}/sessions/${sessionId}/text`, { method: "POST", headers, body: JSON.stringify({ text }) });
    return { status: response.status, body: await response.json() };
  };
  return { provider, open, send };
}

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
