/**
 * PMP-189: versioned contract for the outcome of one UC-03 text-chat turn.
 *
 * The relay produces one event per accepted text turn; the mobile app parses it before showing anything.
 * Each outcome fixes its fallback and whether the relay has closed the session, so a client never has to
 * infer the safe next step. The module is dependency-free so the relay (compiled) and the app (bundled TS,
 * re-exported through @mindguard/contracts) share one definition.
 *
 * Voice-turn extensions (turn correlation for completed transcripts) are tracked separately in PMP-193.
 */
/** Structural copy of voice-core's SafetyDecision, so this module has no imports. */
export interface TextSafetyDecision {
  route: "PERMITTED" | "FIXED_RESOURCES" | "BLOCKED";
  reasonCode: string;
  policyVersion: string;
}

export const TEXT_SAFETY_CONTRACT = "mindguard.text-safety-event/v1" as const;
export const TEXT_REPLY_LIMIT = 8000;

export type TextSafetyOutcome = "REPLY" | "FIXED_RESOURCES" | "BLOCKED" | "PROVIDER_UNAVAILABLE";
/**
 * NONE: show the reply.
 * SHOW_REVIEWED_RESOURCES: show the app's bundled, reviewed resource list. No generated text is involved.
 * REPHRASE_OR_RESOURCES: no reply was permitted; offer a new message or Resources.
 * RETRY: the AI provider failed; keep the user's draft and let them send it again.
 */
export type TextSafetyFallback = "NONE" | "SHOW_REVIEWED_RESOURCES" | "REPHRASE_OR_RESOURCES" | "RETRY";

/** The fixed fallback and session state for each outcome. Producers and parsers both enforce this table. */
export const TEXT_SAFETY_OUTCOMES = {
  REPLY: { fallback: "NONE", sessionClosed: false },
  FIXED_RESOURCES: { fallback: "SHOW_REVIEWED_RESOURCES", sessionClosed: true },
  BLOCKED: { fallback: "REPHRASE_OR_RESOURCES", sessionClosed: true },
  PROVIDER_UNAVAILABLE: { fallback: "RETRY", sessionClosed: false },
} as const satisfies Record<TextSafetyOutcome, { fallback: TextSafetyFallback; sessionClosed: boolean }>;

interface TextSafetyEventBase<O extends TextSafetyOutcome> {
  contract: typeof TEXT_SAFETY_CONTRACT;
  /** Event source. Only "text" in v1; PMP-193 adds completed voice turns. */
  source: "text";
  sessionId: string;
  turnId: string;
  outcome: O;
  /** Machine-readable reason, for example REVIEWED_RULE_MATCH or PROVIDER_TIMEOUT. Never user-facing text. */
  reasonCode: string;
  /** The approved safety policy version that made the decision. */
  policyVersion: string;
  fallback: (typeof TEXT_SAFETY_OUTCOMES)[O]["fallback"];
  sessionClosed: (typeof TEXT_SAFETY_OUTCOMES)[O]["sessionClosed"];
}
export type TextReplyEvent = TextSafetyEventBase<"REPLY"> & { reply: string };
export type TextSafetyEvent =
  | TextReplyEvent
  | TextSafetyEventBase<"FIXED_RESOURCES">
  | TextSafetyEventBase<"BLOCKED">
  | TextSafetyEventBase<"PROVIDER_UNAVAILABLE">;

export interface TextTurnRef {
  sessionId: string;
  turnId: string;
  policyVersion: string;
}

function event<O extends TextSafetyOutcome>(ref: TextTurnRef, outcome: O, reasonCode: string) {
  return {
    contract: TEXT_SAFETY_CONTRACT,
    source: "text",
    sessionId: ref.sessionId,
    turnId: ref.turnId,
    outcome,
    reasonCode,
    policyVersion: ref.policyVersion,
    ...TEXT_SAFETY_OUTCOMES[outcome],
  } as TextSafetyEventBase<O>;
}

export function textReplyEvent(ref: TextTurnRef, reply: string, reasonCode = "OUTPUT_ALLOWED"): TextReplyEvent {
  return { ...event(ref, "REPLY", reasonCode), reply };
}
/** Maps a non-permitted policy decision to its event. FIXED_RESOURCES never carries generated text. */
export function textDecisionEvent(ref: TextTurnRef, decision: TextSafetyDecision): TextSafetyEvent {
  if (decision.route === "PERMITTED") throw new Error("A permitted decision needs a reply; use textReplyEvent.");
  const decided = { ...ref, policyVersion: decision.policyVersion };
  return decision.route === "FIXED_RESOURCES"
    ? event(decided, "FIXED_RESOURCES", decision.reasonCode)
    : event(decided, "BLOCKED", decision.reasonCode);
}
export function textProviderFailureEvent(ref: TextTurnRef, reasonCode: string): TextSafetyEvent {
  return event(ref, "PROVIDER_UNAVAILABLE", reasonCode);
}

const text = (value: unknown, max = 200): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;

/**
 * Strict parser for consumers. Returns null for anything that is not a well-formed v1 event, including an
 * outcome whose fallback or session state disagrees with TEXT_SAFETY_OUTCOMES, or a reply on a non-REPLY
 * outcome. Unknown extra fields are ignored so later minor additions stay readable.
 */
export function parseTextSafetyEvent(value: unknown): TextSafetyEvent | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.contract !== TEXT_SAFETY_CONTRACT || v.source !== "text") return null;
  if (typeof v.outcome !== "string" || !Object.prototype.hasOwnProperty.call(TEXT_SAFETY_OUTCOMES, v.outcome)) return null;
  const outcome = v.outcome as TextSafetyOutcome;
  const rule = TEXT_SAFETY_OUTCOMES[outcome];
  if (v.fallback !== rule.fallback || v.sessionClosed !== rule.sessionClosed) return null;
  if (!text(v.sessionId) || !text(v.turnId) || !text(v.policyVersion) || !text(v.reasonCode, 64) ||
      !/^[A-Z][A-Z0-9_]*$/.test(v.reasonCode)) return null;
  const base = {
    contract: TEXT_SAFETY_CONTRACT as typeof TEXT_SAFETY_CONTRACT, source: "text" as const, sessionId: v.sessionId, turnId: v.turnId,
    reasonCode: v.reasonCode, policyVersion: v.policyVersion,
  };
  if (outcome === "REPLY") {
    if (!text(v.reply, TEXT_REPLY_LIMIT)) return null;
    return { ...base, outcome, ...TEXT_SAFETY_OUTCOMES.REPLY, reply: v.reply };
  }
  if ("reply" in v) return null;
  return { ...base, outcome, ...rule } as TextSafetyEvent;
}
