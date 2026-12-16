resource "aws_cognito_user_pool" "voice_users" {
  name                     = "mindguard-voice-users"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  mfa_configuration        = "OFF"

  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  password_policy {
    minimum_length                   = 12
    require_uppercase                = true
    require_lowercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 1
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_cognito_user_pool_client" "voice_client" {
  name                          = "mindguard-voice-client"
  user_pool_id                  = aws_cognito_user_pool.voice_users.id
  generate_secret               = false
  explicit_auth_flows           = ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  access_token_validity  = 15
  id_token_validity      = 15
  refresh_token_validity = 1

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }

  # Replacing the client would change its ID and sign every user out.
  lifecycle {
    prevent_destroy = true
  }
}

import {
  to = aws_cognito_user_pool.voice_users
  id = var.existing_user_pool_id
}

import {
  to = aws_cognito_user_pool_client.voice_client
  id = "${var.existing_user_pool_id}/${var.existing_user_pool_client_id}"
}
