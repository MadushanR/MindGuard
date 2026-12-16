resource "aws_dynamodb_table" "voice_access" {
  name         = "mindguard-voice-access"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  server_side_encryption {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

import {
  to = aws_dynamodb_table.voice_access
  id = "mindguard-voice-access"
}
