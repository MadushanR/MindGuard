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

/* ------------------------------------------------------------------------------------------------------------
 * PMP-193: completed voice turns.
 *
 * One event answers each voice turn that reached a decision. Correlation is the session, the provider's turn
 * (input item) ID and the relay's turn generation; a client ignores an event that does not match its current
 * turn. A transcript that is missing, late or belongs to another turn is never treated as safe: a wrong-turn
 * transcript is discarded, and if the current turn's completed transcript does not arrive the turn ends with
 * TRANSCRIPT_UNAVAILABLE. Superseded turns (new speech, interrupt, mute, stop) get no event at all.
 * ---------------------------------------------------------------------------------------------------------- */
export const VOICE_SAFETY_CONTRACT = "mindguard.voice-turn-safety-event/v1" as const;
/** Base64 PCM16 limit for one approved reply, matching the client's playback limit. */
export const VOICE_AUDIO_LIMIT = 2000000;

export type VoiceTurnOutcome = "REPLY" | "FIXED_RESOURCES" | "BLOCKED" | "TRANSCRIPT_UNAVAILABLE" | "PROVIDER_UNAVAILABLE";
/** TEXT_OR_END: voice has stopped; offer the text fallback or end. */
export type VoiceTurnFallback = Exclude<TextSafetyFallback, "RETRY"> | "TEXT_OR_END";

export const VOICE_TURN_OUTCOMES = {
  REPLY: { fallback: "NONE", sessionClosed: false },
  FIXED_RESOURCES: { fallback: "SHOW_REVIEWED_RESOURCES", sessionClosed: true },
  BLOCKED: { fallback: "REPHRASE_OR_RESOURCES", sessionClosed: true },
  TRANSCRIPT_UNAVAILABLE: { fallback: "TEXT_OR_END", sessionClosed: true },
  PROVIDER_UNAVAILABLE: { fallback: "TEXT_OR_END", sessionClosed: true },
} as const satisfies Record<VoiceTurnOutcome, { fallback: VoiceTurnFallback; sessionClosed: boolean }>;

/** Reason codes for TRANSCRIPT_UNAVAILABLE. */
export const TRANSCRIPT_FAILURE_CODES = ["TRANSCRIPT_TIMEOUT", "TRANSCRIPT_UNAVAILABLE"] as const;

interface VoiceTurnEventBase<O extends VoiceTurnOutcome> {
  contract: typeof VOICE_SAFETY_CONTRACT;
  source: "voice";
  sessionId: string;
  turnId: string;
  /** The relay's turn generation; together with turnId it identifies exactly one turn. */
  generation: number;
  outcome: O;
  reasonCode: string;
  policyVersion: string;
  fallback: (typeof VOICE_TURN_OUTCOMES)[O]["fallback"];
  sessionClosed: (typeof VOICE_TURN_OUTCOMES)[O]["sessionClosed"];
}
export interface ApprovedVoiceAudio {
  format: "pcm16";
  sampleRate: 24000;
  data: string;
}
/**
 * A REPLY carries the whole approved reply as `audio`, or, when the relay streamed it, `streamed.chunks`: the number
 * of VoiceReplyChunk messages that preceded it. Exactly one of the two is present.
 */
export type VoiceReplyEvent = VoiceTurnEventBase<"REPLY"> &
  ({ audio: ApprovedVoiceAudio; streamed?: never } | { streamed: { chunks: number }; audio?: never });
export type VoiceTurnSafetyEvent =
  | VoiceReplyEvent
  | VoiceTurnEventBase<"FIXED_RESOURCES">
  | VoiceTurnEventBase<"BLOCKED">
  | VoiceTurnEventBase<"TRANSCRIPT_UNAVAILABLE">
  | VoiceTurnEventBase<"PROVIDER_UNAVAILABLE">;

export interface VoiceTurnRef extends TextTurnRef {
  generation: number;
}

