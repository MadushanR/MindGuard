import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

export interface ContactMailer {
  send(input: { to: string; replyTo: string; subject: string; message: string }): Promise<string>;
}

export function configuredContactMailer(): ContactMailer | undefined {
  const from = process.env.CONTACT_EMAIL_FROM?.trim();
  if (!from) return undefined;
  // SES has no idempotency token for SendEmail. Never automatically retry a send.
  const client = new SESv2Client({ region: process.env.CONTACT_EMAIL_REGION || process.env.AWS_REGION, maxAttempts: 1 });
  return { async send({ to, replyTo, subject, message }) {
    const result = await client.send(new SendEmailCommand({
      FromEmailAddress: from, Destination: { ToAddresses: [to] }, ReplyToAddresses: [replyTo],
      Content: { Simple: {
        Subject: { Data: subject, Charset: "UTF-8" },
        Body: { Text: { Data: `${replyTo} sent you a message through MindGuard. You can reply directly to them.\n\n${message}`, Charset: "UTF-8" } },
      } },
    }));
    if (!result.MessageId) throw new Error("EMAIL_OUTCOME_UNKNOWN");
    return result.MessageId;
  } };
}
