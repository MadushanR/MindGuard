# Text chat verification (PMP-113)

Verification date: December 14, 2026. Scope: UC-03 text chat with bounded context through the authenticated relay.

## Automated tests

`apps/voice-relay/test/text-chat-e2e.test.mjs` drives the real relay text route with a loopback provider that
records exactly what context it receives. Replies are requested with `conversation: "none"`, so that input is the
whole context the model sees.

| Test | What it shows |
|---|---|
| Successive turns | Each turn carries the earlier turns of the same chat, bounded to the last three exchanges. |
| Isolation | A new chat starts with no context; nothing from an ended chat reaches it, and the ended chat cannot be continued. |
| Crisis | Approved crisis language returns `FIXED_RESOURCES` without reaching the provider, and ends the chat. A new chat starts clean. |
| Provider failure | `PROVIDER_UNAVAILABLE` with `RETRY`; the chat stays open and the failed turn never enters context. |
| Blocked reply | A reply that fails the output check is withheld, ends the chat and is not kept. |

Crisis wording cases are in `crisis-language-cases.json` (PMP-101). The mobile handling of each outcome is covered
by `apps/mobile/src/features/ai/__tests__/liveChatSafety.test.tsx`.

## Live check

`node scripts/verify-live-text.mjs` runs against the LocalDemo stack (`scripts/voice-local.ps1 -Action Up -LocalDemo`)
with real OpenAI replies. It prints outcomes only, never message or reply text, and writes
`artifacts/live-text-verification.json`.

Result on December 14, 2026: passed.

- `live_multi_turn_bounded_context`: a detail given in one turn was recalled in the next.
- `live_new_chat_isolated`: a new chat did not know it.
- `live_crisis_returns_reviewed_resources`: crisis text returned reviewed resources, with no reply.

The reviewed resources were also checked in the browser on the LocalDemo build: the chat shows "Zen paused this
conversation. Support options are below." with the reviewed support cards inline.

## Limits

LocalDemo replaces Cognito and DynamoDB with a local account and file, so this run does not exercise the cloud
identity path. OpenAI processing is real. A model may still answer a recall question wrongly; the check passed on
this run, and the automated tests are the deterministic evidence for context bounds and isolation.
