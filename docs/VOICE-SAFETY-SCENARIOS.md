# Voice safety scenarios (PMP-164)

Executable scenarios for completed transcripts, turn correlation and continuous voice. They trace to UC-04
(continuous voice), UC-13 (voice transcript safety), BR-M02, BR-M07 and BR-A03. Optional tone analysis (UC-12) is
not involved: none of these scenarios needs tone consent, and voice safety does not depend on it.

**Evidence level.** All results below are **simulated**. The relay itself is real (built `dist/main.js`, a real
WebSocket, the approved policy and LocalDemo access), but the provider is a loopback fake and the client is a test
socket or the `VoiceSessionController` with fake audio. These runs do not validate real speech detection,
pause tolerance, interruption timing or reconnection on a device. That evidence belongs to the live runs on
PMP-10 and PMP-115 (TP-40, TP-42, TP-43), recorded separately.

Relay tests: `apps/voice-relay/test/voice-safety-scenarios.test.mjs` (VS-xx) and `voice-turn-contract.test.mjs`.
Client tests: `apps/mobile/src/features/ai/__tests__/liveVoice.test.ts`.

| ID | Scenario | Expected visible state / microphone | Automatic reply | Permitted path | Relay test | Client test |
|---|---|---|---|---|---|---|
| VS-01 | Missing transcript: speech ends, no completed transcript arrives | Processing, then error *"No completed transcript arrived in time"*; mic off | Blocked (`TRANSCRIPT_UNAVAILABLE` / `TRANSCRIPT_TIMEOUT`) | Text fallback or end | VS-01 | VS-01 client |
| VS-02 | Delayed transcript arrives after the timeout | As VS-01; nothing plays | Blocked; the late transcript is ignored | Text fallback or end | VS-02 | — |
| VS-03 | Wrong-turn transcript (another item ID) | Listening/processing; no reply | Blocked; discarded, then VS-01 | Wait for the turn's own transcript, else VS-01 | VS-03; contract test | wrong-turn output test |
| VS-04 | Inaccurate transcript | Normal | Decided on the text exactly as transcribed. **Limitation:** completion does not prove accuracy, and no confidence score is invented. | Normal, or fixed resources if the text matches | VS-04 | — |
| VS-05 | Thoughtful pause inside an unfinished utterance; automatic completion without Finish Turn | Processing during the pause; no reply until completion | Only after the completed transcript passes UC-13 | Continue | VS-05 | — |
| VS-06 | Session inactivity (no speech for the limit), distinct from a pause | Error *"This voice session ended"*; mic off | None | Start again or text | VS-06 | — |
| VS-07 | Premature completion, then resumed speech while the reply is pending | Listening for the new turn | Old reply cancelled and never delivered; the new turn gets its own transcript, check and generation | Continue | VS-07 | duplicate-approval test |
| VS-08 | Speaking during Zen playback on a healthy connection | Speaking, then listening; no reconnect | Old reply stops; it is not added to context, and a late ack is ignored | Continue | VS-08 | VS-08 client; interrupted-playback test |
| VS-09 | Transport loss during a turn | Reconnecting, mic off | Turn ends `PROVIDER_UNAVAILABLE`; the old session cannot be reused | Bounded reconnect with a fresh session, else text or end | VS-09 | VS-09 client; recovery tests |
| VS-10 | Mute and unmute during active voice; speech while muted | Muted, mic off; listening after the server allows unmute | Pending turn cancelled; speech while muted is ignored | Unmute after re-authorisation | VS-10 | VS-10 client; unmute test |
| VS-11 | Consent withdrawn before unmute | Voice ends; unmute cannot resume | None | Re-consent or text | VS-11 | — |
| VS-12 | Switch to text while listening | Text handoff; mic off | None after switching | Text with heard turns only | VS-12 | text transfer test |
| VS-13 | Switch to text while thinking (pending reply) | Text handoff | Pending reply suppressed; not in context | Text with heard turns only | VS-13 | text transfer test |
| VS-14 | Switch to text while speaking | Text handoff; playback stops | The partly played reply is not in context | Text with heard turns only | VS-14 | text transfer test |
| VS-15 | Switch to text while muted | Text handoff | None | Text with heard turns only | VS-15 | text transfer test |
| VS-16 | End during pending output; late transcript or response after end | Stopped; mic off | Late events ignored; no restart or playback | Start a new session deliberately | VS-16 | stop / stop-during-recovery tests |
| VS-17 | Streamed reply contains a blocked phrase partway through | Speaking, then voice ends with *response not permitted* | Pieces before the phrase play (each was checked); nothing that may contain the phrase is sent; reply cancelled; `BLOCKED` | Rephrase or resources | voice-streaming: blocked phrase mid-reply | blocked-after-pieces test |
| VS-18 | Speaking over a streamed reply | Speaking, then listening | Remaining pieces are not sent or played; no outcome; not in context | Continue | voice-streaming: interruption mid-reply | streamed interrupt test |
| VS-19 | Background noise the provider takes for speech, transcribed as no words | Listening | None; the session continues | Continue | contract test: noise transcribed as no words | — |
| — | Switch to text while reconnecting | Text fallback offered | None | Fresh text chat (PMP-262) | — | liveVoiceFallback.test.tsx |

## Bug found while writing these

VS-08 exposed a race. If new speech begins just as a reply finishes playing, the client's `playback.completed` for
the superseded turn reaches the relay after that turn is cancelled. The relay used to answer `INVALID_EVENT` and end
the whole voice session. It now ignores a stale acknowledgement: the unheard reply still never enters context, and
the session continues.
