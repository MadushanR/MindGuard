# MindGuard infrastructure (Terraform)

This replaces the `mindguard-voice-foundation` CloudFormation stack. Live resources
are **imported, never recreated**, so no users or data are lost.

| Folder | Run by | Holds |
| --- | --- | --- |
| `bootstrap/` | An AWS administrator, once | Remote state bucket; extra Terraform policy attached to `mindguard-deployer` |
| `.` (this folder) | `mindguard-deployer` | Cognito pool and client, DynamoDB table, ECR repository, provider secret, SES sender |

The deployer user is deliberately not managed here: a user must not be able to widen its own permissions.

## Handover order

1. **Bootstrap (administrator profile).** `cd bootstrap`, `terraform init`, `terraform apply`.
   Expected plan: 7 to add (state bucket and its protection, deployer policy and attachment).
2. **Protect the app client in CloudFormation.** `VoiceClient` has no `DeletionPolicy: Retain`.
   Add it with a stack update *before* step 4, or deleting the stack deletes the client and signs every user out.
3. **Plan the foundation (deployer profile).** `cp terraform.tfvars.example terraform.tfvars`, set the sender, then
   `terraform plan`. It must show **5 to import, 1 to add (SES sender), 0 to change, 0 to destroy**.
   Any change or destroy means the code does not match AWS yet: fix the code, never apply over it.
4. **Delete the CloudFormation stack.** Every resource now has `Retain`, so they stay. Confirm in the console.
5. **Apply.** `terraform apply` adopts the resources. The SES sender receives a verification email.
6. **Move state to S3.** Uncomment the `backend "s3"` block in `versions.tf`, run
   `terraform init -migrate-state`, then delete the local `terraform.tfstate`.
7. **Retire the CloudFormation files** (`infra/build-voice-foundation.py`, the template and its deployer policy)
   and update the docs that say the foundation stays in CloudFormation.

## Rules

- The OpenAI key is never managed here, so it never reaches the state file. Set it in Secrets Manager directly.
- `prevent_destroy` guards the user pool, client, table, repository and secret.
- State, plan files and `*.tfvars` are ignored by git; `.terraform.lock.hcl` is committed.
