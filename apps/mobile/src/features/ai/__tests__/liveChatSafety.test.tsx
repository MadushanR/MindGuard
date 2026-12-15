// PMP-189: live text chat acts only on versioned safety events from the relay.
import { useEffect as mockUseEffect } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AccessibilityInfo } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AIProvider } from "../AIProvider";
import { textDecisionEvent, textProviderFailureEvent, textReplyEvent } from "@mindguard/contracts";
import { wellnessResources } from "@mindguard/fixtures";
import { ChatConversation } from "../live/LiveChatScreen";
import { RelayError } from "../live/LiveVoiceProvider";

jest.mock("expo-router", () => ({
  router: { push: jest.fn(), replace: jest.fn(), navigate: jest.fn() },
  usePathname: () => "/chat",
  useFocusEffect: (effect: () => void | (() => void)) => mockUseEffect(effect, [effect]),
}));

const SESSION = "synthetic-session";
const ref = { sessionId: SESSION, turnId: "turn", policyVersion: "voice-capstone-v1-2026-11-15" };
type Answer = (text: string) => unknown;

function relay(answer: Answer) {
  return jest.fn(async (path: string, options: RequestInit = {}) => {
    if (path === "/chat/consent") return { allowed: true };
    if (path === "/chat/sessions") return { sessionId: SESSION, expiresAt: Date.now() + 60000 };
    if (path.endsWith("/text")) return answer(JSON.parse(String(options.body)).text);
    return undefined;
  });
}

async function renderChat(answer: Answer) {
  const requestChat = relay(answer);
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <AIProvider><ChatConversation requestChat={requestChat as never} signOut={() => {}} /></AIProvider>
    </SafeAreaProvider>,
  );
  await waitFor(() => expect(screen.getByLabelText("Message Zen")).toBeTruthy());
  const send = async (text: string) => {
    await act(async () => { fireEvent.changeText(screen.getByLabelText("Message Zen"), text); });
    await act(async () => { fireEvent.press(screen.getByText("Send")); });
  };
  return { requestChat, send };
}

beforeEach(async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  await AsyncStorage.clear();
});
afterEach(async () => { await cleanup(); jest.restoreAllMocks(); });

test("a REPLY event shows the reply and clears the draft", async () => {
  const chat = await renderChat(() => textReplyEvent(ref, "Synthetic supportive reply."));
  await chat.send("Hello Zen");
  await waitFor(() => expect(screen.getByText("Synthetic supportive reply.")).toBeTruthy());
  expect(screen.getByLabelText("Message Zen").props.value).toBe("");
});

test("a PROVIDER_UNAVAILABLE event keeps the draft and the session for a retry", async () => {
  let calls = 0;
  const chat = await renderChat(() => {
    calls++;
    if (calls === 1) throw new RelayError("SERVICE_UNAVAILABLE", textProviderFailureEvent(ref, "PROVIDER_TIMEOUT"));
    return textReplyEvent(ref, "Back again.");
  });
  await chat.send("Are you there?");
  await waitFor(() => expect(screen.getByText(/Zen is unavailable right now/)).toBeTruthy());
  expect(screen.getByLabelText("Message Zen").props.value).toBe("Are you there?");
  await act(async () => { fireEvent.press(screen.getByText("Send")); });
  await waitFor(() => expect(screen.getByText("Back again.")).toBeTruthy());
  // The retry reused the first session rather than opening a new one.
  expect(chat.requestChat.mock.calls.filter(([path]) => path === "/chat/sessions")).toHaveLength(1);
});

test("a BLOCKED event shows the not-permitted message and no generated text", async () => {
  const chat = await renderChat(() => textDecisionEvent(ref, { route: "BLOCKED", reasonCode: "OUTPUT_RULE_MATCH", policyVersion: ref.policyVersion }));
  await chat.send("Tell me something");
  await waitFor(() => expect(screen.getByText(/couldn't provide a reply/)).toBeTruthy());
});

test.each([
  ["a legacy route-only body", { route: "FIXED_RESOURCES" }],
  ["a reply for another session", textReplyEvent({ ...ref, sessionId: "other" }, "Not yours")],
  ["a reply with an inconsistent fallback", { ...textReplyEvent(ref, "Odd"), fallback: "RETRY" }],
])("%s is treated as an unusable reply", async (_name, body) => {
  const chat = await renderChat(() => body);
  await chat.send("Hello");
  await waitFor(() => expect(screen.getByText("Zen couldn't complete the reply. Try again.")).toBeTruthy());
  expect(screen.queryByText("Not yours")).toBeNull();
  expect(screen.queryByText("Odd")).toBeNull();
});

// PMP-101: the fixed-resource response shows the reviewed list inline, with no generated text.
test("a FIXED_RESOURCES event shows the reviewed resources inline and ends the conversation", async () => {
  const chat = await renderChat((text) => text === "first"
    ? textReplyEvent(ref, "Earlier synthetic reply.")
    : textDecisionEvent(ref, { route: "FIXED_RESOURCES", reasonCode: "REVIEWED_RULE_MATCH", policyVersion: ref.policyVersion }));
  await chat.send("first");
  await waitFor(() => expect(screen.getByText("Earlier synthetic reply.")).toBeTruthy());
  await chat.send("synthetic crisis message");
  await waitFor(() => expect(screen.getByText("Zen paused this conversation. Support options are below.")).toBeTruthy());
  for (const item of wellnessResources.items) expect(screen.getByText(item.title)).toBeTruthy();
  expect(screen.getByText("Call 9-8-8")).toBeTruthy();
  expect(screen.getByText("Call 9-1-1")).toBeTruthy();
  expect(screen.getByText("Open Resources")).toBeTruthy();
  expect(screen.queryByText("Earlier synthetic reply.")).toBeNull();
  expect(screen.getByLabelText("Message Zen").props.value).toBe("");
  // Phone links ask before leaving the app.
  await act(async () => { fireEvent.press(screen.getByText("Call 9-8-8")); });
  expect(screen.getByText("Open another app?")).toBeTruthy();
});
