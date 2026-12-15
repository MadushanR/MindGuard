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
