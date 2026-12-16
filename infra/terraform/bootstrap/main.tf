# Bootstrap stack: run once by an AWS administrator, never by the deployer user.
# It holds what the foundation stack depends on: the remote state bucket and the
# deployer identity (a user must not be able to widen its own permissions).
terraform {
  required_version = ">= 1.12.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region              = "ca-central-1"
  profile             = var.aws_profile
  allowed_account_ids = ["950801850836"]

  default_tags {
    tags = {
      Project = "MindGuard"
    }
  }
}

variable "aws_profile" {
  type    = string
  default = "mindguard"
}

resource "aws_s3_bucket" "state" {
  bucket = "mindguard-terraform-state-950801850836"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_policy" "state_tls_only" {
  bucket = aws_s3_bucket.state.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# Read/update permissions the deployer needs for the Terraform foundation stack.
# The deployer user itself stays owned by an administrator, so it cannot widen
# its own access; this stack only attaches the extra policy to it by name.
resource "aws_iam_policy" "deployer_terraform" {
  name        = "mindguard-deployer-terraform"
  description = "Terraform state and foundation access for mindguard-deployer."
  policy      = file("${path.module}/deployer-terraform-policy.json")
}

resource "aws_iam_user_policy_attachment" "deployer_terraform" {
  user       = "mindguard-deployer"
  policy_arn = aws_iam_policy.deployer_terraform.arn
}
