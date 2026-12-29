from datetime import datetime, timedelta, timezone
import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Ensure backend/ is on sys.path so `from app...` works regardless of cwd
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ["DATABASE_URL"] = "sqlite:///./test_handtype_cricket.db"
os.environ["RATE_LIMIT_PER_TOKEN_PER_MINUTE"] = "60"
os.environ["RATE_LIMIT_PER_IP_PER_MINUTE"] = "120"
os.environ["TIMED_MAX_BALLS"] = "120"
os.environ["BLOCKLIST_PATH"] = str(BACKEND_DIR / "app" / "blocklist.txt")

from app.config import settings
from app.database import Base, SessionLocal, engine
from app.dependencies import get_repo
from app.main import app
from app.middleware import rate_limiter
from app.models import Match, MatchScoreEntry, Player
from app.security import hash_token


def _is_dynamodb() -> bool:
    return os.getenv("STORAGE_BACKEND", "sqlite").strip().lower() == "dynamodb"


@pytest.fixture(autouse=True)
def reset_db_and_limits():
    if not _is_dynamodb():
        Base.metadata.drop_all(bind=engine)
        Base.metadata.create_all(bind=engine)
    rate_limiter.reset()
    yield
    if not _is_dynamodb():
        Base.metadata.drop_all(bind=engine)


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def _make_ball(match_id: str, ball_num: int, innings: int, role: str, p: int, c: int):
    is_out = p == c
    batter_pick = p if role == "batting" else c
    runs = 0 if is_out else batter_pick
    return {
        "matchId": match_id,
        "ballNumber": ball_num,
        "innings": innings,
        "role": role,
        "playerPick": p,
        "cpuPick": c,
        "runs": runs,
        "out": is_out,
        "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }


def _make_classic_win(match_id: str, date_iso: str | None = None):
    balls = [
        _make_ball(match_id, 1, 1, "batting", 6, 1),
        _make_ball(match_id, 2, 1, "batting", 4, 2),
        _make_ball(match_id, 3, 1, "batting", 3, 3),  # OUT
        _make_ball(match_id, 4, 2, "bowling", 2, 5),
        _make_ball(match_id, 5, 2, "bowling", 4, 4),  # OUT
    ]
    return {
        "id": match_id,
        "schemaVersion": 1,
        "mode": "classic",
        "result": "won",
        "playerScore": 10,
        "cpuScore": 5,
        "target": 11,
        "wicketsLost": 2,
        "ballsPlayed": len(balls),
        "date": date_iso or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "balls": balls,
    }


def _make_timed_match(match_id: str, score_runs: int = 6, date_iso: str | None = None):
    balls = [_make_ball(match_id, 1, 1, "batting", score_runs, 1)]
    return {
        "id": match_id,
        "schemaVersion": 1,
        "mode": "timed",
        "result": "finished",
        "playerScore": score_runs,
        "cpuScore": None,
        "target": None,
        "wicketsLost": 0,
        "ballsPlayed": 1,
        "date": date_iso or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "balls": balls,
    }


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_health(client: TestClient):
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_player_creation_and_token_hashing(client: TestClient):
    res = client.post("/players", json={"nickname": "Striker 07"})
    assert res.status_code == 201
    data = res.json()
    assert data["player_id"]
    assert data["nickname"] == "Striker 07"
    assert len(data["token"]) >= 32

    if _is_dynamodb():
        repo = get_repo()
        assert repo.get_player_by_id(data["player_id"]) is not None
        assert repo.get_player_by_token_hash(data["token"]) is None
        assert repo.get_player_by_token_hash(hash_token(data["token"])) is not None
    else:
        db = SessionLocal()
        try:
            player = db.query(Player).filter(Player.id == data["player_id"]).first()
            assert player is not None
            assert player.token_hash != data["token"]
            assert player.token_hash == hash_token(data["token"])
        finally:
            db.close()


def test_auth_failures(client: TestClient):
    assert client.get("/matches/me").status_code == 401
    assert client.get("/stats/me", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.patch("/players/me", json={"nickname": "ValidName"}).status_code == 401
    assert client.delete("/players/me").status_code == 401


def test_nickname_rules_and_blocklist(client: TestClient):
    token = client.post("/players").json()["token"]

    assert client.patch("/players/me", json={"nickname": "ab"}, headers=_auth(token)).status_code == 422
    assert client.patch("/players/me", json={"nickname": "a" * 17}, headers=_auth(token)).status_code == 422
    assert client.patch("/players/me", json={"nickname": "bad!name"}, headers=_auth(token)).status_code == 422
    assert client.patch("/players/me", json={"nickname": "idiot"}, headers=_auth(token)).status_code == 422

    ok = client.patch("/players/me", json={"nickname": "Akshat_01"}, headers=_auth(token))
    assert ok.status_code == 200
    assert ok.json()["nickname"] == "Akshat_01"


def test_idempotent_match_upload(client: TestClient):
    token = client.post("/players").json()["token"]
    match = _make_classic_win("match-idem-1")

    r1 = client.post("/matches", json=match, headers=_auth(token))
    assert r1.status_code == 201
    assert r1.json()["duplicate"] is False

    r2 = client.post("/matches", json=match, headers=_auth(token))
    assert r2.status_code == 201
    assert r2.json()["duplicate"] is True

    stats = client.get("/stats/me", headers=_auth(token)).json()
    assert stats["totalMatches"] == 1
    assert stats["sixesScored"] == 1
    assert stats["foursScored"] == 1

    matches = client.get("/matches/me", headers=_auth(token)).json()
    assert len(matches) == 1


def test_match_validation_rules(client: TestClient):
    token = client.post("/players").json()["token"]

    # 1. Invalid mode
    bad_mode = _make_classic_win("m-bad-mode")
    bad_mode["mode"] = "blitz"
    assert client.post("/matches", json=bad_mode, headers=_auth(token)).status_code == 422

    # 2. Out-of-range pick
    bad_pick = _make_classic_win("m-bad-pick")
    bad_pick["balls"][0]["playerPick"] = 7
    assert client.post("/matches", json=bad_pick, headers=_auth(token)).status_code == 422

    # 3. Inconsistent out flag
    bad_out = _make_classic_win("m-bad-out")
    bad_out["balls"][0]["out"] = True
    assert client.post("/matches", json=bad_out, headers=_auth(token)).status_code == 422

    # 4. Faked high score
    faked_score = _make_classic_win("m-faked-score")
    faked_score["playerScore"] = 999
    assert client.post("/matches", json=faked_score, headers=_auth(token)).status_code == 422

    # 5. Inconsistent result
    bad_result = _make_classic_win("m-bad-result")
    bad_result["result"] = "lost"
    assert client.post("/matches", json=bad_result, headers=_auth(token)).status_code == 422

    # 6. Timed mode wicket limit (> 3)
    bad_timed_wkts = {
        "id": "m-timed-wkts",
        "schemaVersion": 1,
        "mode": "timed",
        "result": "finished",
        "playerScore": 0,
        "cpuScore": None,
        "target": None,
        "wicketsLost": 4,
        "ballsPlayed": 4,
        "balls": [
            _make_ball("m-timed-wkts", i, 1, "batting", 1, 1) for i in range(1, 5)
        ],
    }
    assert client.post("/matches", json=bad_timed_wkts, headers=_auth(token)).status_code == 422

    # 7. Super Over ball limit (> 6 per innings)
    bad_so_balls = {
        "id": "m-so-balls",
        "schemaVersion": 1,
        "mode": "superover",
        "result": "won",
        "playerScore": 7,
        "cpuScore": 0,
        "target": 8,
        "wicketsLost": 0,
        "ballsPlayed": 7,
        "balls": [
            _make_ball("m-so-balls", i, 1, "batting", 1, 2) for i in range(1, 8)
        ],
    }
    assert client.post("/matches", json=bad_so_balls, headers=_auth(token)).status_code == 422


def test_ten_match_limit(client: TestClient):
    token = client.post("/players").json()["token"]
    base_time = datetime.now(timezone.utc) - timedelta(hours=2)

    for i in range(12):
        dt = (base_time + timedelta(minutes=i)).isoformat().replace("+00:00", "Z")
        match = _make_timed_match(f"timed-{i}", score_runs=6 if i % 2 == 0 else 4, date_iso=dt)
        res = client.post("/matches", json=match, headers=_auth(token))
        assert res.status_code == 201

    matches = client.get("/matches/me", headers=_auth(token)).json()
    assert len(matches) == 10
    assert matches[0]["id"] == "timed-11"
    assert matches[-1]["id"] == "timed-2"

    stats = client.get("/stats/me", headers=_auth(token)).json()
    assert stats["totalMatches"] == 12


def test_leaderboard_ordering_and_single_entry_per_player(client: TestClient):
    p1 = client.post("/players", json={"nickname": "Alpha"}).json()
    p2 = client.post("/players", json={"nickname": "Bravo"}).json()

    old_date = (datetime.now(timezone.utc) - timedelta(days=10)).isoformat().replace("+00:00", "Z")
    new_date = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    # Alpha has two scores (2 and 6) — should appear once with 6
    client.post("/matches", json=_make_timed_match("a1", score_runs=2, date_iso=new_date), headers=_auth(p1["token"]))
    client.post("/matches", json=_make_timed_match("a2", score_runs=6, date_iso=new_date), headers=_auth(p1["token"]))

    # Bravo has 4 (older than 7 days)
    client.post("/matches", json=_make_timed_match("b1", score_runs=4, date_iso=old_date), headers=_auth(p2["token"]))

    all_board = client.get("/leaderboard?mode=timed&period=all", headers=_auth(p2["token"])).json()
    assert len(all_board["entries"]) == 2
    assert all_board["entries"][0]["nickname"] == "Alpha"
    assert all_board["entries"][0]["score"] == 6
    assert all_board["entries"][1]["nickname"] == "Bravo"
    assert all_board["myRank"]["rank"] == 2

    week_board = client.get("/leaderboard?mode=timed&period=week").json()
    assert len(week_board["entries"]) == 1
    assert week_board["entries"][0]["nickname"] == "Alpha"


def test_delete_player_cascades_all_data(client: TestClient):
    player = client.post("/players", json={"nickname": "DeleteMe"}).json()
    token = player["token"]
    player_id = player["player_id"]

    client.post("/matches", json=_make_classic_win("del-match-1"), headers=_auth(token))
    assert client.delete("/players/me", headers=_auth(token)).status_code == 204
    assert client.get("/stats/me", headers=_auth(token)).status_code == 401

    if _is_dynamodb():
        repo = get_repo()
        assert repo.get_player_by_id(player_id) is None
        assert repo.list_matches(player_id) == []
    else:
        db = SessionLocal()
        try:
            assert db.query(Player).filter(Player.id == player_id).count() == 0
            assert db.query(Match).filter(Match.player_id == player_id).count() == 0
            assert db.query(MatchScoreEntry).filter(MatchScoreEntry.player_id == player_id).count() == 0
        finally:
            db.close()


def test_rate_limiting(client: TestClient, monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_per_ip_per_minute", 100)
    monkeypatch.setattr(settings, "rate_limit_per_token_per_minute", 2)

    token = client.post("/players").json()["token"]
    assert client.get("/stats/me", headers=_auth(token)).status_code == 200
    assert client.get("/stats/me", headers=_auth(token)).status_code == 200
    assert client.get("/stats/me", headers=_auth(token)).status_code == 429
