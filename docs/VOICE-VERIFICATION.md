# Voice increment verification

Verification date: November 16, 2026. Scope: UC-04 / UC-13 in the existing app.

## Evidence already established

- Frontend: after incorporating main through `a589971`, fixture validation, TypeScript, lint and **114 tests across 19 suites passed**, including the merged security prototypes and existing-permission handling on native platforms. Before that integration, the voice baseline passed 57 tests across 10 suites.
- Backend: **7 domain tests and 11 relay tests passed** inside the final Docker image build, including the credential-process regression test. Together with the integrated frontend, 132 tests passed.
- AWS identity and the existing foundation were verified. Account: `950801850836`; identity: `mindguard-deployer`; region: `ca-central-1`; foundation: `CREATE_COMPLETE`. CloudFormation ownership remains unchanged.
- The configured `gpt-realtime-mini` and `gpt-4o-mini-transcribe` IDs were available to the project. Actual Realtime configuration and subsequent speech processing were exercised; this evidence goes beyond model listing.
- After incorporating main's security screens, the Docker web export rebuilt successfully. Browser smoke checks rendered live voice, security sign-in and privacy screens with zero page errors (`artifacts/pr-web-smoke.json`). This is an integration/rendering check, separate from the earlier full live and native journeys.

## Live browser verification

`scripts/verify-live-voice.cjs` uses an isolated synthetic account, generated speech fed through Chrome's microphone API, and real Cognito/DynamoDB/OpenAI services. It does not record the user's microphone. `artifacts/live-voice-verification.json` reports a passing run with zero browser runtime errors and two approved replies.

Verified behaviors:

- Real sign-in, authenticated consent and session/socket startup.
- Raw microphone-frame capture and actual transcription/provider processing.
- Approved PCM playback completes and automatically returns to listening.
- A second speech turn works without Record/Finish controls.
- Interruption returns to listening, mute stops transmitted frames, and unmute captures afresh.
- Temporary text continuation retains only bounded completed context and returns checked real-provider replies.
- Live content and access tokens are absent from saved application storage.
- Consent revocation and logout stop voice.

`scripts/verify-voice-exceptions.cjs` separately passed stop, navigation cleanup, reload dropping in-memory identity, automatic reconnection, and stopping after exactly two unsuccessful recovery attempts. Its report is `artifacts/voice-exceptions-verification.json`.

These are browser tests with synthetic input, not human listening, acoustic echo-cancellation, or physical microphone measurements. The silent walkthrough recording shows UI transitions; it has no audio track. Real-service and storage assertions come from the test report and implementation checks, not from the video alone.

## December 14, 2026 re-verification (PMP-10)

`scripts/verify-live-voice.cjs` was updated to the current account screen and the `turn.outcome` event
(PMP-193), and gained a LocalDemo mode (`MINDGUARD_LOCAL_DEMO=1`) that uses the built-in demo account instead of the
Cognito test account. Transcription and replies are real OpenAI processing; only the microphone input is synthetic.

Run: `scripts/voice-local.ps1 -Action Up -LocalDemo`, then `MINDGUARD_LOCAL_DEMO=1 node scripts/verify-live-voice.cjs`,
and again with `VOICE_TEST_SCENARIO=safety`. Both passed, with zero browser runtime errors.

Main journey (`artifacts/live-voice-verification.json`, 3 approved replies):

- Sign-in, voice consent, and a session started deliberately with the button.
- Real transcription produced a checked `REPLY`; playback completed and the app returned to listening.
- A second turn followed without any record or finish control.
- Interrupt returned to listening; mute stopped audio frames and unmute captured afresh.
- Switch to text continued with a checked reply, and the transcript was not in saved storage.
- Voice choice (PMP-258): sessions started with Cedar and then Coral reported those voices, and both returned real replies.
- Revoking consent and signing out stopped voice.

Safety journey (`artifacts/voice-safety-verification.json`): the completed transcript of the synthetic safety
utterance matched the reviewed rule (`FIXED_RESOURCES`, `REVIEWED_RULE_MATCH`). No `REPLY` or reply audio arrived,
capture stopped and Resources opened.

Not covered by this run: human listening, acoustic echo, physical microphones, native devices and the Cognito/DynamoDB
path (LocalDemo replaces them). The voice difference between Cedar and Coral was confirmed by the session's
configured voice, not by listening.

## December 14, 2026 interruption and recovery (PMP-115)

`scripts/verify-voice-exceptions.cjs` was updated the same way (current screens, LocalDemo mode) and extended with
the text fallback checks. `MINDGUARD_LOCAL_DEMO=1 node scripts/verify-voice-exceptions.cjs` passed with zero browser
runtime errors (`artifacts/voice-exceptions-verification.json`):

- `stop_immediately_ends_capture_and_transmission`
- `navigation_ends_voice_capture`
- `page_reload_drops_voice_identity`
- `connection_loss_recovers_automatically`: a dropped socket reconnected, with the "Voice reconnected" notice
- `unavailable_connection_stops_after_two_attempts`: offline, recovery stopped after exactly two attempts with no audio sent
- `failed_recovery_offers_working_text_fallback`: Switch to text after failed recovery led to a working chat that
  returned a real reply (the PMP-262 fix)
