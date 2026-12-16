# Same values the CloudFormation stack exported, so the relay configuration does not change.
output "cognito_issuer" {
  value = "https://cognito-idp.${var.region}.amazonaws.com/${aws_cognito_user_pool.voice_users.id}"
}

output "cognito_user_pool_id" {
  value = aws_cognito_user_pool.voice_users.id
}

output "cognito_client_id" {
  value = aws_cognito_user_pool_client.voice_client.id
}

output "voice_table" {
  value = aws_dynamodb_table.voice_access.name
}

output "voice_repository_uri" {
  value = aws_ecr_repository.voice_relay.repository_url
}

output "voice_secret_arn" {
  value = aws_secretsmanager_secret.openai.arn
}
