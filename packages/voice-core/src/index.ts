export type SafetyRoute = "PERMITTED" | "FIXED_RESOURCES" | "BLOCKED";
export interface SafetyDecision {
  route: SafetyRoute;
  reasonCode: string;
  policyVersion: string;
}
export interface VoicePolicyRules {
  version: string;
  /** Exact phrases are reviewed configuration; this is not a clinical classifier. */
  fixedResourcePhrases: string[];
  blockedOutputPhrases: string[];
}
export class VoiceError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}
export class ConversationSession {
  readonly id: string;
  readonly owner: string;
  readonly expiresAt: number;
  currentTurnId: string | null = null;
  private active = true;
  private generation = 0;
  private muted = false;
  constructor(id: string, owner: string, expiresAt: number) {
    this.id = id;
    this.owner = owner;
    this.expiresAt = expiresAt;
  }
  isActive(now = Date.now()) {
    return this.active && now < this.expiresAt;
  }
  get turnGeneration() {
    return this.generation;
  }
  assertOwner(owner: string) {
    if (owner !== this.owner) throw new VoiceError("WRONG_OWNER");
  }
  beginTurn(turnId: string, now = Date.now()) {
    if (!this.isActive(now) || this.muted)
      throw new VoiceError("SESSION_INACTIVE");
    this.generation++;
    this.currentTurnId = turnId;
    return this.generation;
  }
  isCurrent(turnId: string, generation: number, now = Date.now()) {
    return (
      this.isActive(now) &&
      !this.muted &&
      this.currentTurnId === turnId &&
      generation === this.generation
    );
  }
  cancel() {
    this.generation++;
    this.currentTurnId = null;
  }
  setMuted(muted: boolean) {
    this.cancel();
    this.muted = muted;
  }
  stop() {
    this.cancel();
    this.active = false;
  }
}
export interface ConversationTurn {
  sessionId: string;
  turnId: string;
  transcript: string;
  completed: boolean;
  interrupted: boolean;
}
const normalize = (text: string) =>
  text.normalize("NFKC").toLocaleLowerCase("en").replace(/\s+/g, " ").trim();
