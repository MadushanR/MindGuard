import { useState } from "react";
import { Button, Copy, Dialog, Field, Notice } from "../../../shared/ui";
import { validContactEmail, type TrustedRecipient } from "../recipients";
import type { SecuritySession } from "../SecuritySessionProvider";

const errors: Record<string, string> = {
  EMAIL_NOT_CONFIGURED: "Email sending is not configured yet. Ask the project owner to configure the verified sending address.",
  EMAIL_SEND_REJECTED: "The email service rejected this message. Ask the project owner to check sender verification, recipient sandbox restrictions and email sending permissions before starting another email.",
  EMAIL_RATE_LIMIT: "Please wait at least 30 seconds between emails. You can send up to 10 emails per day.",
  EMAIL_OUTCOME_UNKNOWN: "We could not confirm whether this email was sent. Check with your contact before starting another email. Checking this same request will not send a duplicate.",
  CONTACT_CHANGED: "This contact's email changed. Close this message and refresh your contacts before trying again.",
  AUTH_REQUIRED: "Sign in again to email this contact.",
  ACCOUNT_CAPACITY_REACHED: "This prototype has reached its limit of 25 email attempts per account.",
};

export function ContactEmailActions({ contact, account }: { contact: TrustedRecipient; account: SecuritySession | null }) {
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState(contact.email ?? "");
  const [composing, setComposing] = useState(false);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [review, setReview] = useState<{ requestId: string; email: string; subject: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const available = !!account?.identity;
  const path = `/contacts/${encodeURIComponent(contact.id)}/email`;
  const close = () => { if (!busy) { setComposing(false); setReview(null); setSubject(""); setMessage(""); setError(null); } };
  return <>
    <Copy kind="caption">{contact.email ?? "Add an email address to email this contact."}</Copy>
    <Button label="Email Contact" accessibilityLabel={`Email Contact ${contact.name}`} disabled={!available || !contact.email || busy}
      onPress={() => { setError(null); setNotice(null); setComposing(true); }} />
    <Button label={contact.email ? "Edit email" : "Add email"} accessibilityLabel={`Edit email for ${contact.name}`} kind="text" disabled={!available || busy}
      onPress={() => { setEmail(contact.email ?? ""); setError(null); setNotice(null); setEditing(true); }} />
    {notice ? <Notice>{notice}</Notice> : null}
    {editing ? <Dialog title={`Email for ${contact.name}`} onClose={() => { if (!busy) { setEditing(false); setError(null); } }}>
      <Field label="Contact email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" maxLength={254} editable={!busy} />
      {error ? <Notice error>{error}</Notice> : null}
      <Button label="Save email" disabled={busy || !validContactEmail(email)} onPress={() => {
        if (!account || busy) return;
        setBusy(true); setError(null);
        void account.request(path, "PUT", { email: email.trim().toLowerCase() }).then(async () => {
          await account.refresh(); setEditing(false); setNotice("Contact email saved.");
        }).catch(() => setError("Could not confirm the email update. Refresh contacts to check before retrying."))
          .finally(() => setBusy(false));
      }} />
    </Dialog> : null}
    {composing ? <Dialog title={review ? "Review email" : `Email ${contact.name}`} onClose={close}>
      <Copy kind="heading">To: {review?.email ?? contact.email}</Copy>
      <Copy kind="caption">Sent through MindGuard. Replies go to your signed-in account email. Your contact does not need MindGuard.</Copy>
      {review ? <><Copy kind="heading">{review.subject}</Copy><Copy>{review.message}</Copy></> : <>
        <Field label="Subject" value={subject} onChangeText={setSubject} maxLength={160} />
        <Field label="Email message" value={message} onChangeText={setMessage} maxLength={5000} multiline />
      </>}
      {error ? <Notice error>{error}</Notice> : null}
      {review ? <Button label="Send email" kind="primary" disabled={busy} onPress={() => {
        if (!account || busy) return;
        setBusy(true); setError(null);
        void account.request<{ status: string }>(path, "POST", review).then(result => {
          if (result.status !== "accepted") throw new Error("EMAIL_OUTCOME_UNKNOWN");
          setComposing(false); setReview(null); setSubject(""); setMessage("");
          setNotice("Email accepted for sending. Inbox delivery is not confirmed.");
        }).catch((e: unknown) => setError(errors[e instanceof Error ? e.message : ""] ?? errors.EMAIL_OUTCOME_UNKNOWN))
          .finally(() => setBusy(false));
      }} /> : <Button label="Review email" kind="primary" disabled={!subject.trim() || !message.trim() || /[\r\n]/.test(subject)} onPress={() => {
        if (contact.email) setReview({ requestId: `email-${Date.now()}-${Math.random().toString(36).slice(2)}`, email: contact.email, subject: subject.trim(), message: message.trim() });
      }} />}
    </Dialog> : null}
  </>;
}