- `switch_to_text_during_recovery_stops_voice`: choosing text while reconnecting stopped all audio frames

Speaking interruption is covered by the PMP-10 journey: the synthetic input keeps speaking through playback, and
the relay's turn handling (PMP-193, PMP-164) cancels superseded output and treats new speech as a fresh turn with its own
safety check. The relay scenario tests VS-01 to VS-16 cover stale output, late transcripts and cancellation
deterministically.

Limit found: the text screen's code loads on demand on web. If the device is still offline when the user switches to
text, that code cannot download until the connection returns. The run switches to text after the connection is back
but while voice is still reconnecting.

## Safety evidence and limitations

Unit tests verify transcript/session correlation, incomplete inputs, cancellation, access revocation, unsafe-output blocking, buffered output, final transcript requirements, mismatched output items, and rejection of synthetic policy versions. Cancellation before a provider response ID arrives is also covered.

The live deterministic resource-routing test passed using the separate generated safety utterance and real transcription/relay services. The completed transcript matched the approved rule, capture stopped, no approved reply/audio was delivered, and the existing Resources screen opened. Its report is `artifacts/voice-safety-verification.json`.

Approved phrase matching remains limited and English-based. It does not constitute a complete crisis detector, diagnosis, clinical assessment or guarantee that every unsafe paraphrase is blocked.

## Android and iOS

The self-contained release test APK built successfully and was installed on Android Studio's `MindGuard_API_36` Android 36 x86_64 emulator. `scripts/verify-native-voice.cjs` passed real Cognito sign-in, authenticated relay/provider session startup, native microphone capture, mute stopping Android OS recording, fresh recording on unmute, background shutdown without automatic restart, and revocation/logout cleanup. Its report is `artifacts/native-voice-verification.json`; the inspected screenshot is `artifacts/native-live-voice-listening.png`.

Two integration issues were corrected and verified: an existing microphone grant now bypasses Android's permission activity, and local Compose allows the exact origin automatically supplied by React Native's socket. An unapproved socket origin was separately confirmed rejected. The native app retains immediate background cleanup, including during the first permission prompt; press Start again after granting if that prompt stopped the initial start.

APK: `artifacts/mindguard_voice_android_x86_64.apk`, SHA256 `4BA51FBBDB688CCB86FD9202E345C0F98F4BCC39BA96A1DF5CC6082BD408210A`. This is a local emulator test binary, not a store distribution. It contains its JavaScript bundle and uses the ADB-forwarded loopback relay.

That recorded APK and the live journey evidence were produced before the voice branch incorporated main's newly merged security screens (`a589971`). The voice adapters and relay are unchanged by that integration. The integrated source passed the frontend checks above; the recorded APK is not a freshly rebuilt binary of the rebased PR.

The emulator microphone had host audio disabled. These native results establish recording/session/control lifecycle, not a spoken native conversation, acoustic playback/echo quality, or physical-device behavior. Real speech processing and approved playback were exercised separately in the browser with synthetic microphone input.

The user has an iPhone but no Mac or paid Apple Developer membership. Native iOS has not been built, installed or tested. Native source/type checking and browser verification do not satisfy native iOS verification.

Expo's newly available [hosted iOS Simulator](https://docs.expo.dev/eas/simulators/how-to/work-without-a-mac/) can run a native simulator build from Windows without Apple signing. It requires an Expo sign-in, linked project and [paid Expo plan](https://docs.expo.dev/eas/simulators/reference/usage-and-billing/). The owner chose to keep the no-subscription setup and document native iOS as unverified. No subscription, project upload or simulator session was started.

## Demonstration evidence

The final passing browser run's reviewed, silent recording is `artifacts/live_voice_final_browser_walkthrough.webm` (39.68 seconds), SHA256 `087BD1ACE954D7C83867BB16CE87F878D5490516EC5DCDF7FC36E34D5F6F3A6F`. Review confirmed visible listening/speaking/mute/text-handoff/logout transitions and no exposed password or token in the sampled frames. Only generated conversation input and the dedicated synthetic email appear. It demonstrates browser behavior; native recording/control assertions come from the separate emulator report.

## Known operational limits

- Host relay compilation was blocked by the Windows dependency tree; verified backend builds/tests run inside Docker from the root lockfile.
- Docker and Windows/Android builds can compete for resources. The local helper builds relay and web sequentially, then obtains credentials, rather than consuming credential lifetime during the build.
- One browser rerun during Android compilation hit the relay's audio-rate bound and stopped. The serialized rerun after compilation passed without relaxing the limit. This is not a stress or overload acceptance test; avoid running full native builds during a demo on this 16 GB machine.
- The local credential helper refreshes temporary AWS credentials while the browser-based AWS login remains valid. When that login itself expires, the owner must run `aws login --profile mindguard` again. Missing/expired credentials fail closed.
- Actual minute-by-minute file replacement, exclusive refresher locking, authenticated consent reads, and absence of AWS secret values in container environment metadata were verified. The operational report is `artifacts/voice-runtime-verification.json`; it contains no credential values.
- No EKS deployment, load test, multi-replica test, physical Android test, native iOS test or clinical safety validation has passed.