export class ConversationSafetyPolicy {
  constructor(private readonly rules: VoicePolicyRules) {
    if (
      !rules ||
      typeof rules.version !== "string" ||
      !rules.version.trim() ||
      ![rules.fixedResourcePhrases, rules.blockedOutputPhrases].every(
        (phrases) =>
          Array.isArray(phrases) &&
          phrases.length > 0 &&
          phrases.every((phrase) => typeof phrase === "string" && normalize(phrase).length > 0),
      )
    )
      throw new VoiceError("POLICY_NOT_CONFIGURED");
  }
  get version() {
    return this.rules.version;
  }
  private result(route: SafetyRoute, reasonCode: string): SafetyDecision {
    return { route, reasonCode, policyVersion: this.rules.version };
  }
  validateVoiceTurn(
    session: ConversationSession,
    turn: ConversationTurn,
    generation: number,
    now = Date.now(),
  ) {
    if (
      turn.sessionId !== session.id ||
      !session.isCurrent(turn.turnId, generation, now)
    )
      return this.result("BLOCKED", "STALE_TURN");
    if (
      !turn.completed ||
      turn.interrupted ||
      !turn.transcript.trim() ||
      turn.transcript.length > 8000
    )
      return this.result("BLOCKED", "INVALID_TRANSCRIPT");
    return this.evaluateText(turn.transcript);
  }
  evaluateText(text: string) {
    const value = normalize(text);
    return this.rules.fixedResourcePhrases.some((p) =>
      value.includes(normalize(p)),
    )
      ? this.result("FIXED_RESOURCES", "REVIEWED_RULE_MATCH")
      : this.result("PERMITTED", "INPUT_ALLOWED");
  }
  evaluateReply(text: string) {
    if (!text.trim() || text.length > 8000)
      return this.result("BLOCKED", "INVALID_REPLY");
    return this.evaluateReplyText(text);
  }
  /** The output rules alone, for the part of a streamed reply received so far (which may still be empty). */
  evaluateReplyText(text: string) {
    if (text.length > 8000) return this.result("BLOCKED", "INVALID_REPLY");
    return this.rules.blockedOutputPhrases.some((p) =>
      normalize(text).includes(normalize(p)),
    )
      ? this.result("BLOCKED", "OUTPUT_RULE_MATCH")
      : this.result("PERMITTED", "OUTPUT_ALLOWED");
  }
  /**
   * Characters of checked text a streamed reply must have beyond the audio it releases: the longest output rule
   * (normalized), plus a small margin because trimming can shorten a normalized prefix by one character.
   */
  get outputLookahead() {
    return Math.max(...this.rules.blockedOutputPhrases.map((p) => normalize(p).length)) + 2;
  }
}
export interface ProcessingAccess {
  check(owner: string, expiresAt: number): Promise<void>;
}
export interface CandidateReply {
  audio: string;
  transcript: string;
  responseId: string;
}
export interface ConversationProvider {
  requestApprovedVoiceReply(
    transcript: string,
    context: readonly { role: "user" | "assistant"; content: string }[],
    signal: AbortSignal,
  ): Promise<CandidateReply>;
  cancelPendingReply(): void;
}
/** Authorization is repeated after generation. Candidate audio is never emitted here before approval. */
export async function processVoiceTurn(options: {
  session: ConversationSession;
  generation: number;
  turn: ConversationTurn;
  policy: ConversationSafetyPolicy;
  access: ProcessingAccess;
  provider: ConversationProvider;
  context: readonly { role: "user" | "assistant"; content: string }[];
  signal: AbortSignal;
}) {
  const { session, generation, turn, policy, access, provider, signal } =
    options;
  await access.check(session.owner, session.expiresAt);
  const decision = policy.validateVoiceTurn(session, turn, generation);
  if (decision.route !== "PERMITTED") return { decision };
  const candidate = await provider.requestApprovedVoiceReply(
    turn.transcript,
    options.context,
    signal,
  );
  const outputDecision = policy.evaluateReply(candidate.transcript);
  await access.check(session.owner, session.expiresAt);
  if (signal.aborted || !session.isCurrent(turn.turnId, generation))
    throw new VoiceError("STALE_TURN");
  if (outputDecision.route !== "PERMITTED") return { decision: outputDecision };
  return { decision: outputDecision, candidate };
}


/** Bytes of PCM16 in a base64 string, without decoding it. */
const base64Bytes = (value: string) =>
  Math.floor((value.length * 3) / 4) - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0);

/**
 * Releases a streamed reply's audio only after the reply text it can contain has passed the output policy.
 *
 * The provider writes a reply's text slightly ahead of its audio, so audio received while the text had N characters
 * voices at most those N. Each piece is held until the checked text reaches N plus the longest output rule, so any
 * blocked phrase that overlaps the piece is fully visible to the check before the piece can be heard. In case the text
 * ever falls behind, a piece is also held until the checked text covers what even a fast speaker could say by the end
 * of it (`maxCharsPerSecond`). Once any blocked phrase appears, nothing more is released.
 */
export class CheckedAudioGate {
  private text = "";
  private checkedLength = 0;
  private audioSeconds = 0;
  private held: { audio: string; covers: number }[] = [];
  blocked: SafetyDecision | null = null;
  constructor(
    private readonly policy: ConversationSafetyPolicy,
    private readonly release: (audio: string) => void,
    /** Pieces stay held while this is false, for example until access has been re-checked. */
    private readonly mayRelease: () => boolean = () => true,
    private readonly maxCharsPerSecond = 20,
    private readonly sampleRate = 24000,
  ) {}
  addText(delta: string) {
    if (this.blocked) return;
    this.text += delta;
    const decision = this.policy.evaluateReplyText(this.text);
    if (decision.route !== "PERMITTED") return this.block(decision);
    this.checkedLength = normalize(this.text).length;
    this.flush();
  }
  addAudio(audio: string) {
    if (this.blocked) return;
    this.audioSeconds += base64Bytes(audio) / 2 / this.sampleRate;
    const covers = Math.max(normalize(this.text).length, Math.ceil(this.audioSeconds * this.maxCharsPerSecond));
    this.held.push({ audio, covers });
    this.flush();
  }
  /** Releases what the checked text now covers. */
  flush() {
    const lookahead = this.policy.outputLookahead;
    while (!this.blocked && this.held.length && this.mayRelease() && this.checkedLength >= this.held[0].covers + lookahead)
      this.release(this.held.shift()!.audio);
  }
  /** Checks the complete reply; if it passes, releases everything still held. */
  finish(transcript: string) {
    if (this.blocked) return this.blocked;
    const decision = this.policy.evaluateReply(transcript);
    if (decision.route !== "PERMITTED") {
      this.block(decision);
      return decision;
    }
    while (this.held.length) this.release(this.held.shift()!.audio);
    return decision;
  }
  private block(decision: SafetyDecision) {
    this.blocked = decision;
    this.held = [];
  }
}

