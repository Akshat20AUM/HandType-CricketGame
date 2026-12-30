# Deployment & CI/CD Guide — The HandType Cricket

## One-Time Setup (run once from your laptop)

1. **Create the OIDC provider and IAM roles:**
   ```bash
   cd infra
   terraform init
   terraform apply -target=aws_iam_openid_connect_provider.github \
                   -target=aws_iam_role.github_deploy \
                   -target=aws_iam_role_policy.github_deploy_policy \
                   -target=aws_iam_role.github_infra \
                   -target=aws_iam_role_policy_attachment.github_infra_poweruser