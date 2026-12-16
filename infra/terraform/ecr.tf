resource "aws_ecr_repository" "voice_relay" {
  name                 = "mindguard-voice-relay"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

import {
  to = aws_ecr_repository.voice_relay
  id = "mindguard-voice-relay"
}
