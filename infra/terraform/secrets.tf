# Only the secret's container is managed here. The OpenAI key value is set outside
# Terraform so it never enters the state file; no aws_secretsmanager_secret_version.
data "aws_secretsmanager_secret" "openai_existing" {
  name = "mindguard/voice/openai"
}

resource "aws_secretsmanager_secret" "openai" {
  name        = "mindguard/voice/openai"
  description = "Set the real API key from the ignored local environment after deployment."

  lifecycle {
    prevent_destroy = true
  }
}

import {
  to = aws_secretsmanager_secret.openai
  id = data.aws_secretsmanager_secret.openai_existing.arn
}
