# Email trusted contacts

Trusted Contacts now stores name, relationship and email. New contacts require an
email; existing account and local contacts remain readable without one. Signed-in
users can use Add email / Edit email on a contact card to update their own contact.
The Add Recipient screen opened from sharing still manages separate session-only
sharing destinations.

Each card also has Delete contact. Confirming removes only that owned contact;
Cancel preserves it. Deletion persists across reloads and can be retried safely.
It does not recall emails or change separate sharing access or in-app alert
permissions. The standalone local provider supports the same confirmed deletion.

Email Contact opens a subject/message composer and an exact recipient/message
review before sending. The relay resolves the contact from the signed-in owner's
records and rejects a changed address. Recipients need no MindGuard account or
in-app alert permission. This is a manually confirmed email, separate from the
existing opt-in in-app alert inbox and from Cognito verification emails.

## Configure delivery

1. In AWS SES, select `ca-central-1` and verify the sender email identity
   `mindguardtest85@gmail.com`. Its owner must follow the verification link in the
   email from AWS. No Gmail password, Gmail login, or app password is needed.
2. An AWS administrator must grant the relay's AWS identity `ses:SendEmail` for
   the verified identity. An example narrowly scoped policy is in
   `infra/contact-email-sender-policy.json`. This file is provided for review;
   the feature does not automatically change IAM or create cloud resources.
3. If SES is in its sandbox, verify each test recipient too. Sending to arbitrary
   unverified contacts requires SES production access in this same region.
4. Set these server-only values in `apps/voice-relay/.env`:

   ```dotenv
   CONTACT_EMAIL_FROM=mindguardtest85@gmail.com
   CONTACT_EMAIL_REGION=ca-central-1
   ```

5. Rebuild with `./scripts/voice-local.ps1 -Action Up`. For frontend development,
   rebuild only the relay with `-RelayOnly`, then use `npm run web`.

The verified project address is From; the sender's verified account email is
Reply-To and appears in the plain-text introduction. Subjects allow 160 characters,
messages 5,000. The message contains only what the user reviews plus that sender
introduction; no wellness records or conversation context are attached.

## Reliability and limits

An accepted response means SES accepted the message, not that it reached an inbox.
There is no delivery/bounce tracking. When SES rejects a request, the app reports
rejection; a lost response is reported as unknown. Retry uses the same request ID
and never sends again. SES SDK retries are disabled because SendEmail has no
idempotency token. Closing an unknown attempt and composing another email creates
a new request; check with the recipient first to avoid manually sending a duplicate.

Attempt reservations are stored transactionally in the existing account document;
only a hash, request ID, time, status and provider ID are retained, not subject/body.
The prototype limits each account to one new attempt per 30 seconds, 10 per rolling
24 hours and 25 attempts total, consistent with its bounded account storage.
Reservations count even if provider rejection or interruption prevents sending.
There is no background queue or automatic retry after server restart.

Local demo mode and unsigned standalone fixtures do not send email. Signed-in
contact changes remain subject to the existing account isolation and auth checks.

## Test manually

1. Sign in; open Trusted Contacts; add a name, valid email and relationship.
2. Reload/sign in again and confirm the email was persisted.
3. For an old contact, use Add email and confirm its name and relationship remain.
4. Click Email Contact, enter subject/body, review, then Send email.
5. Check the external recipient inbox (and spam folder). Check Reply addresses the
   signed-in sender. No second MindGuard session is required.
6. Invalid addresses must not save. Cancel must not send. A missing SES setting,
   blocked permission, sandbox restriction or network failure must never show
   confirmed inbox delivery. In-app alert permissions remain separate.

Automated tests use an injected mailer; they never send external emails.

References: [SES SendEmail](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html)
and [SES sending requirements](https://docs.aws.amazon.com/ses/latest/APIReference/API_SendEmail.html).
