import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext, useCallback, useContext, useEffect, useReducer, useRef,
  type PropsWithChildren,
} from "react";
import {
  initialRecipientsState, normalizeRecipient, parseRecipients,
  RECIPIENT_STORAGE_KEY, recipientsReducer,
  type RecipientInput, type RecipientsState, type TrustedRecipient,
} from "./recipients";
import { useSecuritySessionOptional, type SecuritySession } from "./SecuritySessionProvider";

export interface RecipientsContextValue extends RecipientsState {
  /** Resolves after the selected account/local adapter confirms saving; never grants sharing permission. */
  addRecipient(input: RecipientInput): Promise<TrustedRecipient>;
  removeRecipient(id: string): Promise<void>;
  restoreRecipients(): Promise<void>;
}
const RecipientsContext = createContext<RecipientsContextValue | null>(null);

export function RecipientsProvider({ children }: PropsWithChildren) {
  const session = useSecuritySessionOptional();
  if (session) return <LiveRecipientsProvider session={session}>{children}</LiveRecipientsProvider>;
  return <LocalRecipientsProvider>{children}</LocalRecipientsProvider>;
}
function LiveRecipientsProvider({ children, session }: PropsWithChildren<{ session: SecuritySession }>) {
  const addRecipient = async (input: RecipientInput) => {
    const contact = { ...normalizeRecipient(input), id: `contact-${Date.now()}-${Math.random().toString(36).slice(2)}` };
    const result = await session.request<TrustedRecipient>("/contacts", "POST", contact);
    await session.refresh(); return result;
  };
  return <RecipientsContext.Provider value={{ recipients: session.snapshot?.contacts ?? [], ready: !!session.snapshot,
    saving: session.busy, readError: !!session.error, writeError: false,
    addRecipient, removeRecipient: async id => {
      await session.request(`/contacts/${encodeURIComponent(id)}`, "DELETE");
      // Deletion is confirmed even if refreshing the list fails; expose the normal read retry.
      await session.refresh().catch(() => {});
    }, restoreRecipients: async () => { await session.refresh(); },
  }}>{children}</RecipientsContext.Provider>;
}
function LocalRecipientsProvider({ children }: PropsWithChildren) {
  const [state, dispatch] = useReducer(recipientsReducer, initialRecipientsState);
  const current = useRef(state);
  const alive = useRef(true);
  const tail = useRef<Promise<unknown>>(Promise.resolve());
  const commit = useCallback((action: Parameters<typeof recipientsReducer>[1]) => {
    current.current = recipientsReducer(current.current, action);
    if (alive.current) dispatch(action);
  }, []);
  // Serialize reads and writes so consecutive additions cannot overwrite one another.
  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = tail.current.catch(() => {}).then(task);
    tail.current = next;
    return next;
  }, []);
  const restoreRecipients = useCallback(() => enqueue(async () => {
    commit({ type: "loading" });
    try {
      const raw = await AsyncStorage.getItem(RECIPIENT_STORAGE_KEY);
      commit({ type: "restored", recipients: raw === null ? [] : parseRecipients(raw) });
    } catch {
      // Never reseed or overwrite unreadable saved records.
      commit({ type: "readFailed" });
    }
  }), [commit, enqueue]);

  const addRecipient = useCallback((input: RecipientInput) => {
    // Capture only permitted fields before queueing; callers may mutate their draft.
    let normalized: RecipientInput;
    try { normalized = normalizeRecipient(input); }
    catch (error) { return Promise.reject(error); }
    return enqueue(async () => {
      if (!current.current.ready)
        throw new Error("Open saved contacts successfully before adding a recipient.");
      const existing = current.current.recipients;
      let id: string;
      do { id = `recipient-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
      while (existing.some((recipient) => recipient.id === id));
      const recipient = { id, ...normalized };
      commit({ type: "saving" });
      try {
        await AsyncStorage.setItem(RECIPIENT_STORAGE_KEY, JSON.stringify({
          version: 1, recipients: [...existing, recipient],
        }));
        commit({ type: "added", recipient });
        return recipient;
      } catch {
        commit({ type: "writeFailed" });
        throw new Error("The contact could not be saved. Please try again.");
      }
    });
  }, [commit, enqueue]);

  const removeRecipient = useCallback((id: string) => enqueue(async () => {
    if (!current.current.ready) throw new Error("Open saved contacts before deleting a contact.");
    const remaining = current.current.recipients.filter(recipient => recipient.id !== id);
    commit({ type: "saving" });
    try {
      await AsyncStorage.setItem(RECIPIENT_STORAGE_KEY, JSON.stringify({ version: 1, recipients: remaining }));
      commit({ type: "removed", id });
    } catch {
      commit({ type: "writeFailed" });
      throw new Error("The contact could not be deleted. Please try again.");
    }
  }), [commit, enqueue]);

  useEffect(() => {
    alive.current = true;
    void restoreRecipients();
    return () => { alive.current = false; };
  }, [restoreRecipients]);

  return (
    <RecipientsContext.Provider value={{ ...state, addRecipient, removeRecipient, restoreRecipients }}>
      {children}
    </RecipientsContext.Provider>
  );
}

export function useRecipients(): RecipientsContextValue {
  const value = useContext(RecipientsContext);
  if (!value) throw new Error("useRecipients requires RecipientsProvider.");
  return value;
}
