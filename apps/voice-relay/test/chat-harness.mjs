// Shared by the text-route tests: LocalDemo relay, signed-in demo account with text consent, and a
// loopback fake Realtime provider (OPENAI_REALTIME_URL is honoured only in local demo mode).
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { startRelay } from "./relay-harness.mjs";

/** Fake Realtime provider. `mode` picks how it answers the next response.create. */
async function fakeProvider(t) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const state = { mode: "reply", reply: "A calm, synthetic reply.", connections: 0, inputs: [] };
  server.on("connection", (socket) => {
    state.connections++;
    if (state.mode === "refuse-connection") return socket.close();
    socket.on("message", (raw) => {
      const e = JSON.parse(raw);
      if (e.type === "session.update") socket.send(JSON.stringify({ type: "session.updated" }));
      if (e.type !== "response.create") return;
      // What the relay sent as context for this reply, as plain role/text pairs.
      state.inputs.push((e.response.input ?? []).filter((m) => m.role !== "system").map((m) => ({ role: m.role, text: (m.content ?? []).map((c) => c.text).join("") })));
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

export async function chatHarness(t) {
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
    DAILY_SESSION_LIMIT: "100",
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
  const close = (sessionId) => fetch(`${base}/sessions/${sessionId}`, { method: "DELETE", headers });
  return { provider, open, send, close };
}

