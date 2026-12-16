# Text safety event contract (PMP-189)

Version: `mindguard.text-safety-event/v1`. Defined once in
[`packages/voice-core/src/safety-event.ts`](../packages/voice-core/src/safety-event.ts). The relay compiles it from
there, and the app imports the same source through `@mindguard/contracts`.

Every accepted UC-03 text turn (`POST /api/voice/sessions/:id/text`, for both standalone chat and the voice-to-text
handoff) answers with exactly one event. Requests the relay refuses before a turn starts (authentication, consent,
an unknown or expired session, the turn limit) keep their existing `{ "code": ... }` error responses.

## Fields

| Field | Meaning |
|---|---|
| `contract` | Always `mindguard.text-safety-event/v1`. A client rejects any other value. |
| `source` | Event source. `text` in v1. Completed voice turns are added by PMP-193. |
| `sessionId`, `turnId` | The relay session and the turn this event answers. The client ignores an event for another session. |
| `outcome` | One of the four outcomes below. |
| `reasonCode` | Machine-readable reason, such as `REVIEWED_RULE_MATCH` or `PROVIDER_TIMEOUT`. Never shown to the user. |
| `policyVersion` | The approved safety policy that made the decision, currently `voice-capstone-v1-2026-11-15`. |
| `fallback` | The safe next step for the client. Fixed by the outcome. |
| `sessionClosed` | Whether the relay has already closed the session. Fixed by the outcome. |
| `reply` | Only on `REPLY`: the generated text, which passed the input and output checks. 1–8,000 characters. |

## Outcomes

| Outcome | HTTP | `fallback` | `sessionClosed` | When | Generated text? |
|---|---|---|---|---|---|
| `REPLY` | 200 | `NONE` | false | Input and output passed the approved policy | Yes, in `reply` |
| `FIXED_RESOURCES` | 200 | `SHOW_REVIEWED_RESOURCES` | true | The message matched a reviewed `fixedResourcePhrases` rule. The provider is never contacted. | No |
| `BLOCKED` | 200 | `REPHRASE_OR_RESOURCES` | true | The input was invalid or stale, or the generated reply matched `blockedOutputPhrases` | No. The candidate is discarded. |
| `PROVIDER_UNAVAILABLE` | 503 | `RETRY` | false | The AI provider failed to connect, timed out, disconnected or returned an invalid reply | No |

The producer helpers (`textReplyEvent`, `textDecisionEvent`, `textProviderFailureEvent`) and the strict parser
(`parseTextSafetyEvent`) both enforce the table. The parser returns `null` for a wrong version, an outcome whose
fallback or session state disagrees with the table, a `reply` on a non-`REPLY` outcome, or malformed fields. Unknown
extra fields are ignored and not copied through.

## Client behaviour

- `REPLY`: show the reply and clear the draft.
- `FIXED_RESOURCES`: clear the conversation and show the reviewed resources. No generated or unreviewed text.
- `BLOCKED`: clear the conversation and offer to rephrase or open Resources.
- `PROVIDER_UNAVAILABLE`: keep the session and the user's draft, and say Zen is unavailable so they can send again.
- Anything the parser rejects: treat it as an unusable reply ("Zen couldn't complete the reply. Try again.").

## Tests

- Contract: `packages/voice-core/test/safety-event.test.ts`
- Relay end to end (LocalDemo with a loopback fake provider): `apps/voice-relay/test/text-safety-contract.test.mjs`
- App consumer: `apps/mobile/src/features/ai/__tests__/liveChatSafety.test.tsx`

The fake provider is reachable only through `OPENAI_REALTIME_URL`, which the relay honours only in local demo mode
and only for a `ws://` loopback address.

# Voice turn extension (PMP-193)

Version: `mindguard.voice-turn-safety-event/v1`, in the same module. The relay sends it on the voice socket as
`{ "type": "turn.outcome", "event": ... }`. It replaces the earlier `reply.approved` and `route` messages.

**Correlation.** `sessionId`, `turnId` (the provider's input item) and `generation` (the relay's turn counter)
identify exactly one turn. Only a provider speech event creates a turn. A completed transcript is checked only if it
belongs to the active turn.

