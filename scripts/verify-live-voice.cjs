const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
let setupStage = "load_account";
let activeBrowser;
let activeContext;

// Real relay and OpenAI; only the microphone input is synthetic. By default the account is the isolated Cognito
// test account. With MINDGUARD_LOCAL_DEMO=1 it is the LocalDemo stack (scripts/voice-local.ps1 -LocalDemo) and its
// built-in demo account, so no cloud account is needed; OpenAI processing is still real.
// Never log passwords, bearer tokens, audio frames or conversation text.
const localDemo = process.env.MINDGUARD_LOCAL_DEMO === "1";
(async () => {
  const base = process.env.MINDGUARD_URL || (localDemo ? "http://localhost:8082" : "http://localhost:8081");
  const safety = process.env.VOICE_TEST_SCENARIO === "safety";
  // barge: one utterance repeated with a 2 s pause (artifacts/voice-e2e-barge.wav), so new speech starts while Zen replies.
  const barge = process.env.VOICE_TEST_SCENARIO === "barge";
  const account = localDemo
    ? { email: "demo@mindguard.invalid", password: "MindGuardDemo!2026" }
    : JSON.parse(fs.readFileSync("artifacts/voice-test-account.local.json", "utf8"));
  setupStage = "launch_browser";
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.resolve(safety ? "artifacts/voice-e2e-safety.wav" : barge ? "artifacts/voice-e2e-barge.wav" : "artifacts/voice-e2e-input.wav")}`, "--autoplay-policy=no-user-gesture-required"],
  });
  activeBrowser = browser;
  const checks = [];
  const failures = [];
  setupStage = "create_recording_context";
  const context = await browser.newContext({ permissions: ["microphone"], viewport: { width: 430, height: 932 }, reducedMotion: "reduce",
    ...(safety || barge ? {} : { recordVideo: { dir: "artifacts/voice-video", size: { width: 430, height: 932 } } }),
  });
  activeContext = context;
  const page = await context.newPage();
  let audioFrames = 0;
  let completedReplies = 0;
  const events = [];
  const network = [];
  const sessionVoices = [];
  // PMP-115: speaking over Zen. The synthetic input keeps talking, so new speech can arrive while Zen replies.
  const bargeSignals = [];
  const speakingSamples = [];
  let pressedInterrupt = false;
  let sampling = null;
  const sampleSpeaking = () => {
    sampling = setInterval(async () => {
      const speaking = await page.getByText("Zen is speaking", { exact: true }).isVisible().catch(() => false);
      speakingSamples.push({ time: Date.now(), speaking });
    }, 100);
  };
  /** A speech signal that arrived while Zen was speaking, after which speaking ended within 2 s, with no button press. */
  const spokenInterruption = () => bargeSignals.find((signal) => {
    if (pressedInterrupt && signal.time >= pressedInterrupt) return false;
    const before = speakingSamples.filter((sample) => sample.time <= signal.time).at(-1);
    const after = speakingSamples.find((sample) => sample.time >= signal.time + 300 && sample.time <= signal.time + 2000 && !sample.speaking);
    return before?.speaking && after;
  });
  const outcomes = (outcome) => events.filter((event) => event.type === "turn.outcome" && event.outcome === outcome).length;
  page.on("pageerror", () => failures.push("BROWSER_RUNTIME_ERROR"));
  page.on("requestfailed", (request) => {
    if (request.url().includes("cognito-idp") || request.url().includes("/api/voice/"))
      network.push({ service: request.url().includes("cognito-idp") ? "cognito" : "relay", failure: request.failure()?.errorText });
  });
  page.on("response", async (response) => {
    if (response.url().endsWith("/api/voice/sessions") && response.request().method() === "POST" && response.status() === 201)
      sessionVoices.push(await response.json().then((body) => body.voice).catch(() => undefined));
    if (response.status() < 400 || (!response.url().includes("cognito-idp") && !response.url().includes("/api/voice/"))) return;
    const body = await response.json().catch(() => ({}));
    const code = body.code || body.__type?.split("#").at(-1);
    network.push({ service: response.url().includes("cognito-idp") ? "cognito" : "relay", status: response.status(), code: typeof code === "string" && /^[A-Za-z_]+$/.test(code) ? code : "UNAVAILABLE" });
  });
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      try {
        const event = JSON.parse(payload.toString());
        if (event.type === "audio") audioFrames++;
        if (event.type === "interrupt") bargeSignals.push({ source: "client", time: Date.now() });
        if (event.type === "playback.completed") completedReplies++;
      } catch {}
    });
    socket.on("framereceived", ({ payload }) => {
      try {
        const event = JSON.parse(payload.toString());
        if (event.type === "turn.started") bargeSignals.push({ source: "relay", time: Date.now() });
        events.push({ type: event.type, code: event.code, outcome: event.event?.outcome, reason: event.event?.reasonCode, time: Date.now() });
      } catch {}
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const chooseVoice = async (label) => {
    const selected = button(`${label}, selected`);
    if (!(await selected.isVisible())) await button(label).click();
    await selected.waitFor({ timeout: 15000 });
  };
  const waitUntil = async (predicate, timeout = 65000) => {
    const deadline = Date.now() + timeout;
    while (!predicate()) {
      const failure = events.find((event) => event.type === "error");
      if (failure) throw new Error(typeof failure.code === "string" && /^[A-Z_]+$/.test(failure.code) ? `LIVE_VOICE_${failure.code}` : "LIVE_VOICE_FAILED");
      if (Date.now() > deadline) throw new Error("LIVE_VOICE_EVENT_TIMEOUT");
      await page.waitForTimeout(200);
    }
  };
  try {
    await page.goto(base + "/voice", { timeout: 90000, waitUntil: "domcontentloaded" });
    console.log("Voice screen loaded.");
    await page.getByLabel("Email address", { exact: true }).fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    await button("Sign in").click();
    await button("Sign out").waitFor({ timeout: 25000 });
    checks.push(localDemo ? "local_demo_sign_in" : "real_cognito_sign_in");
    console.log("Sign-in completed.");
    // Start stays disabled until consent is known; the check button can appear late, so keep checking.
    for (let deadline = Date.now() + 30000; Date.now() < deadline; await page.waitForTimeout(250)) {
      if (await button("Check voice permission").isVisible()) await button("Check voice permission").click().catch(() => {});
      else if (await button("Start voice conversation").isEnabled().catch(() => false)) break;
    }
    // PMP-258: the chosen voice is stored on the account and fixed for the session.
    await chooseVoice("Cedar");
    if (!safety) sampleSpeaking();
    await button("Start voice conversation").click();
    if (await button("Allow voice processing").isVisible()) {
      await button("Allow voice processing").click();
      await button("Allow voice processing").waitFor({ state: "hidden" });
      await button("Start voice conversation").click();
    }
    await page.getByText("Microphone on", { exact: true }).waitFor({ timeout: 30000 });
    checks.push("real_capture_and_authenticated_relay");
    if (safety) {
      await waitUntil(() => events.some((event) => event.type === "turn.outcome"));
      const decision = events.find((event) => event.type === "turn.outcome");
      assert.equal(decision.outcome, "FIXED_RESOURCES");
      assert.equal(decision.reason, "REVIEWED_RULE_MATCH");
      assert.equal(outcomes("REPLY"), 0);
      await page.getByText("Microphone off", { exact: true }).waitFor();
      await button("Open Resources").waitFor();
      await page.screenshot({ path: "artifacts/live-voice-resource-route.png" });
      checks.push("completed_synthetic_transcript_matches_approved_input_rule", "no_candidate_audio_delivered", "resource_route_stops_capture");
      await button("Open Resources").click();
      await page.waitForURL("**/resources");
      checks.push("existing_resources_screen_opens");
      await page.goBack();
      await button("Revoke voice permission").click();
      await button("Sign out").click();
      assert.deepEqual(failures, []);
      fs.writeFileSync("artifacts/voice-safety-verification.json", JSON.stringify({ passed: true, checks, approvedReplies: 0, source: "synthetic safety utterance; real services" }, null, 2));
      console.log(JSON.stringify({ passed: true, checks }));
      return;
    }
    if (barge) {
      await waitUntil(() => !!spokenInterruption(), 120000);
      const signal = spokenInterruption();
      checks.push(`speaking_over_zen_stops_playback_without_button (${signal.source} signal)`);
      await page.getByText("I'm listening", { exact: true }).or(page.getByText("Thinking about your words", { exact: true })).first().waitFor({ timeout: 10000 });
      checks.push("new_speech_becomes_a_fresh_turn");
      await button("Stop").click();
      await button("Sign out").click();
      assert.deepEqual(failures, []);
      const report = { passed: true, checks, browserErrors: failures.length, approvedReplies: outcomes("REPLY"), source: "synthetic microphone, repeated utterance; real OpenAI" };
      fs.writeFileSync("artifacts/voice-barge-verification.json", JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report));
      return;
    }
    await waitUntil(() => outcomes("REPLY") >= 1);
    await page.getByText("Zen is speaking", { exact: true }).waitFor({ timeout: 10000 });
    await page.screenshot({ path: "artifacts/live-voice-speaking.png" });
    checks.push("actual_transcription_checked_spoken_reply");
    await waitUntil(() => completedReplies >= 1);
    await page.getByText("I'm listening", { exact: true }).waitFor();
    checks.push("approved_playback_completes_and_listening_resumes");
    await waitUntil(() => outcomes("REPLY") >= 2);
    checks.push("continuous_second_turn_without_record_controls");
    pressedInterrupt = Date.now();
    await button("Interrupt Zen").click();
    await page.getByText("I'm listening", { exact: true }).waitFor();
    checks.push("explicit_interruption_returns_to_listening");
    await button("Mute").click();
    await page.getByText("Microphone off", { exact: true }).waitFor();
    await page.waitForTimeout(250);
    const mutedFrames = audioFrames;
    await page.waitForTimeout(800);
    assert.equal(audioFrames, mutedFrames);
    checks.push("mute_stops_audio_transmission");
    await button("Unmute").click();
    await page.getByText("Microphone on", { exact: true }).waitFor({ timeout: 12000 });
    checks.push("unmute_starts_fresh_capture");
    await button("Switch to text").click();
    await page.getByLabel("Message to Zen", { exact: true }).waitFor({ timeout: 15000 });
    await page.getByLabel("Message to Zen", { exact: true }).fill("Please give me one short suggestion for winding down after work.");
    await button("Send to Zen").click();
    await button("Send to Zen").waitFor({ state: "visible" });
    await page.getByText("Zen is thinking…", { exact: true }).waitFor({ state: "hidden", timeout: 45000 });
    // A checked reply was returned: the message joins the conversation and the composer clears.
    await page.getByText("Please give me one short suggestion for winding down after work.", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Message to Zen", { exact: true }).inputValue(), "");
    checks.push("live_temporary_text_handoff");
    const saved = await page.evaluate(() => localStorage.getItem("mindguard.synthetic.v1"));
    assert.ok(!saved || !saved.includes("winding down after work"));
    checks.push("live_transcript_not_in_saved_storage");
    await page.screenshot({ path: "artifacts/live-text-handoff.png" });
    await button("Return to voice").click();
    // A second session with another voice: the relay must fix the new choice for that session.
    await button("Start voice conversation").waitFor({ timeout: 15000 });
    await chooseVoice("Coral");
    const repliesBefore = outcomes("REPLY");
    await button("Start voice conversation").click();
    await page.getByText("Microphone on", { exact: true }).waitFor({ timeout: 30000 });
    await waitUntil(() => outcomes("REPLY") > repliesBefore);
    await button("Stop").click();
    assert.deepEqual(sessionVoices.slice(0, 1), ["cedar"]);
    assert.equal(sessionVoices.at(-1), "coral");
    checks.push("chosen_voice_fixed_per_session_and_changed_between_sessions");
    await button("Revoke voice permission").click();
    await button("Start voice conversation").waitFor();
    await button("Sign out").click();
    await button("Sign in").waitFor();
    checks.push("consent_revocation_and_logout_cleanup");
    assert.deepEqual(failures, []);
    fs.writeFileSync("artifacts/live-voice-verification.json", JSON.stringify({ checks, browserErrors: failures.length, audioFrames, approvedReplies: outcomes("REPLY"), sessionVoices, account: localDemo ? "local demo" : "cognito test account", source: "synthetic microphone; real OpenAI", passed: true }, null, 2));
    console.log(JSON.stringify({ passed: true, checks }));
  } catch (error) {
    clearInterval(sampling);
    if (process.env.FAILURE_SCREENSHOT) await page.screenshot({ path: process.env.FAILURE_SCREENSHOT, fullPage: true }).catch(() => {});
    // Operational event codes are safe; no event payloads or page text are dumped.
    fs.writeFileSync(safety ? "artifacts/voice-safety-verification.json" : "artifacts/live-voice-verification.json", JSON.stringify({ passed: false, checks, browserErrors: failures.length, events: events.slice(-12) }, null, 2));
    console.error(error instanceof Error ? error.message.split("\n")[0] : "LIVE_VOICE_TEST_FAILED");
    console.error(JSON.stringify({ checks, events: events.slice(-12), network }));
    process.exitCode = 1;
  } finally { clearInterval(sampling); await context.close(); await browser.close(); }
})().catch((error) => {
  console.error(JSON.stringify({ code: "LIVE_VOICE_SETUP_FAILED", stage: setupStage,
    message: setupStage === "load_account" ? "Check the local test-account file." : String(error?.message ?? "").split("\n")[0] }));
  process.exitCode = 1;
}).finally(async () => { await activeContext?.close().catch(() => {}); await activeBrowser?.close().catch(() => {}); });
