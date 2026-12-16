variable "region" {
  description = "Region of the MindGuard foundation."
  type        = string
  default     = "ca-central-1"
}

variable "account_id" {
  description = "The only AWS account this configuration may touch."
  type        = string
  default     = "950801850836"
}

variable "aws_profile" {
  description = "Local AWS CLI profile used for plan/apply."
  type        = string
  default     = "mindguard"
}

variable "existing_user_pool_id" {
  description = "Live Cognito user pool adopted from the CloudFormation stack."
  type        = string
  default     = "ca-central-1_gHPR0XqZa"
}

variable "existing_user_pool_client_id" {
  description = "Live Cognito app client adopted from the CloudFormation stack."
  type        = string
  default     = "1h724t9mf6h9jen6v3r6upq2pt"
}

variable "contact_email_sender" {
  description = "Verified SES sender for trusted-contact email. Set in terraform.tfvars."
  type        = string
}
