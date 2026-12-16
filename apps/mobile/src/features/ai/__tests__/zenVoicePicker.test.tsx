// PMP-258: choose Zen's speaking voice before starting voice.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AccessibilityInfo } from "react-native";
import { ZEN_VOICES } from "@mindguard/contracts";
import { AIProvider } from "../AIProvider";
import { ZenVoicePicker } from "../live/ZenVoicePicker";

function relay(stored: string | null, failPut = false, failSample = false) {
  const state = { voice: stored };
  const requestChat = jest.fn(async (path: string, options: RequestInit = {}) => {
    const sample = path.match(/^\/voices\/([a-z]+)\/sample$/);
    if (sample) {
      if (failSample) throw new Error("VOICE_SAMPLE_UNAVAILABLE");
      return { voice: sample[1], sampleRate: 24000, audio: `audio-of-${sample[1]}` };
    }
    if (path !== "/preferences") throw new Error("UNEXPECTED");
    if (options.method === "PUT") {
      if (failPut) throw new Error("SERVICE_UNAVAILABLE");
      state.voice = JSON.parse(String(options.body)).voice;
      return { voice: state.voice, defaultVoice: "marin" };
    }
    return { voice: state.voice, defaultVoice: "marin", voices: ZEN_VOICES.map((v) => v.id) };
  });
  return { state, requestChat };
}
function fakePlayer() {
  return { prepare: jest.fn(), play: jest.fn(async () => {}), stop: jest.fn(), dispose: jest.fn() };
}
const renderPicker = async (requestChat: jest.Mock, player = fakePlayer()) => {
  await render(<AIProvider><ZenVoicePicker requestChat={requestChat as never} samplePlayer={player} /></AIProvider>);
  await waitFor(() => expect(screen.getByText(/Zen will speak with/)).toBeTruthy());
};

beforeEach(async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  await AsyncStorage.clear();
});
afterEach(async () => { await cleanup(); jest.restoreAllMocks(); });

test("shows every supported voice and marks the default when nothing is chosen", async () => {
  const { requestChat } = relay(null);
  await renderPicker(requestChat);
  for (const voice of ZEN_VOICES) expect(screen.getByLabelText(new RegExp(`^${voice.label}`))).toBeTruthy();
  expect(screen.getByText("Zen will speak with Marin (default). Your choice applies to your next voice conversation.")).toBeTruthy();
  expect(screen.getByLabelText("Marin, selected").props.accessibilityState.selected).toBe(true);
});

test("choosing a different voice saves it to the account and marks it selected", async () => {
  const r = relay("marin");
  await renderPicker(r.requestChat);
  await act(async () => { fireEvent.press(screen.getByLabelText("Cedar")); });
  await waitFor(() => expect(screen.getByLabelText("Cedar, selected")).toBeTruthy());
  expect(r.state.voice).toBe("cedar");
  expect(screen.getByText(/Zen will speak with Cedar\./)).toBeTruthy();
  expect(screen.queryByLabelText("Marin, selected")).toBeNull();
});

test("a stored choice is shown as the current selection", async () => {
  const { requestChat } = relay("sage");
  await renderPicker(requestChat);
  expect(screen.getByLabelText("Sage, selected")).toBeTruthy();
});

test("a failed save keeps the previous choice and says voice still works", async () => {
  const { requestChat } = relay("marin", true);
  await renderPicker(requestChat);
  await act(async () => { fireEvent.press(screen.getByLabelText("Echo")); });
  await waitFor(() => expect(screen.getByText(/could not be loaded or saved/)).toBeTruthy());
  expect(screen.getByLabelText("Marin, selected")).toBeTruthy();
});

test("tapping a voice plays a sample of that voice, and tapping it again replays it without refetching", async () => {
  const r = relay("marin");
  const player = fakePlayer();
  await renderPicker(r.requestChat, player);
  expect(screen.getByText("Tap a voice to hear a short sample.")).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText("Coral")); });
  await waitFor(() => expect(player.play).toHaveBeenCalledWith("audio-of-coral", 24000));
  expect(player.prepare).toHaveBeenCalled();
  await waitFor(() => expect(screen.getByLabelText("Coral, selected")).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByLabelText("Coral, selected")); });
  await waitFor(() => expect(player.play).toHaveBeenCalledTimes(2));
  expect(r.requestChat.mock.calls.filter(([path]) => path === "/voices/coral/sample")).toHaveLength(1);
  expect(r.state.voice).toBe("coral");
});

test("a sample that is playing can be stopped", async () => {
  const r = relay("marin");
  const player = fakePlayer();
  player.play.mockImplementation(() => new Promise<void>(() => {}));
  await renderPicker(r.requestChat, player);
  await act(async () => { fireEvent.press(screen.getByLabelText("Verse")); });
  await waitFor(() => expect(screen.getByText("Playing a sample of Verse…")).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByText("Stop sample")); });
  expect(player.stop).toHaveBeenCalled();
  expect(screen.queryByText("Playing a sample of Verse…")).toBeNull();
});

test("a sample that cannot load says so and still saves the choice", async () => {
  const r = relay("marin", false, true);
  await renderPicker(r.requestChat);
  await act(async () => { fireEvent.press(screen.getByLabelText("Ballad")); });
  await waitFor(() => expect(screen.getByText(/sample of Ballad could not play/)).toBeTruthy());
  await waitFor(() => expect(screen.getByLabelText("Ballad, selected")).toBeTruthy());
});
