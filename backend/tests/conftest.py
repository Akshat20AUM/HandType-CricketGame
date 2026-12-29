import os
import boto3
import pytest


@pytest.fixture(autouse=True)
def mock_dynamodb_table(request):
    if os.getenv("STORAGE_BACKEND", "sqlite").strip().lower() != "dynamodb":
        yield
        return

    # test_repositories_dual.py manages its own mocked DynamoDB table
    if request.node.path.name == "test_repositories_dual.py":
        yield
        return

    from moto import mock_aws
    from app.dependencies import get_repo

    table_name = os.getenv("DYNAMODB_TABLE_NAME") or os.getenv("DYNAMODB_TABLE", "handtype-cricket-test")
    region = os.getenv("AWS_DEFAULT_REGION", "ap-south-1")

    get_repo.cache_clear()
    with mock_aws():
        dynamodb = boto3.resource("dynamodb", region_name=region)
        dynamodb.create_table(
            TableName=table_name,
            KeySchema=[
                {"AttributeName": "PK", "KeyType": "HASH"},
                {"AttributeName": "SK", "KeyType": "RANGE"},
            ],
            AttributeDefinitions=[
                {"AttributeName": "PK", "AttributeType": "S"},
                {"AttributeName": "SK", "AttributeType": "S"},
                {"AttributeName": "GSI1PK", "AttributeType": "S"},
                {"AttributeName": "GSI1SK", "AttributeType": "S"},
            ],
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "GSI1",
                    "KeySchema": [
                        {"AttributeName": "GSI1PK", "KeyType": "HASH"},
                        {"AttributeName": "GSI1SK", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                }
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        try:
            yield
        finally:
            get_repo.cache_clear()
