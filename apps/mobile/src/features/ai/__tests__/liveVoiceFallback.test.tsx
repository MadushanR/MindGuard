import { act, cleanup, fireEvent, renderHook, screen, waitFor } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AccessibilityInfo } from "react-native";
import { router } from "expo-router";
import { AIProvider, useAI } from "../AIProvider";
import { LiveVoiceProvider, useLiveVoice } from "../live/LiveVoiceProvider";
import { ChatScreen } from "../screens/ChatScreen";
import { voiceErrorCopy } from "../live/copy";
import { route } from "../../../shared/navigation";

jest.mock("expo-router", () => ({
  router: { push: jest.fn(), replace: jest.fn(), navigate: jest.fn() },
  usePathname: () => "/chat",
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
}));
jest.mock("../../../shared/ui", () => ({ ...jest.requireActual("../../../shared/ui"), ZenOrb: () => null }));
jest.mock("../live/VoiceAudio", () => ({ VoiceAudio: class { dispose() {} } }));
jest.mock("../live/config", () => ({ voiceRelayUrl: () => "https://relay.example.invalid" }));
const mockHandoffFailure = { code: "SESSION_UNAVAILABLE" };
jest.mock("../live/VoiceSessionController", () => ({
  VoiceSessionController: class {
    constructor(_url: string, _token: string, _audio: unknown, private mockUpdate: (value: unknown) => void) {}
    async start() { this.mockUpdate({ state: "error", microphoneActive: false, error: "CONNECTION_FAILED" }); }
    stop() { this.mockUpdate({ state: "stopped", microphoneActive: false }); }
    async handoff() { throw new Error(mockHandoffFailure.code); }
  },
}));
const identity = {
  signIn: jest.fn(async () => ({ token: "synthetic-access-token", expiresAt: Date.now() + 60000 })),
  signUp: jest.fn(async () => {}), confirm: jest.fn(async () => {}), signOut: jest.fn(async () => {}),
};
function Wrapper({ children }: PropsWithChildren) {
  return <AIProvider><LiveVoiceProvider identityPort={identity}>{children}<ChatScreen /></LiveVoiceProvider></AIProvider>;
}

beforeEach(async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  await AsyncStorage.clear();
  jest.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ allowed: true }) } as Response);
});
afterEach(async () => { await cleanup(); jest.restoreAllMocks(); });

// Voice setup failure leaves no relay session; a relay or provider error rejects the transfer request.
test.each(["SESSION_UNAVAILABLE", "TEXT_HANDOFF_UNAVAILABLE"])(
  "a failed voice handoff (%s) offers a fresh text chat instead of an ended screen",
  async (code) => {
    mockHandoffFailure.code = code;
    const { result } = await renderHook(() => ({ voice: useLiveVoice(), ai: useAI() }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.ai.ready).toBe(true));
    await act(() => result.current.voice.signIn("synthetic@example.invalid", "synthetic password"));
    await act(() => result.current.voice.start());
    await act(() => result.current.voice.switchToText());

    expect(result.current.voice.handoff).toBeNull();
    expect(result.current.voice.update.microphoneActive).toBe(false);
    expect(screen.getByText(voiceErrorCopy("TEXT_HANDOFF_UNAVAILABLE"))).toBeTruthy();
    expect(screen.queryByText(/session has ended/i)).toBeNull();
    expect(screen.queryByLabelText("Message to Zen")).toBeNull();

    await fireEvent.press(screen.getByLabelText("Start a text chat"));
    expect(result.current.voice.textMode).toBe(false);
    expect(router.replace).toHaveBeenCalledWith(route(6));
    expect(screen.getByText("Chat with Zen")).toBeTruthy();
  },
);
