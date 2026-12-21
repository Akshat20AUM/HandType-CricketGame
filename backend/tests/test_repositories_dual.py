# backend/tests/test_repositories_dual.py
import boto3
import pytest
from moto import mock_aws

from app.repositories.dynamodb_repo import DynamoDBRepository


@pytest.fixture
def ddb_repo():
    with mock_aws():
        client = boto3.client("dynamodb", region_name="ap-south-1")
        client.create_table(
            TableName="handtype-cricket-test",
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
        yield DynamoDBRepository(table_name="handtype-cricket-test", region_name="ap-south-1")


def test_conditional_best_score_only_increases(ddb_repo):
    ddb_repo.create_player("p1", "Ace", "hash1", "2026-12-20T00:00:00Z")
    assert ddb_repo.update_best_score("p1", "Ace", "timed", "all", 20, "2026-12-20T01:00:00Z") is True
    assert ddb_repo.update_best_score("p1", "Ace", "timed", "all", 15, "2026-12-20T02:00:00Z") is False
    assert ddb_repo.update_best_score("p1", "Ace", "timed", "all", 35, "2026-12-20T03:00:00Z") is True

    board = ddb_repo.get_leaderboard("timed", "all", player_id="p1")
    assert board["entries"][0]["score"] == 35
    assert board["myRank"] == 1


def test_leaderboard_deterministic_tie_break(ddb_repo):
    ddb_repo.create_player("p1", "Early", "h1", "2026-12-20T00:00:00Z")
    ddb_repo.create_player("p2", "Late", "h2", "2026-12-20T00:00:00Z")
    ddb_repo.update_best_score("p1", "Early", "classic", "all", 50, "2026-12-20T01:00:00Z")
    ddb_repo.update_best_score("p2", "Late", "classic", "all", 50, "2026-12-20T02:00:00Z")

    board = ddb_repo.get_leaderboard("classic", "all")
    assert [e["player_id"] for e in board["entries"]] == ["p1", "p2"]


def test_latest_10_matches_limit_and_idempotency(ddb_repo):
    ddb_repo.create_player("p1", "Ace", "h1", "2026-12-20T00:00:00Z")
    for i in range(12):
        match = {
            "id": f"m{i}",
            "mode": "classic",
            "result": "won",
            "playerScore": i + 1,
            "date": f"2026-12-20T00:{i:02d}:00Z",
            "balls": [],
        }
        res = ddb_repo.save_match("p1", match)
        assert res["duplicate"] is False

    # Duplicate retry
    dup = ddb_repo.save_match("p1", {"id": "m11", "mode": "classic", "date": "2026-12-20T00:11:00Z"})
    assert dup["duplicate"] is True

    matches = ddb_repo.list_matches("p1", limit=20)
    assert len(matches) == 10
    assert matches[0]["id"] == "m11"


def test_delete_player_removes_all_items(ddb_repo):
    ddb_repo.create_player("p1", "Ace", "h1", "2026-12-20T00:00:00Z")
    ddb_repo.save_match("p1", {"id": "m1", "mode": "timed", "result": "finished", "playerScore": 10, "date": "2026-12-20T01:00:00Z", "balls": []})
    ddb_repo.update_best_score("p1", "Ace", "timed", "all", 10, "2026-12-20T01:00:00Z")

    assert ddb_repo.delete_player("p1") is True
    assert ddb_repo.get_player_by_id("p1") is None
    assert ddb_repo.get_player_by_token_hash("h1") is None
    assert ddb_repo.list_matches("p1") == []


def test_distributed_rate_limit(ddb_repo):
    assert ddb_repo.check_rate_limit("tokhash", limit=2, window_seconds=60) is True
    assert ddb_repo.check_rate_limit("tokhash", limit=2, window_seconds=60) is True
    assert ddb_repo.check_rate_limit("tokhash", limit=2, window_seconds=60) is False
