import { Platform } from "react-native";
import { isSendKey } from "../ui";

jest.mock("../../features/ai/AIProvider", () => ({ useAI: () => ({}) }));

const press = (key: string, extra: { shiftKey?: boolean; isComposing?: boolean } = {}) => {
  const preventDefault = jest.fn();
  const event = { nativeEvent: { key, ...extra }, preventDefault } as unknown as Parameters<typeof isSendKey>[0];
  return { sent: isSendKey(event), preventDefault };
};

describe("Enter to send", () => {
  afterEach(() => jest.restoreAllMocks());
  test("on web, Enter sends and does not add a new line", () => {
    jest.replaceProperty(Platform, "OS", "web");
    const { sent, preventDefault } = press("Enter");
    expect(sent).toBe(true);
    expect(preventDefault).toHaveBeenCalled();
  });
  test("Shift+Enter, IME composition and other keys type normally", () => {
    jest.replaceProperty(Platform, "OS", "web");
    for (const result of [press("Enter", { shiftKey: true }), press("Enter", { isComposing: true }), press("a")]) {
      expect(result.sent).toBe(false);
      expect(result.preventDefault).not.toHaveBeenCalled();
    }
  });
  test("phone keyboards keep Return for new lines", () => {
    jest.replaceProperty(Platform, "OS", "ios");
    const { sent, preventDefault } = press("Enter");
    expect(sent).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