function voiceEvent<O extends VoiceTurnOutcome>(ref: VoiceTurnRef, outcome: O, reasonCode: string) {
  return {
    contract: VOICE_SAFETY_CONTRACT,
    source: "voice",
    sessionId: ref.sessionId,
    turnId: ref.turnId,
    generation: ref.generation,
    outcome,
    reasonCode,
    policyVersion: ref.policyVersion,
    ...VOICE_TURN_OUTCOMES[outcome],
  } as VoiceTurnEventBase<O>;
}

export function voiceReplyEvent(ref: VoiceTurnRef, audio: string, reasonCode = "OUTPUT_ALLOWED"): VoiceReplyEvent {
  return { ...voiceEvent(ref, "REPLY", reasonCode), audio: { format: "pcm16", sampleRate: 24000, data: audio } };
}
/** The closing REPLY of a streamed reply, after `chunks` VoiceReplyChunk messages. */
export function voiceStreamedReplyEvent(ref: VoiceTurnRef, chunks: number, reasonCode = "OUTPUT_ALLOWED"): VoiceReplyEvent {
  return { ...voiceEvent(ref, "REPLY", reasonCode), streamed: { chunks } };
}
export function voiceDecisionEvent(ref: VoiceTurnRef, decision: TextSafetyDecision): VoiceTurnSafetyEvent {
  if (decision.route === "PERMITTED") throw new Error("A permitted decision needs approved audio; use voiceReplyEvent.");
  const decided = { ...ref, policyVersion: decision.policyVersion };
  return decision.route === "FIXED_RESOURCES"
    ? voiceEvent(decided, "FIXED_RESOURCES", decision.reasonCode)
    : voiceEvent(decided, "BLOCKED", decision.reasonCode);
}
export function voiceTranscriptFailureEvent(ref: VoiceTurnRef, reasonCode: (typeof TRANSCRIPT_FAILURE_CODES)[number]): VoiceTurnSafetyEvent {
  return voiceEvent(ref, "TRANSCRIPT_UNAVAILABLE", reasonCode);
}
export function voiceProviderFailureEvent(ref: VoiceTurnRef, reasonCode: string): VoiceTurnSafetyEvent {
  return voiceEvent(ref, "PROVIDER_UNAVAILABLE", /^[A-Z][A-Z0-9_]*$/.test(reasonCode) ? reasonCode : "PROVIDER_FAILURE");
}

const base64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Strict parser for voice turn events. Same rules as parseTextSafetyEvent, plus generation and audio checks. */
export function parseVoiceTurnSafetyEvent(value: unknown): VoiceTurnSafetyEvent | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.contract !== VOICE_SAFETY_CONTRACT || v.source !== "voice") return null;
  if (typeof v.outcome !== "string" || !Object.prototype.hasOwnProperty.call(VOICE_TURN_OUTCOMES, v.outcome)) return null;
  const outcome = v.outcome as VoiceTurnOutcome;
  const rule = VOICE_TURN_OUTCOMES[outcome];
  if (v.fallback !== rule.fallback || v.sessionClosed !== rule.sessionClosed) return null;
  if (!text(v.sessionId) || !text(v.turnId) || !text(v.policyVersion) || !text(v.reasonCode, 64) ||
      !/^[A-Z][A-Z0-9_]*$/.test(v.reasonCode)) return null;
  if (typeof v.generation !== "number" || !Number.isSafeInteger(v.generation) || v.generation < 1) return null;
  if (outcome === "TRANSCRIPT_UNAVAILABLE" && !(TRANSCRIPT_FAILURE_CODES as readonly string[]).includes(v.reasonCode)) return null;
  const base = {
    contract: VOICE_SAFETY_CONTRACT as typeof VOICE_SAFETY_CONTRACT, source: "voice" as const,
    sessionId: v.sessionId, turnId: v.turnId, generation: v.generation, reasonCode: v.reasonCode, policyVersion: v.policyVersion,
  };
  if (outcome === "REPLY" && "streamed" in v) {
    const streamed = v.streamed as Record<string, unknown> | undefined;
    if ("audio" in v || !streamed || typeof streamed !== "object" || typeof streamed.chunks !== "number" ||
        !Number.isSafeInteger(streamed.chunks) || streamed.chunks < 1 || streamed.chunks > VOICE_CHUNK_COUNT_LIMIT) return null;
    return { ...base, outcome, ...VOICE_TURN_OUTCOMES.REPLY, streamed: { chunks: streamed.chunks } };
  }
  if (outcome === "REPLY") {
    const a = v.audio as Record<string, unknown> | undefined;
    if (!a || typeof a !== "object" || a.format !== "pcm16" || a.sampleRate !== 24000 || typeof a.data !== "string" ||
        !a.data.length || a.data.length > VOICE_AUDIO_LIMIT || !base64.test(a.data)) return null;
    return { ...base, outcome, ...VOICE_TURN_OUTCOMES.REPLY, audio: { format: "pcm16", sampleRate: 24000, data: a.data } };
  }
  if ("audio" in v || "reply" in v) return null;
  return { ...base, outcome, ...rule } as VoiceTurnSafetyEvent;
}