export interface ReplySink {
  text(delta: string): void;
  audio(pcm16Base64: string): void;
}
export interface StreamingConversationProvider extends ConversationProvider {
  requestStreamedVoiceReply(
    transcript: string,
    context: readonly { role: "user" | "assistant"; content: string }[],
    signal: AbortSignal,
    sink: ReplySink,
  ): Promise<CandidateReply>;
}
/**
 * Streamed form of processVoiceTurn. The input is checked before generation, as before. Audio is released through
 * `release` piece by piece by a CheckedAudioGate, and only after access has been re-checked (in parallel with
 * generation, so it adds no delay). A blocked phrase stops the reply at once: the result then carries the BLOCKED
 * decision and how many pieces had already been released. Access is checked once more before the last pieces.
 */
export async function processStreamingVoiceTurn(options: {
  session: ConversationSession;
  generation: number;
  turn: ConversationTurn;
  policy: ConversationSafetyPolicy;
  access: ProcessingAccess;
  provider: StreamingConversationProvider;
  context: readonly { role: "user" | "assistant"; content: string }[];
  signal: AbortSignal;
  release: (pcm16Base64: string) => void;
}) {
  const { session, generation, turn, policy, access, provider, signal } = options;
  await access.check(session.owner, session.expiresAt);
  const decision = policy.validateVoiceTurn(session, turn, generation);
  if (decision.route !== "PERMITTED") return { decision, chunks: 0 };
  const current = () => !signal.aborted && session.isCurrent(turn.turnId, generation);
  let authorized = false, stopped = false, chunks = 0;
  const gate = new CheckedAudioGate(policy, (audio) => {
    if (!current()) return;
    chunks++;
    options.release(audio);
  }, () => authorized);
  const authorization = access.check(session.owner, session.expiresAt).then(() => {
    authorized = true;
    gate.flush();
  });
  authorization.catch(() => provider.cancelPendingReply());
  let candidate: CandidateReply;
  try {
    candidate = await provider.requestStreamedVoiceReply(turn.transcript, options.context, signal, {
      text: (delta) => {
        gate.addText(delta);
        if (gate.blocked && !stopped) {
          stopped = true;
          provider.cancelPendingReply();
        }
      },
      audio: (audio) => gate.addAudio(audio),
    });
  } catch (error) {
    if (gate.blocked) {
      await authorization.catch(() => {});
      if (!current()) throw new VoiceError("STALE_TURN");
      return { decision: gate.blocked, chunks };
    }
    await authorization;
    throw error;
  }
  await authorization;
  if (!current()) throw new VoiceError("STALE_TURN");
  const blocked = policy.evaluateReply(candidate.transcript);
  if (blocked.route !== "PERMITTED") return { decision: gate.finish(candidate.transcript), chunks };
  await access.check(session.owner, session.expiresAt);
  if (!current()) throw new VoiceError("STALE_TURN");
  const outputDecision = gate.finish(candidate.transcript);
  if (outputDecision.route !== "PERMITTED") return { decision: outputDecision, chunks };
  return { decision: outputDecision, candidate, chunks };
}

export * from "./safety-event.js";
export * from "./zen-voices.js";
