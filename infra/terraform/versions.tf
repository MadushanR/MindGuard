terraform {
  required_version = ">= 1.12.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Local state until the bootstrap stack has created the state bucket.
  # Then uncomment, run `terraform init -migrate-state`, and delete the local state file.
  # backend "s3" {
  #   bucket       = "mindguard-terraform-state-950801850836"
  #   key          = "foundation/terraform.tfstate"
  #   region       = "ca-central-1"
  #   encrypt      = true
  #   use_lockfile = true
  # }
}
