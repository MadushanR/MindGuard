// PMP-258: an account chooses Zen's speaking voice; new voice sessions use it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ZEN_VOICES } from "@mindguard/voice-core";
import { voiceHarness } from "./voice-harness.mjs";

const providerVoice = (h) =>
  h.provider.events.filter((e) => e.type === "session.update").at(-1)?.session?.audio?.output?.voice;

test("voices are listed, the default applies until a choice, and two distinct choices reach the provider", async (t) => {
  const h = await voiceHarness(t);
  const preferences = (body) => fetch(h.base + "/preferences", body ? { method: "PUT", headers: h.headers, body: JSON.stringify(body) } : { headers: h.headers });

  const initial = await (await preferences()).json();
  assert.equal(initial.voice, null);
  assert.equal(initial.defaultVoice, "marin");
  assert.deepEqual(initial.voices, ZEN_VOICES.map((v) => v.id));

  // Skipping selection uses the existing default.
  await (await h.open()).close();
  assert.equal(providerVoice(h), "marin");

  for (const voice of ["cedar", "sage"]) {
    const saved = await preferences({ voice });
    assert.equal(saved.status, 200);
    assert.equal((await (await preferences()).json()).voice, voice);
    const session = await (await fetch(h.base + "/sessions", { method: "POST", headers: h.headers })).json();
    assert.equal(session.voice, voice);
    await fetch(`${h.base}/sessions/${session.sessionId}`, { method: "DELETE", headers: h.headers });
    await (await h.open()).close();
    assert.equal(providerVoice(h), voice, `session uses ${voice}`);
  }

  // Clearing the choice returns to the default.
  assert.equal((await preferences({ voice: null })).status, 200);
  await h.open();
  assert.equal(providerVoice(h), "marin");
});

test("unsupported voices are rejected and preferences require sign-in", async (t) => {
  const h = await voiceHarness(t);
  for (const voice of ["shimmer", "MARIN", "", 7, undefined, "../etc"]) {
    const response = await fetch(h.base + "/preferences", { method: "PUT", headers: h.headers, body: JSON.stringify({ voice }) });
    assert.equal(response.status, 400, String(voice));
    assert.equal((await response.json()).code, "INVALID_VOICE");
  }
  const { Authorization: _drop, ...anonymous } = h.headers;
  assert.equal((await fetch(h.base + "/preferences", { headers: anonymous })).status, 401);
});

test("a voice choice is available before voice consent is given", async (t) => {
  const h = await voiceHarness(t);
  await fetch(h.base + "/consent", { method: "PUT", headers: h.headers, body: JSON.stringify({ allowed: false, disclosure: "voice-processing-v1" }) });
  const saved = await fetch(h.base + "/preferences", { method: "PUT", headers: h.headers, body: JSON.stringify({ voice: "coral" }) });
  assert.equal(saved.status, 200);
});

test("the voice-to-text handoff keeps the session's voice", async (t) => {
  const h = await voiceHarness(t);
  await fetch(h.base + "/preferences", { method: "PUT", headers: h.headers, body: JSON.stringify({ voice: "verse" }) });
  const c = await h.open();
  const handoff = await fetch(`${h.base}/sessions/${c.sessionId}/handoff`, { method: "POST", headers: h.headers });
  const { sessionId } = await handoff.json();
  const reply = await fetch(`${h.base}/sessions/${sessionId}/text`, { method: "POST", headers: h.headers, body: JSON.stringify({ text: "hello" }) });
  assert.equal(reply.status, 200);
  assert.equal(providerVoice(h), "verse");
});
