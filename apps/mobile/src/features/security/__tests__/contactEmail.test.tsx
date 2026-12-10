import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AIProvider } from "../../ai";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ContactEmailActions } from "../screens/ContactEmailActions";
import type { SecuritySession } from "../SecuritySessionProvider";

afterEach(cleanup);
const contact = { id: "friend", name: "Alex", relationship: "Friend", email: "alex@example.test" };
async function open(request: jest.Mock, email: string | undefined = contact.email) {
  const refresh = jest.fn().mockResolvedValue(undefined);
  const account = { identity: { email: "sender@example.test" }, request, refresh } as unknown as SecuritySession;
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <AIProvider><ContactEmailActions contact={{ ...contact, email }} account={account} /></AIProvider>
  </SafeAreaProvider>);
  return { refresh };
}

test("email requires review and sends only the reviewed contact and message", async () => {
  const request = jest.fn().mockResolvedValue({ status: "accepted" });
  await open(request);
  await fireEvent.press(screen.getByLabelText("Email Contact Alex"));
  await fireEvent.changeText(screen.getByLabelText("Subject"), "Hello");
  await fireEvent.changeText(screen.getByLabelText("Email message"), "Checking in");
  expect(request).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText("Review email"));
  expect(screen.getByText("To: alex@example.test")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("Send email"));
  await waitFor(() => expect(screen.getByText(/Email accepted for sending/)).toBeTruthy());
  expect(request).toHaveBeenCalledWith("/contacts/friend/email", "POST", {
    email: contact.email, subject: "Hello", message: "Checking in", requestId: expect.any(String),
  });
});

test("uncertain requests keep the exact retry ID and never display delivery success", async () => {
  const request = jest.fn().mockRejectedValue(new Error("EMAIL_OUTCOME_UNKNOWN"));
  await open(request);
  await fireEvent.press(screen.getByLabelText("Email Contact Alex"));
  await fireEvent.changeText(screen.getByLabelText("Subject"), "Hello");
  await fireEvent.changeText(screen.getByLabelText("Email message"), "Checking in");
  await fireEvent.press(screen.getByLabelText("Review email"));
  await fireEvent.press(screen.getByLabelText("Send email"));
  await waitFor(() => expect(screen.getByText(/could not confirm whether/)).toBeTruthy());
  const reviewed = request.mock.calls[0][2];
  await fireEvent.press(screen.getByLabelText("Send email"));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[1][2]).toEqual(reviewed);
  expect(screen.queryByText(/Email accepted for sending/)).toBeNull();
});

test("legacy contact can add an email without recreating the contact", async () => {
  const request = jest.fn().mockResolvedValue({});
  const { refresh } = await open(request, "");
  expect(screen.getByLabelText("Email Contact Alex").props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByLabelText("Edit email for Alex"));
  await fireEvent.changeText(screen.getByLabelText("Contact email"), " ALEX@example.test ");
  await fireEvent.press(screen.getByLabelText("Save email"));
  await waitFor(() => expect(screen.getByText("Contact email saved.")).toBeTruthy());
  expect(request).toHaveBeenCalledWith("/contacts/friend/email", "PUT", { email: contact.email });
  expect(refresh).toHaveBeenCalled();
});
