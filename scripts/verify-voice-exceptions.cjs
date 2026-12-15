const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

// PMP-115 / PMP-10: stop, navigation, reload, transport-loss recovery, bounded retries and the text fallback.
// With MINDGUARD_LOCAL_DEMO=1 it runs against the LocalDemo stack and its built-in demo account; otherwise the
// isolated Cognito test account. OpenAI processing is real in both. Never logs credentials, tokens or audio.
const localDemo = process.env.MINDGUARD_LOCAL_DEMO === "1";
(async () => {
  const base = process.env.MINDGUARD_URL || (localDemo ? "http://localhost:8082" : "http://localhost:8080");
  const account = localDemo
    ? { email: "demo@mindguard.invalid", password: "MindGuardDemo!2026" }
    : JSON.parse(fs.readFileSync("artifacts/voice-test-account.local.json", "utf8"));
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.resolve("artifacts/voice-e2e-silence.wav")}`, "--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext({ permissions: ["microphone"], reducedMotion: "reduce", viewport: { width: 430, height: 932 } });
  const checks = [];
  const page = await context.newPage();
  let frames = 0, readyEvents = 0, sessionRequests = 0;
  const runtimeErrors = [];
  page.on("pageerror", (error) => { runtimeErrors.push("BROWSER_RUNTIME_ERROR"); if (process.env.DEBUG_PAGE_ERRORS) console.error("pageerror:", checks.at(-1), String(error.message).split("\n")[0]); });
  page.on("request", (request) => { if (request.url().endsWith("/api/voice/sessions") && request.method() === "POST") sessionRequests++; });
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => { try { if (JSON.parse(payload.toString()).type === "audio") frames++; } catch {} });
    socket.on("framereceived", ({ payload }) => { try { if (JSON.parse(payload.toString()).type === "session.ready") readyEvents++; } catch {} });
  });
  await page.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.__voiceTestSockets = [];
    window.WebSocket = class extends NativeSocket {
      constructor(url, protocols) {
        super(url, protocols);
        if (String(url).includes("/api/voice/socket")) window.__voiceTestSockets.push(this);
      }
    };
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const signIn = async () => {
    await page.getByLabel("Email address", { exact: true }).fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    await button("Sign in").click();
    await button("Sign out").waitFor({ timeout: 25000 });
    // Start stays disabled until consent is known; the check button can appear late, so keep checking.
    for (let deadline = Date.now() + 30000; Date.now() < deadline; await page.waitForTimeout(250)) {
      if (await button("Check voice permission").isVisible()) await button("Check voice permission").click().catch(() => {});
      else if (await button("Start voice conversation").isEnabled().catch(() => false)) break;
    }
    await button("Start voice conversation").waitFor({ timeout: 15000 });
  };
  const start = async () => {
    await button("Start voice conversation").click();
    if (await button("Allow voice processing").isVisible()) {
      await button("Allow voice processing").click();
      await button("Allow voice processing").waitFor({ state: "hidden" });
      await button("Start voice conversation").click();
    }
    await page.getByText("Microphone on", { exact: true }).waitFor({ timeout: 30000 });
    await page.waitForTimeout(400);
  };
  const assertSilent = async () => {
    await page.getByText("Microphone off", { exact: true }).waitFor();
    await page.waitForTimeout(250);
    const stopped = frames;
    await page.waitForTimeout(750);
    assert.equal(frames, stopped);
  };
  try {
    await page.goto(base + "/voice", { waitUntil: "domcontentloaded" });
    await signIn();
    await start();
    await button("Stop").click();
    await assertSilent();
    checks.push("stop_immediately_ends_capture_and_transmission");

    await start();
    await button("Support Resources").click();
    await page.waitForURL("**/resources");
    await page.waitForTimeout(250);
    const navigatedFrames = frames;
    await page.waitForTimeout(750);
    assert.equal(frames, navigatedFrames);
    checks.push("navigation_ends_voice_capture");

    await page.goto(base + "/voice", { waitUntil: "domcontentloaded" });
    // Page reload intentionally drops the in-memory sign-in.
    await page.getByLabel("Password", { exact: true }).waitFor();
    checks.push("page_reload_drops_voice_identity");
    await signIn();
    await start();
    const priorReady = readyEvents;
    await page.evaluate(() => window.__voiceTestSockets.at(-1).close(1000, "synthetic connection loss"));
    const recoveredDeadline = Date.now() + 35000;
    while (readyEvents <= priorReady && Date.now() < recoveredDeadline) await page.waitForTimeout(200);
    assert.equal(readyEvents, priorReady + 1);
    await page.getByText("Microphone on", { exact: true }).waitFor();
    await page.getByText("Voice reconnected. Zen may need you to repeat earlier details.", { exact: true }).waitFor();
    checks.push("connection_loss_recovers_automatically");

    const initialRequests = sessionRequests;
    await context.setOffline(true);
    await page.evaluate(() => window.__voiceTestSockets.at(-1).close(1000, "synthetic offline connection loss"));
    await page.getByText("Voice could not reconnect after two attempts. Try again or switch to text.", { exact: true }).waitFor({ timeout: 35000 });
    await assertSilent();
    assert.equal(sessionRequests - initialRequests, 2);
    checks.push("unavailable_connection_stops_after_two_attempts");
    await context.setOffline(false);
    // Failed recovery offers the approved text fallback, and it must lead to a usable composer (PMP-262).
    await button("Switch to text").click();
    await button("Start a text chat").click();
    await page.waitForURL("**/chat**", { timeout: 15000 });
    // The synthetic account may not have allowed text processing yet; allow it the way a user would.
    const allowText = button("Allow text processing"), composer = page.getByLabel("Message Zen", { exact: true });
    await Promise.race([allowText.waitFor({ timeout: 15000 }), composer.waitFor({ timeout: 15000 })]);
    if (await allowText.isVisible()) { await allowText.click(); await button("Allow and continue").click(); }
    await composer.waitFor({ timeout: 15000 });
    await page.getByLabel("Message Zen", { exact: true }).fill("Please give me one short suggestion for a calm evening.");
    await button("Send").click();
    await page.getByText("Zen is thinking.", { exact: true }).waitFor({ state: "hidden", timeout: 45000 });
    await page.getByText("Please give me one short suggestion for a calm evening.", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Message Zen", { exact: true }).inputValue(), "");
    checks.push("failed_recovery_offers_working_text_fallback");
    await page.goto(base + "/voice", { waitUntil: "domcontentloaded" });
    await signIn();
    await start();
    // Choosing text during recovery stops voice at once and suppresses anything late.
    await context.setOffline(true);
    await page.evaluate(() => window.__voiceTestSockets.at(-1).close(1000, "synthetic connection loss"));
    await page.getByText("Reconnecting to Zen", { exact: true }).waitFor({ timeout: 10000 });
    // Back online before switching: the text screen's code loads on demand and cannot download offline.
    await context.setOffline(false);
    await button("Switch to text").click();
    await page.waitForURL("**/chat**", { timeout: 15000 });
    const textFrames = frames;
    await page.waitForTimeout(1500);
    assert.equal(frames, textFrames);
    checks.push("switch_to_text_during_recovery_stops_voice");
    await page.goto(base + "/voice", { waitUntil: "domcontentloaded" });
    await signIn();
    await button("Sign out").click();
    assert.deepEqual(runtimeErrors, []);
    const report = { passed: true, checks, runtimeErrors: runtimeErrors.length, account: localDemo ? "local demo" : "cognito test account", source: "synthetic silent microphone; real OpenAI" };
    fs.writeFileSync("artifacts/voice-exceptions-verification.json", JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } catch (error) {
    if (process.env.FAILURE_SCREENSHOT) await page.screenshot({ path: process.env.FAILURE_SCREENSHOT, fullPage: true }).catch(() => {});
    console.error(String(error?.message ?? "EXCEPTION_TEST_FAILED").split("\n")[0]);
    console.error(JSON.stringify({ checks, readyEvents, sessionRequests, runtimeErrors }));
    process.exitCode = 1;
  } finally { await context.close(); await browser.close(); }
})().catch(() => { console.error("EXCEPTION_TEST_SETUP_FAILED"); process.exitCode = 1; });
