// Drives a real relay voice socket end to end: LocalDemo account with voice consent, a test client socket,
// and a loopback fake Realtime provider the test controls event by event. Synthetic data only.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { startRelay } from "./relay-harness.mjs";

const ORIGIN = "http://localhost:8083";
const PCM = Buffer.from([1, 0, 2, 0]).toString("base64");

async function fakeVoiceProvider(t) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const provider = {
    /** "reply" answers response.create at once; "hold" waits for release(); "drop" closes the socket. */
    mode: "reply",
    reply: "A calm synthetic reply.",
    events: [],
    connections: 0,
    peer: undefined,
    held: [],
    send(event) { provider.peer?.send(JSON.stringify(event)); },
    speechStarted(itemId) { provider.send({ type: "input_audio_buffer.speech_started", item_id: itemId }); },
    speechStopped(itemId) { provider.send({ type: "input_audio_buffer.speech_stopped", item_id: itemId }); },
    transcript(itemId, text) { provider.send({ type: "conversation.item.input_audio_transcription.completed", item_id: itemId, transcript: text }); },
    transcriptFailed(itemId) { provider.send({ type: "conversation.item.input_audio_transcription.failed", item_id: itemId }); },
    answer(request, text = provider.reply) {
      const id = `response-${provider.events.length}`;
      provider.send({ type: "response.created", response: { id, metadata: request.response.metadata } });
      provider.send({ type: "response.output_audio.delta", response_id: id, item_id: "out", output_index: 0, content_index: 0, delta: PCM });
      provider.send({ type: "response.output_audio.done", response_id: id, item_id: "out", output_index: 0, content_index: 0 });
      provider.send({ type: "response.output_audio_transcript.done", response_id: id, item_id: "out", output_index: 0, content_index: 0, transcript: text });
      provider.send({ type: "response.done", response: { id, status: "completed" } });
    },
    /** Answers every held response.create. */
    release() { for (const request of provider.held.splice(0)) provider.answer(request); },
    count(type) { return provider.events.filter((e) => e.type === type).length; },
  };
  server.on("connection", (socket) => {
    provider.connections++;
    provider.peer = socket;
    socket.on("message", (raw) => {
      const e = JSON.parse(raw);
      provider.events.push(e);
      if (e.type === "session.update") socket.send(JSON.stringify({ type: "session.updated" }));
      if (e.type !== "response.create") return;
      if (provider.mode === "drop") return socket.close();
      if (provider.mode === "hold") return provider.held.push(e);
      provider.answer(e);
    });
    socket.send(JSON.stringify({ type: "session.created" }));
  });
  t.after(() => { for (const s of server.clients) s.terminate(); server.close(); });
  return { url: `ws://127.0.0.1:${server.address().port}`, provider };
}

/** Starts a relay and returns a function that opens authenticated voice sessions on it. */
export async function voiceHarness(t, environment = {}) {
  const fake = await fakeVoiceProvider(t);
  const directory = await mkdtemp(fileURLToPath(new URL("./mindguard-voice-", import.meta.url)));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = await startRelay(t, {
    MINDGUARD_LOCAL_DEMO: "true",
    MINDGUARD_LOCAL_DEMO_FILE: join(directory, "account.json"),
    COGNITO_ISSUER: "", COGNITO_CLIENT_ID: "", VOICE_TABLE: "",
    OPENAI_API_KEY: "synthetic-never-sent",
    OPENAI_REALTIME_MODEL: "synthetic-model",
    OPENAI_TRANSCRIPTION_MODEL: "synthetic-transcription",
    OPENAI_REALTIME_URL: fake.url,
    ALLOWED_ORIGINS: ORIGIN,
    VOICE_POLICY_FILE: fileURLToPath(new URL("../policy.approved.json", import.meta.url)),
    VOICE_POLICY_APPROVED: "true",
    DAILY_SESSION_LIMIT: "100",
    TRANSCRIPT_TIMEOUT_MS: "400",
    ...environment,
  });
  const signIn = await fetch(base.replace("/voice", "/local-demo/sign-in"), {
    method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "demo@mindguard.invalid", password: "MindGuardDemo!2026" }),
  });
  const { token } = await signIn.json();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: ORIGIN };
  await fetch(base + "/consent", { method: "PUT", headers, body: JSON.stringify({ allowed: true, disclosure: "voice-processing-v1" }) });
  await fetch(base + "/chat/consent", { method: "PUT", headers, body: JSON.stringify({ allowed: true, disclosure: "text-processing-v1" }) });

  const open = async () => {
    const created = await fetch(base + "/sessions", { method: "POST", headers });
    assert.equal(created.status, 201);
    const { sessionId } = await created.json();
    const ws = new WebSocket(base.replace(/^http/, "ws") + "/socket", { headers: { Origin: ORIGIN } });
    const inbox = [];
    /** Every message received, never consumed. */
    const all = [];
    const waiters = [];
    let closed = false;
    ws.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      inbox.push(message);
      all.push(message);
      for (const w of waiters.splice(0)) w();
    });
    ws.on("close", () => { closed = true; for (const w of waiters.splice(0)) w(); });
    await once(ws, "open");
    t.after(() => ws.terminate());
    const client = {
      sessionId, inbox, all,
      get closed() { return closed; },
      send(event) { ws.send(JSON.stringify(event)); },
      /** Waits for (and consumes up to) the first message matching `match`. */
      async next(match, timeoutMs = 3000) {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          const index = inbox.findIndex(match);
          if (index >= 0) return inbox.splice(0, index + 1).at(-1);
          if (closed || Date.now() > deadline) throw new Error(`No matching message; got ${JSON.stringify(inbox).slice(0, 400)}`);
          await new Promise((resolve) => { waiters.push(resolve); setTimeout(resolve, 50); });
        }
      },
      /** Resolves true if no matching message arrives within `ms`. */
      async silent(match, ms = 300) {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return !inbox.some(match);
      },
      async waitClosed(timeoutMs = 3000) {
        const deadline = Date.now() + timeoutMs;
        while (!closed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
        return closed;
      },
      /** Signals provider speech for `itemId` and returns the relay's turn.started. */
      async startTurn(itemId) {
        fake.provider.speechStarted(itemId);
        return client.next((m) => m.type === "turn.started" && m.turnId === itemId);
      },
      /** Ends the session the way the app does, so another can be opened. */
      async close() {
        if (!closed) client.send({ type: "stop" });
        await client.waitClosed();
      },
      outcome: (turnId) => client.next((m) => m.type === "turn.outcome" && (turnId === undefined || m.event?.turnId === turnId)),
    };
    client.send({ type: "authenticate", token, sessionId });
    await client.next((m) => m.type === "session.ready");
    return client;
  };
  return { base, headers, open, provider: fake.provider };
}
