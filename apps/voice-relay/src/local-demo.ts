import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { VoiceError, isZenVoice, type ZenVoice } from "@mindguard/voice-core";
import { processingDisclosure, type Principal } from "./access.js";
import { emptyAccount, SecurityError, type AccountDocument, type SecurityStore } from "./security.js";

type Purpose = keyof typeof processingDisclosure;
type DemoData = {
  account: AccountDocument;
  consent: Partial<Record<Purpose, string>>;
  usage: Partial<Record<Purpose, { day: string; count: number }>>;
  voice?: ZenVoice | null;
};

const owner = "local-demo";
const email = "demo@mindguard.invalid";
const sessionSeconds = 3600;

export class LocalDemo implements SecurityStore {
  private data: DemoData;
  private sessions = new Map<string, Principal>();

  constructor(private readonly filename: string) {
    this.data = existsSync(filename)
      ? JSON.parse(readFileSync(filename, "utf8"))
      : { account: emptyAccount(), consent: {}, usage: {} };
  }

  private save(data: DemoData) {
    const temporary = this.filename + ".tmp";
    try {
      writeFileSync(temporary, JSON.stringify(data), { mode: 0o600 });
      renameSync(temporary, this.filename);
    } finally {
      rmSync(temporary, { force: true });
    }
    this.data = data;
  }

  signIn(username: unknown, password: unknown) {
    if (username !== email || password !== "MindGuardDemo!2026")
      throw new VoiceError("AUTH_REQUIRED");
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= Date.now()) this.sessions.delete(token);
    }
    const token = randomUUID();
    this.sessions.set(token, { owner, email, expiresAt: Date.now() + sessionSeconds * 1000 });
    return { token, expiresIn: sessionSeconds };
  }

  async authenticate(token: string, _allowDeleting?: boolean): Promise<Principal> {
    const principal = this.sessions.get(token);
    if (!principal || principal.expiresAt <= Date.now()) throw new VoiceError("AUTH_REQUIRED");
    return principal;
  }

  async cognito(operation: string, token: string) {
    if (operation !== "GlobalSignOut") throw new SecurityError("DEMO_OPERATION_UNAVAILABLE", 403);
    this.sessions.delete(token);
  }

  async consent(id: string, purpose: Purpose = "voice") {
    return id === owner && this.data.consent[purpose] === processingDisclosure[purpose];
  }

  async setConsent(id: string, allowed: boolean, purpose: Purpose = "voice") {
    if (id !== owner) throw new VoiceError("AUTH_REQUIRED");
    const consent = { ...this.data.consent };
    if (allowed) consent[purpose] = processingDisclosure[purpose];
    else delete consent[purpose];
    this.save({ ...this.data, consent });
  }

  async voicePreference(id: string): Promise<ZenVoice | null> {
    return id === owner && isZenVoice(this.data.voice) ? this.data.voice : null;
  }

  async setVoicePreference(id: string, voice: ZenVoice | null) {
    if (id !== owner) throw new VoiceError("AUTH_REQUIRED");
    this.save({ ...this.data, voice });
  }

  async check(id: string, expiresAt: number, purpose: Purpose = "voice") {
    if (Date.now() >= expiresAt) throw new VoiceError("AUTH_EXPIRED");
    if (!(await this.consent(id, purpose))) throw new VoiceError("CONSENT_REQUIRED");
  }

  async reserveSession(id: string, limit: number, purpose: Purpose = "voice") {
    if (id !== owner) throw new VoiceError("AUTH_REQUIRED");
    const day = new Date().toISOString().slice(0, 10);
    const previous = this.data.usage[purpose];
    const count = previous?.day === day ? previous.count : 0;
    if (count >= limit) throw new VoiceError("ALLOWANCE_EXHAUSTED");
    this.save({ ...this.data, usage: { ...this.data.usage, [purpose]: { day, count: count + 1 } } });
  }

  async read(id: string) {
    if (id !== owner) throw new SecurityError("AUTH_REQUIRED", 401);
    return structuredClone(this.data.account);
  }

  async write(changes: { owner: string; before: AccountDocument; after: AccountDocument }[]) {
    const [change] = changes;
    if (changes.length !== 1 || change.owner !== owner) throw new SecurityError("DEMO_OPERATION_UNAVAILABLE", 403);
    if (change.before.rev !== this.data.account.rev) {
      const error = new Error("Concurrent demo account change");
      error.name = "ConditionalCheckFailedException";
      throw error;
    }
    if (Buffer.byteLength(JSON.stringify(change.after)) > 240000)
      throw new SecurityError("ACCOUNT_CAPACITY_REACHED", 409);
    this.save({ ...this.data, account: { ...change.after, rev: change.before.rev + 1 } });
  }

  async register(address: string, id: string) {
    if (address !== email || id !== owner) throw new SecurityError("AUTH_REQUIRED", 401);
  }

  async resolve(address: string) { return address === email ? owner : undefined; }

  async forget() { throw new SecurityError("DEMO_OPERATION_UNAVAILABLE", 403); }
}
