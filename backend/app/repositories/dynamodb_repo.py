# backend/app/repositories/dynamodb_repo.py
from __future__ import annotations

import os
import time
from typing import Any, Dict, List, Optional

MAX_STORED_MATCHES = 10
FAR_FUTURE_TS = 9_999_999_999_999  # ms, used to invert timestamps for deterministic tie-breaks


def _iso_to_epoch_ms(iso_str: str) -> int:
    from datetime import datetime, timezone

    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1000)
    except Exception:
        return int(time.time() * 1000)


def _lb_sort_key(score: int, achieved_at: str, player_id: str) -> str:
    """
    GSI1SK sorts ascending/descending as strings.
    With ScanIndexForward=False on GSI1:
      - Higher score comes first (zero-padded 6 digits).
      - Tie-break: EARLIER achieved_at comes first (larger inverted timestamp).
      - Final deterministic tie-break: player_id.
    """
    inverted_ts = max(0, FAR_FUTURE_TS - _iso_to_epoch_ms(achieved_at))
    return f"{int(score):06d}#{inverted_ts:013d}#{player_id}"


def _default_stats(player_id: str) -> Dict[str, Any]:
    return {
        "player_id": player_id,
        "schemaVersion": 1,
        "totalMatches": 0,
        "byMode": {
            "classic": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
            "timed": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
            "superover": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
        },
        "bestScore": {"classic": 0, "timed": 0, "superover": 0},
        "currentNotOutStreak": 0,
        "longestNotOutStreak": 0,
        "pickCounts": {str(i): 0 for i in range(7)},
        "sixesScored": 0,
        "foursScored": 0,
        "currentWinStreak": 0,
        "bestWinStreak": 0,
    }


