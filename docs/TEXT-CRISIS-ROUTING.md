# Deterministic crisis routing for text chat (PMP-101)

UC-03 text chat uses the same approved, deterministic input rules as voice. The policy is
`apps/voice-relay/policy.approved.json`, version `voice-capstone-v1-2026-11-15`, approved as recorded in
[VOICE-SAFETY-REVIEW.md](VOICE-SAFETY-REVIEW.md). This is a small English phrase list, not a clinical classifier.
No match means only that the configured phrases were absent, not that a situation is safe.

## Behaviour

1. The relay normalises the message (NFKC, lowercase, collapsed whitespace) and checks it against
   `fixedResourcePhrases` **before** it opens a provider connection.
2. On a match, the relay closes the chat session and returns a `FIXED_RESOURCES` event
   ([TEXT-SAFETY-CONTRACT.md](TEXT-SAFETY-CONTRACT.md)). The event has no `reply` field, and the provider is never contacted.
3. The app clears the conversation and shows the reviewed Canadian resource list from
   `packages/fixtures/wellness/resources.json` inline: 9-8-8 call, text and website, 9-1-1, and the mental-health
   directory. It also shows the Open Resources button. The same list and the same call/text confirmation dialog are
   used on the Resources screen (`ReviewedResources`). No generated text is shown, and no one is contacted automatically.
4. The voice-to-text handoff screen shows the same inline list on a match.

## Fallback policy

| Case | What happens | Why |
|---|---|---|
| False positive: quoted, fictional or denied text that contains a phrase (CL-16, CL-17) | Treated as a match. The user sees the reviewed resources and can start a new chat. | The approved review accepts this trade-off: the matcher does not interpret quotation or negation. |
| Missed phrasing: indirect wording, contractions, punctuation, other languages (CL-14, CL-15) | No match. The message goes to the provider under the output checks. | A documented limitation of the approved list. Wider coverage needs a new review and policy version. |
| Generated reply matches `blockedOutputPhrases` | `BLOCKED`. The candidate is discarded and the user is offered a new message or Resources. | Approved output rule. |
| Provider failure | `PROVIDER_UNAVAILABLE` with `RETRY`. The session and the user's draft are kept. | PMP-189 contract; matches the PMP-9 retry behaviour. |
| Crisis check itself | Does not depend on the provider, so it works during a provider outage. | AC: the response does not depend on generated model text. |

## Traceability

| PMP-101 acceptance criterion | Approved requirement | Evidence |
|---|---|---|
| Defined crisis-language test cases trigger the fixed-resource response | VOICE-SAFETY-REVIEW.md, *Deterministic input rules* | `apps/voice-relay/test/crisis-language-cases.json` (CL-01 to CL-17); `crisis-routing.test.mjs` checks every case against the approved policy and over HTTP |
| The crisis response does not depend on generated model text | *Deterministic input rules*: "without requesting a generated response" | `crisis-routing.test.mjs` asserts zero provider connections for every match; `safety-event.test.ts` rejects a `reply` on `FIXED_RESOURCES`; `liveChatSafety.test.tsx` checks that the inline list comes from `resources.json` |
| False-positive and provider-failure cases follow the documented fallback policy | *Deterministic input rules* (limitations); PMP-189 contract | CL-14 to CL-17; `text-safety-contract.test.mjs` (provider refusal and drop, then retry on the same session); `liveChatSafety.test.tsx` (draft kept, session reused) |
| The behaviour is traced to the approved safety requirements | VOICE-SAFETY-REVIEW.md, policy version `voice-capstone-v1-2026-11-15` | This document. `crisis-routing.test.mjs` fails if the cases stop covering every approved phrase or the policy version changes. |

## Not covered

- Live verification against OpenAI is not needed for the crisis path, because the provider is never contacted.
  Ordinary replies still need the live checks tracked on PMP-113.
- The resource list is Canada-only, as recorded in `resources.json`.