/* ----------------------------------------------------------------------------------------------------------
 * Streamed voice replies.
 *
 * When the relay streams a reply, each piece of audio is released only after the reply text it can contain has
 * passed the output policy (see CheckedAudioGate in voice-core). Pieces arrive in order, numbered from 0, before
 * the turn's REPLY outcome, which states how many were sent. A client plays them back to back, ignores pieces
 * for any other turn, and treats the reply as fully heard only after the last piece has played.
 * ---------------------------------------------------------------------------------------------------------- */
export const VOICE_CHUNK_CONTRACT = "mindguard.voice-reply-chunk/v1" as const;
/** Base64 PCM16 limit for one streamed piece (about 2 s of audio). */
export const VOICE_CHUNK_LIMIT = 200000;
/** Upper bound on pieces in one reply. */
export const VOICE_CHUNK_COUNT_LIMIT = 10000;

export interface VoiceReplyChunk {
  contract: typeof VOICE_CHUNK_CONTRACT;
  sessionId: string;
  turnId: string;
  generation: number;
  /** 0 for the first piece of a reply, then 1, 2, ... */
  sequence: number;
  audio: ApprovedVoiceAudio;
}

export function voiceReplyChunk(ref: VoiceTurnRef, sequence: number, audio: string): VoiceReplyChunk {
  return {
    contract: VOICE_CHUNK_CONTRACT, sessionId: ref.sessionId, turnId: ref.turnId, generation: ref.generation,
    sequence, audio: { format: "pcm16", sampleRate: 24000, data: audio },
  };
}

export function parseVoiceReplyChunk(value: unknown): VoiceReplyChunk | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.contract !== VOICE_CHUNK_CONTRACT || !text(v.sessionId) || !text(v.turnId)) return null;
  if (typeof v.generation !== "number" || !Number.isSafeInteger(v.generation) || v.generation < 1) return null;
  if (typeof v.sequence !== "number" || !Number.isSafeInteger(v.sequence) || v.sequence < 0 ||
      v.sequence >= VOICE_CHUNK_COUNT_LIMIT) return null;
  const a = v.audio as Record<string, unknown> | undefined;
  if (!a || typeof a !== "object" || a.format !== "pcm16" || a.sampleRate !== 24000 || typeof a.data !== "string" ||
      !a.data.length || a.data.length > VOICE_CHUNK_LIMIT || a.data.length % 4 || !base64.test(a.data)) return null;
  return {
    contract: VOICE_CHUNK_CONTRACT, sessionId: v.sessionId, turnId: v.turnId, generation: v.generation,
    sequence: v.sequence, audio: { format: "pcm16", sampleRate: 24000, data: a.data },
  };
}
