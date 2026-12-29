output "cloudfront_url" {
  description = "HTTPS URL of The HandType Cricket static game"
  value       = "https://${aws_cloudfront_distribution.game.domain_name}"
}

output "api_url" {
  description = "Base URL of the HTTP API Gateway"
  value       = aws_apigatewayv2_api.http.api_endpoint
}

output "s3_bucket_name" {
  description = "Private S3 bucket name for uploading static game files"
  value       = aws_s3_bucket.game.id
}

output "dynamodb_table_name" {
  description = "DynamoDB table name"
  value       = aws_dynamodb_table.game.name
}
