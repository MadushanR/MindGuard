import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { once } from "node:events";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";

async function startRelay(t, environment = {}) {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const child = spawn(process.execPath, ["dist/main.js"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, PORT: String(port), OPENAI_API_KEY: "", MINDGUARD_LOCAL_DEMO: "false", ...environment },
    stdio: "ignore",
  });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}/api/voice`;
  let ready = false;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(base + "/health", { signal: AbortSignal.timeout(500) })).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(ready, true, "relay started");
  return base;
}

test("unconfigured relay exposes health but blocks protected work", async (t) => {
  const base = await startRelay(t);
  assert.equal((await fetch(base + "/ready")).status, 503);
  const session = await fetch(base + "/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(session.status, 503);
  assert.deepEqual(await session.json(), { code: "SERVICE_NOT_CONFIGURED" });
});

test("approval flag cannot make the synthetic policy ready for live processing", async (t) => {
  const base = await startRelay(t, {
    OPENAI_API_KEY: "synthetic-never-sent",
    OPENAI_REALTIME_MODEL: "synthetic-model",
    OPENAI_TRANSCRIPTION_MODEL: "synthetic-transcription",
    COGNITO_ISSUER: "https://cognito-idp.ca-central-1.amazonaws.com/synthetic",
    COGNITO_CLIENT_ID: "synthetic-client",
    VOICE_TABLE: "synthetic-table",
    ALLOWED_ORIGINS: "http://localhost:8081",
    VOICE_POLICY_FILE: fileURLToPath(new URL("../policy.example.json", import.meta.url)),
    VOICE_POLICY_APPROVED: "true",
  });
  const readiness = await fetch(base + "/ready");
  assert.equal(readiness.status, 503);
  assert.ok((await readiness.json()).missing.includes("VOICE_POLICY_OR_ACCESS_CONFIGURATION"));
  // Identity/consent remains independently authenticated; invalid policy must
  // still prevent all voice processing, rather than block account preferences.
  assert.equal((await fetch(base + "/consent")).status, 401);
  assert.equal((await fetch(base + "/sessions", { method: "POST" })).status, 503);
});

test("missing OpenAI key does not disable account and consent authentication", async t => {
  const base = await startRelay(t, {
    COGNITO_ISSUER: "https://cognito-idp.ca-central-1.amazonaws.com/synthetic",
    COGNITO_CLIENT_ID: "synthetic-client", VOICE_TABLE: "synthetic-table",
  });
  assert.equal((await fetch(base + "/consent")).status, 401);
  assert.equal((await fetch(base.replace('/voice', '/security') + '/snapshot')).status, 401);
  assert.equal((await fetch(base + "/chat/consent")).status, 401);
  assert.equal((await fetch(base + "/chat/sessions", { method: "POST" })).status, 503);
  assert.equal((await fetch(base + "/sessions", { method: "POST" })).status, 503);
});

test("standalone chat consent and session endpoints require a Cognito token", async (t) => {
  const base = await startRelay(t, {
    OPENAI_API_KEY: "synthetic-never-sent",
    OPENAI_REALTIME_MODEL: "synthetic-model",
    OPENAI_TRANSCRIPTION_MODEL: "synthetic-transcription",
    COGNITO_ISSUER: "https://cognito-idp.ca-central-1.amazonaws.com/synthetic",
    COGNITO_CLIENT_ID: "synthetic-client",
    VOICE_TABLE: "synthetic-table",
    ALLOWED_ORIGINS: "http://localhost:8081",
    VOICE_POLICY_FILE: fileURLToPath(new URL("../policy.approved.json", import.meta.url)),
    VOICE_POLICY_APPROVED: "true",
  });
  assert.equal((await fetch(base + "/ready")).status, 200);
  for (const [method, path] of [["GET", "/chat/consent"], ["PUT", "/chat/consent"], ["POST", "/chat/sessions"], ["POST", "/sessions/chat-id/text"]]) {
    const response = await fetch(base + path, { method });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { code: "AUTH_REQUIRED" });
  }
});

test("LocalDemo authenticates, persists consent and usage, and revokes sessions without AWS", async (t) => {
  const directory = await mkdtemp(fileURLToPath(new URL("./mindguard-demo-", import.meta.url)));
  const filename = join(directory, "account.json");
  t.after(async () => {
    await rm(filename, { force: true });
    await rmdir(directory);
  });
  const environment = {
    MINDGUARD_LOCAL_DEMO: "true",
    MINDGUARD_LOCAL_DEMO_FILE: filename,
    COGNITO_ISSUER: "",
    COGNITO_CLIENT_ID: "",
    VOICE_TABLE: "",
    OPENAI_API_KEY: "synthetic-never-sent",
    OPENAI_REALTIME_MODEL: "synthetic-model",
    OPENAI_TRANSCRIPTION_MODEL: "synthetic-transcription",
    ALLOWED_ORIGINS: "http://localhost:8082",
    VOICE_POLICY_FILE: fileURLToPath(new URL("../policy.approved.json", import.meta.url)),
    VOICE_POLICY_APPROVED: "true",
    DAILY_SESSION_LIMIT: "1",
  };
  const signIn = (base, password, origin = "http://localhost:8082") =>
    fetch(base.replace("/voice", "/local-demo/sign-in"), {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "demo@mindguard.invalid", password }),
    });
  const password = "MindGuardDemo!2026";
  const base = await startRelay(t, environment);
  assert.equal((await fetch(base + "/ready")).status, 200);
  assert.equal((await signIn(base, password, "https://unrelated.example")).status, 403);
  assert.equal((await signIn(base, "wrong")).status, 401);
  const signedIn = await signIn(base, password);
  assert.equal(signedIn.status, 200);
  const { token } = await signedIn.json();
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  assert.equal((await fetch(base.replace("/voice", "/security/session"), { method: "POST", headers: auth })).status, 200);
  for (const [prefix, disclosure] of [["", "voice-processing-v1"], ["/chat", "text-processing-v1"]]) {
    const open = () => fetch(base + prefix + "/sessions", { method: "POST", headers: auth });
    const denied = await open();
    assert.equal((await denied.json()).code, "CONSENT_REQUIRED");
    const granted = await fetch(base + prefix + "/consent", {
      method: "PUT", headers: auth, body: JSON.stringify({ allowed: true, disclosure }),
    });
    assert.equal(granted.status, 200);
    assert.equal((await open()).status, 201);
  }
  assert.equal((await fetch(base.replace("/voice", "/security/logout"), { method: "POST", headers: auth })).status, 200);
  assert.equal((await fetch(base + "/consent", { headers: auth })).status, 401);

  const restarted = await startRelay(t, environment);
  const next = await (await signIn(restarted, password)).json();
  const headers = { ...auth, Authorization: `Bearer ${next.token}` };
  const consent = await fetch(restarted + "/chat/consent", { headers });
  assert.equal((await consent.json()).allowed, true);
  const limit = await fetch(restarted + "/chat/sessions", { method: "POST", headers });
  assert.equal((await limit.json()).code, "ALLOWANCE_EXHAUSTED");
  const revoked = await fetch(restarted + "/chat/consent", {
    method: "PUT", headers, body: JSON.stringify({ allowed: false, disclosure: "text-processing-v1" }),
  });
  assert.equal((await revoked.json()).allowed, false);
});
