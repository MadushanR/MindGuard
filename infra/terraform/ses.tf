# Sender identity for trusted-contact email. It does not exist yet in ca-central-1
# (the documented console setup was never completed), so Terraform creates it.
# Applying sends a verification email to this address; sending works after the link is clicked.
resource "aws_sesv2_email_identity" "contact_sender" {
  email_identity = var.contact_email_sender
}
