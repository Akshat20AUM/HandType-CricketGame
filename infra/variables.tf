variable "aws_region" {
  description = "AWS region to deploy into"
  type        = string
  default     = "ap-south-1"
}

variable "project_name" {
  description = "Project prefix for naming AWS resources"
  type        = string
  default     = "handtype-cricket"
}

variable "environment" {
  description = "Environment name (e.g. prod, dev)"
  type        = string
  default     = "prod"
}

variable "alert_email" {
  description = "Email address for AWS Budget alerts (50%, 80%, 100%)"
  type        = string
}

variable "monthly_budget_usd" {
  description = "Monthly cost cap in USD for AWS Budget alerts"
  type        = number
  default     = 5
}

variable "lambda_zip_path" {
  description = "Path to the built Lambda deployment zip"
  type        = string
  default     = "../lambda_handtype_cricket.zip"
}