| Outcome | `fallback` | `sessionClosed` | When |
|---|---|---|---|
| `REPLY` | `NONE` | false | The completed transcript and the generated reply passed the policy. Carries `audio` (`pcm16`, 24 kHz, base64) or, for a streamed reply, `streamed.chunks`: the number of pieces sent before it (see below). |
| `FIXED_RESOURCES` | `SHOW_REVIEWED_RESOURCES` | true | The transcript matched a reviewed input rule. No generation. |
| `BLOCKED` | `REPHRASE_OR_RESOURCES` | true | The transcript was invalid or stale, or the reply matched an output rule. The audio is discarded. For a streamed reply, pieces already sent had passed the check, and no later piece is sent. |
| `TRANSCRIPT_UNAVAILABLE` | `TEXT_OR_END` | true | `TRANSCRIPT_TIMEOUT`: the active turn's completed transcript did not arrive in time (missing, delayed, or only a transcript for another turn). `TRANSCRIPT_UNAVAILABLE`: the provider reported transcription failure. |
| `PROVIDER_UNAVAILABLE` | `TEXT_OR_END` | true | The provider failed during the turn. |

**Never treated as safe:** an incomplete, interrupted, missing, late or wrong-turn transcript. A wrong-turn
transcript is discarded, and the active turn then ends with `TRANSCRIPT_TIMEOUT`. A turn superseded by new speech,
an interrupt, mute or stop gets no outcome at all. A provider failure outside any turn stays a plain
`{ "type": "error" }` session event.

**Client.** The app plays only a `REPLY` that matches its current turn and generation. It acts on any
session-closing outcome for its session, even after a local interrupt, so a fixed-resource stop is never mistaken for
a dropped connection. `TRANSCRIPT_UNAVAILABLE` and `PROVIDER_UNAVAILABLE` end voice with their reason code, and the
app offers the text fallback (PMP-262).

## Streamed voice replies

By default the relay streams a reply so Zen starts speaking about a second sooner (`VOICE_STREAMING=false` sends
whole replies as above). Before generation, nothing changes: the completed transcript is checked first, and a
matching input rule still routes to fixed resources without any generation.

**The guarantee changes from "the whole reply is checked before any of it plays" to "every part is checked before it
plays".** Each piece of audio is sent as `{ "type": "reply.audio", "event": ... }`
(`mindguard.voice-reply-chunk/v1`, numbered from 0) only after the reply text it can contain has passed the output
rules (`CheckedAudioGate` in voice-core):

- The provider writes the reply's text slightly ahead of its audio, so audio received while the text had N characters
  voices at most those N. A piece is held until the checked text reaches N plus the longest output rule (plus a
  2-character margin), so a blocked phrase that overlaps a piece, even across pieces, is fully visible to the check
  before the piece can be heard.
- In case the text ever falls behind the audio, a piece is also held until the checked text covers what a fast
  speaker could say by its end (20 characters per second).
- Access is re-checked before the first piece (in parallel with generation) and again before the last pieces.
- When a blocked phrase appears, the relay sends nothing more, cancels the reply and sends `BLOCKED`, which closes the
  session as before. **The user may already have heard the opening of that reply; every part they heard had passed
  the check.**

Measured live with `gpt-realtime` (December 2026): text led audio by a median of about 25 characters, and the
first piece was released at about 0.75 s, against 1.3 to 2.2 s for a whole reply plus its transfer.

**Client.** The app plays pieces back to back only for its current turn and generation and in order, and ignores
any others. It acknowledges `playback.completed` only after the `REPLY` arrives, the number of pieces received equals
`streamed.chunks`, and all of them have played. An interrupted or incomplete reply is never acknowledged, so it never
enters context.

Tests: `packages/voice-core/test/streaming.test.ts`, `apps/voice-relay/test/voice-streaming.test.mjs`.

Tests: `packages/voice-core/test/safety-event.test.ts`, `apps/voice-relay/test/voice-turn-contract.test.mjs`
(real relay socket with a loopback fake provider), and `apps/mobile/src/features/ai/__tests__/liveVoice.test.ts`.
`TRANSCRIPT_TIMEOUT_MS` (default 45000) sets the transcript wait.