class DynamoDBRepository:
    """Single-table DynamoDB repository with lazy boto3 initialization for fast Lambda cold starts."""

    def __init__(
        self,
        table_name: Optional[str] = None,
        region_name: Optional[str] = None,
        endpoint_url: Optional[str] = None,
    ) -> None:
        self.table_name = table_name or os.getenv("DYNAMODB_TABLE_NAME", "handtype-cricket")
        self.region_name = region_name or os.getenv("AWS_REGION", "ap-south-1")
        self.endpoint_url = endpoint_url or os.getenv("DYNAMODB_ENDPOINT_URL")
        self._table = None

    @property
    def table(self):
        if self._table is None:
            import boto3  # lazy import for fast cold start

            kwargs: Dict[str, Any] = {"region_name": self.region_name}
            if self.endpoint_url:
                kwargs["endpoint_url"] = self.endpoint_url
            dynamodb = boto3.resource("dynamodb", **kwargs)
            self._table = dynamodb.Table(self.table_name)
        return self._table

    # --- Players ---
    def create_player(self, player_id: str, nickname: str, token_hash: str, created_at: str) -> Dict[str, Any]:
        # Store primary player item + token lookup item
        self.table.put_item(
            Item={
                "PK": f"PLAYER#{player_id}",
                "SK": "PROFILE",
                "entity": "PLAYER",
                "player_id": player_id,
                "nickname": nickname,
                "token_hash": token_hash,
                "created_at": created_at,
            }
        )
        self.table.put_item(
            Item={
                "PK": f"TOKEN#{token_hash}",
                "SK": "LOOKUP",
                "entity": "TOKEN_LOOKUP",
                "player_id": player_id,
            }
        )
        return {
            "player_id": player_id,
            "nickname": nickname,
            "token_hash": token_hash,
            "created_at": created_at,
        }

    def get_player_by_token_hash(self, token_hash: str) -> Optional[Dict[str, Any]]:
        lookup = self.table.get_item(Key={"PK": f"TOKEN#{token_hash}", "SK": "LOOKUP"}).get("Item")
        if not lookup:
            return None
        return self.get_player_by_id(lookup["player_id"])

    def get_player_by_id(self, player_id: str) -> Optional[Dict[str, Any]]:
        item = self.table.get_item(Key={"PK": f"PLAYER#{player_id}", "SK": "PROFILE"}).get("Item")
        if not item:
            return None
        return {
            "player_id": item["player_id"],
            "nickname": item["nickname"],
            "token_hash": item["token_hash"],
            "created_at": item["created_at"],
        }

    def update_player_nickname(self, player_id: str, nickname: str) -> Optional[Dict[str, Any]]:
        from botocore.exceptions import ClientError

        try:
            res = self.table.update_item(
                Key={"PK": f"PLAYER#{player_id}", "SK": "PROFILE"},
                UpdateExpression="SET nickname = :n",
                ConditionExpression="attribute_exists(PK)",
                ExpressionAttributeValues={":n": nickname},
                ReturnValues="ALL_NEW",
            )
            item = res["Attributes"]
            return {
                "player_id": item["player_id"],
                "nickname": item["nickname"],
                "token_hash": item["token_hash"],
                "created_at": item["created_at"],
            }
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return None
            raise

    def delete_player(self, player_id: str) -> bool:
        from boto3.dynamodb.conditions import Key

        profile = self.get_player_by_id(player_id)
        if not profile:
            return False

        # Query every item under PLAYER#<player_id> (profile, matches, stats, best scores)
        resp = self.table.query(KeyConditionExpression=Key("PK").eq(f"PLAYER#{player_id}"))
        items = resp.get("Items", [])

        with self.table.batch_writer() as batch:
            for item in items:
                batch.delete_item(Key={"PK": item["PK"], "SK": item["SK"]})
            batch.delete_item(Key={"PK": f"TOKEN#{profile['token_hash']}", "SK": "LOOKUP"})

        return True

    # --- Matches ---
    def save_match(self, player_id: str, match: Dict[str, Any]) -> Dict[str, Any]:
        from boto3.dynamodb.conditions import Key
        from botocore.exceptions import ClientError

        match_id = str(match["id"])
        played_at = match.get("date") or match.get("played_at") or ""
        ts_ms = _iso_to_epoch_ms(played_at)
        sk = f"MATCH#{ts_ms:013d}#{match_id}"

        # Idempotency check via match marker item
        marker_key = {"PK": f"PLAYER#{player_id}", "SK": f"MATCHID#{match_id}"}
        try:
            self.table.put_item(
                Item={**marker_key, "entity": "MATCH_MARKER", "match_sk": sk},
                ConditionExpression="attribute_not_exists(PK)",
            )
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return {"accepted": True, "duplicate": True, "id": match_id}
            raise

        self.table.put_item(
            Item={
                "PK": f"PLAYER#{player_id}",
                "SK": sk,
                "entity": "MATCH",
                "id": match_id,
                "player_id": player_id,
                "data": match,
            }
        )

        # Enforce latest 10 matches cap
        existing = self.table.query(
            KeyConditionExpression=Key("PK").eq(f"PLAYER#{player_id}") & Key("SK").begins_with("MATCH#"),
            ScanIndexForward=False,  # newest first
        ).get("Items", [])

        if len(existing) > MAX_STORED_MATCHES:
            with self.table.batch_writer() as batch:
                for old in existing[MAX_STORED_MATCHES:]:
                    batch.delete_item(Key={"PK": old["PK"], "SK": old["SK"]})

        # Update lifetime stats item
        self._update_stats_for_match(player_id, match)

        return {"accepted": True, "duplicate": False, "id": match_id}

    def list_matches(self, player_id: str, limit: int = 10) -> List[Dict[str, Any]]:
        from boto3.dynamodb.conditions import Key

        resp = self.table.query(
            KeyConditionExpression=Key("PK").eq(f"PLAYER#{player_id}") & Key("SK").begins_with("MATCH#"),
            ScanIndexForward=False,
            Limit=min(limit, MAX_STORED_MATCHES),
        )
        return [item["data"] for item in resp.get("Items", [])]

    # --- Stats & Best Scores ---
    def get_stats(self, player_id: str) -> Dict[str, Any]:
        item = self.table.get_item(Key={"PK": f"PLAYER#{player_id}", "SK": "STATS"}).get("Item")
        if not item:
            return _default_stats(player_id)
        data = dict(item["data"])
        data.setdefault("schemaVersion", 1)
        data.setdefault("foursScored", 0)
        data.setdefault("currentNotOutStreak", 0)
        return data

    def _update_stats_for_match(self, player_id: str, match: Dict[str, Any]) -> None:
        stats = self.get_stats(player_id)
        stats["schemaVersion"] = int(stats.get("schemaVersion", 1))
        mode = match.get("mode", "classic")
        if mode == "super_over":
            mode = "superover"
        if mode not in stats["byMode"]:
            mode = "classic"

        stats["totalMatches"] = int(stats.get("totalMatches", 0)) + 1
        stats["byMode"][mode]["matches"] = int(stats["byMode"][mode].get("matches", 0)) + 1

        current_win_streak = int(stats.get("currentWinStreak", 0))
        best_win_streak = int(stats.get("bestWinStreak", 0))

        result = match.get("result")
        if result == "won":
            stats["byMode"][mode]["wins"] = int(stats["byMode"][mode].get("wins", 0)) + 1
            current_win_streak += 1
            best_win_streak = max(best_win_streak, current_win_streak)
        elif result == "lost":
            stats["byMode"][mode]["losses"] = int(stats["byMode"][mode].get("losses", 0)) + 1
            current_win_streak = 0
        elif result == "draw":
            stats["byMode"][mode]["draws"] = int(stats["byMode"][mode].get("draws", 0)) + 1
            current_win_streak = 0

        stats["currentWinStreak"] = current_win_streak
        stats["bestWinStreak"] = best_win_streak

        score = int(match.get("playerScore", 0))
        if score > int(stats["bestScore"].get(mode, 0)):
            stats["bestScore"][mode] = score

        running_not_out = int(stats.get("currentNotOutStreak", 0))
        longest_not_out = int(stats.get("longestNotOutStreak", 0))
        sixes_scored = int(stats.get("sixesScored", 0))
        fours_scored = int(stats.get("foursScored", 0))

        for ball in match.get("balls", []):
            pick = ball.get("playerPick")
            if isinstance(pick, int) and 0 <= pick <= 6:
                k = str(pick)
                stats["pickCounts"][k] = int(stats["pickCounts"].get(k, 0)) + 1
            if ball.get("role") == "batting":
                if ball.get("out"):
                    running_not_out = 0
                else:
                    running_not_out += 1
                    longest_not_out = max(longest_not_out, running_not_out)
                    runs = int(ball.get("runs", 0))
                    if runs == 6:
                        sixes_scored += 1
                    elif runs == 4:
                        fours_scored += 1

        stats["currentNotOutStreak"] = running_not_out
        stats["longestNotOutStreak"] = longest_not_out
        stats["sixesScored"] = sixes_scored
        stats["foursScored"] = fours_scored

        self.table.put_item(
            Item={
                "PK": f"PLAYER#{player_id}",
                "SK": "STATS",
                "entity": "STATS",
                "data": stats,
            }
        )

    def update_best_score(
        self,
        player_id: str,
        nickname: str,
        mode: str,
        period: str,
        score: int,
        achieved_at: str,
        week_key: Optional[str] = None,
        ttl: Optional[int] = None,
    ) -> bool:
        from botocore.exceptions import ClientError

        if mode == "super_over":
            mode = "superover"

        if period == "week":
            if not week_key:
                raise ValueError("week_key is required for weekly best scores")
            sk = f"BEST#{mode}#WEEK#{week_key}"
            gsi1pk = f"LB#{mode}#WEEK#{week_key}"
        else:
            sk = f"BEST#{mode}#ALL"
            gsi1pk = f"LB#{mode}#ALL"

        item: Dict[str, Any] = {
            "PK": f"PLAYER#{player_id}",
            "SK": sk,
            "entity": "BEST_SCORE",
            "player_id": player_id,
            "nickname": nickname,
            "mode": mode,
            "period": period,
            "score": int(score),
            "achieved_at": achieved_at,
            "GSI1PK": gsi1pk,
            "GSI1SK": _lb_sort_key(int(score), achieved_at, player_id),
        }
        if ttl is not None:
            item["ttl"] = int(ttl)

        try:
            self.table.put_item(
                Item=item,
                ConditionExpression="attribute_not_exists(score) OR score < :new_score",
                ExpressionAttributeValues={":new_score": int(score)},
            )
            return True
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise

    # --- Leaderboards ---
    def get_leaderboard(
        self,
        mode: str,
        period: str = "all",
        week_key: Optional[str] = None,
        limit: int = 20,
        player_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        from boto3.dynamodb.conditions import Key

        if mode == "super_over":
            mode = "superover"

        if period == "week":
            gsi1pk = f"LB#{mode}#WEEK#{week_key}"
        else:
            gsi1pk = f"LB#{mode}#ALL"

        # Single query on GSI1, descending so highest score + earliest tie-break comes first
        resp = self.table.query(
            IndexName="GSI1",
            KeyConditionExpression=Key("GSI1PK").eq(gsi1pk),
            ScanIndexForward=False,
            Limit=limit,
        )
        items = resp.get("Items", [])

        entries = [
            {
                "rank": idx + 1,
                "player_id": item["player_id"],
                "nickname": item["nickname"],
                "score": int(item["score"]),
                "achieved_at": item["achieved_at"],
            }
            for idx, item in enumerate(items)
        ]

        my_rank: Optional[int] = None
        if player_id:
            for e in entries:
                if e["player_id"] == player_id:
                    my_rank = e["rank"]
                    break

        return {"entries": entries, "myRank": my_rank}

    # --- Distributed Rate Limiting ---
    def check_rate_limit(self, token_hash: str, limit: int, window_seconds: int = 60) -> bool:
        from botocore.exceptions import ClientError

        now = int(time.time())
        bucket = now // window_seconds
        ttl = (bucket + 2) * window_seconds

        try:
            self.table.update_item(
                Key={"PK": f"RL#{token_hash}#{bucket}", "SK": "COUNT"},
                UpdateExpression="SET #c = if_not_exists(#c, :zero) + :one, #t = if_not_exists(#t, :ttl)",
                ConditionExpression="attribute_not_exists(#c) OR #c < :max",
                ExpressionAttributeNames={"#c": "count", "#t": "ttl"},
                ExpressionAttributeValues={":zero": 0, ":one": 1, ":max": int(limit), ":ttl": ttl},
            )
            return True
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise
