# MindGuard: AWS SES setup for contact emails

This guide is for the cloud manager configuring email delivery for the existing
MindGuard implementation. No application code changes are required for this setup.

## Configuration summary

| Setting | Value |
| --- | --- |
| AWS account | `950801850836` |
| AWS region | Canada Central: `ca-central-1` |
| Service | Amazon Simple Email Service (SES) |
| Sender address | `mindguardtest85@gmail.com` |
| Current local backend IAM user | `mindguard-deployer` |
| Required runtime permission | `ses:SendEmail` for the sender identity |

Use an AWS administrator identity to perform the setup. The backend user only
needs permission to send email, not to administer SES or IAM.

## 1. Open Amazon SES

Sign into the project AWS account and open:

https://ca-central-1.console.aws.amazon.com/ses/home?region=ca-central-1

Confirm the account is `950801850836` and the selected region is **Canada
(Central), ca-central-1**. Sender identities and sandbox status are regional;
complete all SES steps in this region.

## 2. Verify the sender address

1. In SES, open **Configuration → Identities → Create identity**. Depending on
   the console layout, this section may be called **Verified identities**.
2. Choose **Email address** as the identity type.
3. Enter `mindguardtest85@gmail.com`.
4. Choose **Create identity**.
5. Ask the mailbox owner to open the AWS verification email and click its link.
6. Return to SES and confirm that the identity status is **Verified**.

For this email-address setup, no domain purchase or DNS configuration is needed.
No Gmail password, Gmail app password, or SMTP credentials are needed. The
application uses the AWS SDK with its existing AWS credentials.

## 3. Verify test recipients while in the sandbox

For the planned small test, SES can remain in its sandbox.

Repeat step 2 for each external email address that will receive a test message.
Each recipient must open their own verification email and click the link.

Both the sender and test recipients must be verified in `ca-central-1`. A test
recipient does not need a MindGuard account or the MindGuard application.

SES sandbox limits include 200 messages per 24 hours and one message per second.
MindGuard also enforces its own lower application limits, documented in
[CONTACT-EMAIL.md](CONTACT-EMAIL.md).

Production access is not required for this verified-recipient test. Later, to
send to arbitrary unverified recipients, request production access through SES
**Account dashboard → View Get set up page → Request production access**. That
request requires AWS review and accurate information about the sending use case,
recipient consent, and bounce/complaint handling. Sender verification remains
required after approval.

## 4. Grant the backend permission to send

The current local startup uses the `mindguard` AWS profile. Earlier identity
checks identified its IAM user as `mindguard-deployer`. Confirm this is still the
backend identity before attaching the policy:

```powershell
aws sts get-caller-identity --profile mindguard
```

Using the administrator account:

1. Open **IAM → Users → mindguard-deployer → Permissions**.
2. Choose **Add permissions → Create inline policy**.
3. Select the **JSON** editor.
4. Paste this policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "ses:SendEmail",
      "Resource": "arn:aws:ses:ca-central-1:950801850836:identity/mindguardtest85@gmail.com",
      "Condition": {
        "StringEquals": {
          "ses:FromAddress": "mindguardtest85@gmail.com"
        }
      }
    }
  ]
}
```

5. Name the policy `MindGuardContactEmailSend` and create it.

The same policy is available in
[infra/contact-email-sender-policy.json](../infra/contact-email-sender-policy.json).

If the backend uses a different identity, attach the policy to that actual
identity. A future AWS-hosted backend should receive the permission through its
runtime IAM role.

The runtime policy intentionally does not grant `ses:GetAccount` or
`ses:GetEmailIdentity`. Those inspection commands may still return AccessDenied
for the backend user even when sending is permitted. Perform setup checks through
the administrator identity.

## 5. Confirm the local backend settings

The developer should confirm these values in `apps/voice-relay/.env`:

```dotenv
CONTACT_EMAIL_FROM=mindguardtest85@gmail.com
CONTACT_EMAIL_REGION=ca-central-1
```

These values have already been added in the current development workspace. They
must be configured separately in other checkouts or deployment environments.
The real `.env` file is ignored by Git.

Keep the existing AWS login and DynamoDB/Cognito configuration. The email feature
uses the existing relay and account storage; this setup requires no new Lambda,
API Gateway, database table, or changes to Cognito verification emails.

## 6. Rebuild and test through MindGuard

Start Docker Desktop with Linux containers. In PowerShell, run:

```powershell
cd C:\Users\mksin\MindGuard
aws login --profile mindguard
.\scripts\voice-local.ps1 -Action Up
```

Then:

1. Open http://localhost:8080 and sign into MindGuard.
2. Open **Trusted Contacts**.
3. Add a contact using one of the verified test recipient addresses, or add/edit
   the email address on an existing contact.
4. Click **Email Contact**.
5. Enter a subject and message, then click **Review email**.
6. Confirm the recipient and content, then click **Send email**.
7. Check the external recipient's inbox and spam folder.

The sender address should be `mindguardtest85@gmail.com`. Reply-To should be the
signed-in MindGuard user's verified account email.

An “accepted for sending” result means SES accepted the request; it does not
confirm inbox delivery. The implementation does not currently track delivery or
bounce events.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Sender or recipient is not verified | Verify the exact address in `ca-central-1`; sandbox recipients need verification too. |
| Sending permission is denied | Confirm the actual backend IAM identity has the policy and that no explicit deny overrides it. |
| Email sending is not configured | Check `CONTACT_EMAIL_FROM` in the relay environment, then rebuild/restart it. |
| AWS session has expired | Run `aws login --profile mindguard`, complete the browser login, then restart the app. |
| SES accepted the message but it is not visible | Check spam, recipient spelling, and SES suppression/bounce information using the administrator account. |
| Outcome is unknown | Check with the recipient before composing a new email. Retry the same reviewed request to avoid a duplicate send. |

## Completion checklist

- [ ] Sender identity is verified in `ca-central-1`.
- [ ] Every sandbox test recipient is verified in the same region.
- [ ] The actual backend identity has the scoped `ses:SendEmail` permission.
- [ ] The relay has the correct sender address and region settings.
- [ ] The Docker application has been rebuilt/restarted.
- [ ] One email sent from MindGuard is confirmed in the recipient's inbox or spam folder.

## AWS references

- [Creating and verifying SES identities](https://docs.aws.amazon.com/ses/latest/dg/creating-identities.html)
- [SES sandbox restrictions and production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)
- [SES SendEmail API](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html)
