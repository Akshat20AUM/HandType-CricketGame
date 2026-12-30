# Replace with your actual GitHub username/org and repository name.
variable "github_repo" {
  description = "GitHub repository in OWNER/REPO format"
  type        = string
  default     = "Akshat20AUM/HandType-CricketGame"
}

# 1. GitHub Actions OIDC Identity Provider (create once per AWS account)
resource "aws_iam_openid_connect_provider" "github" {
  url             = "https://token.actions.githubusercontent.com"
  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = ["6938fd4d98bab03faadb97b34396831e3780aea1"]
}

# 2. Deploy Role (least privilege: S3 bucket, CloudFront distribution, Lambda code update only)
resource "aws_iam_role" "github_deploy" {
  name = "${var.project_name}-${var.environment}-github-deploy"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Federated = aws_iam_openid_connect_provider.github.arn
        }
        Action = "sts:AssumeRoleWithWebIdentity"
        Condition = {
          StringEquals = {
            "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          }
          StringLike = {
            "token.actions.githubusercontent.com:sub" = [
              "repo:Akshat20AUM@241439580/HandType-CricketGame@1498924181:ref:refs/heads/main",
              "repo:Akshat20AUM@241439580/HandType-CricketGame@1498924181:environment:production"
            ]
          }
        }
      }
    ]
  })
}

resource "aws_iam_role_policy" "github_deploy_policy" {
  name = "${var.project_name}-${var.environment}-github-deploy-policy"
  role = aws_iam_role.github_deploy.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "S3SyncSite"
        Effect = "Allow"
        Action = [
          "s3:ListBucket",
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject"
        ]
        Resource = [
          aws_s3_bucket.game.arn,
          "${aws_s3_bucket.game.arn}/*"
        ]
      },
      {
        Sid      = "CloudFrontInvalidate"
        Effect   = "Allow"
        Action   = ["cloudfront:CreateInvalidation"]
        Resource = aws_cloudfront_distribution.game.arn
      },
      {
        Sid    = "LambdaUpdateCode"
        Effect = "Allow"
        Action = [
          "lambda:UpdateFunctionCode",
          "lambda:GetFunction",
          "lambda:GetFunctionConfiguration"
        ]
        Resource = aws_lambda_function.api.arn
      }
    ]
  })
}

# 3. Infra Role (used only by infra.yml in the `infrastructure` environment)
resource "aws_iam_role" "github_infra" {
  name = "${var.project_name}-${var.environment}-github-infra"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Federated = aws_iam_openid_connect_provider.github.arn
        }
        Action = "sts:AssumeRoleWithWebIdentity"
        Condition = {
          StringEquals = {
            "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          }
          StringLike = {
            "token.actions.githubusercontent.com:sub" = [
              "repo:Akshat20AUM@241439580/HandType-CricketGame@1498924181:environment:infrastructure",
              "repo:Akshat20AUM@241439580/HandType-CricketGame@1498924181:ref:refs/heads/main"
            ]
          }
        }
      }
    ]
  })
}

# Scope this further later if desired; PowerUserAccess lets Terraform manage app resources
# while IAM updates remain explicit.
resource "aws_iam_role_policy_attachment" "github_infra_poweruser" {
  role       = aws_iam_role.github_infra.name
  policy_arn = "arn:aws:iam::aws:policy/PowerUserAccess"
}

output "github_deploy_role_arn" {
  value = aws_iam_role.github_deploy.arn
}

output "github_infra_role_arn" {
  value = aws_iam_role.github_infra.arn
}