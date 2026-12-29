# backend/app/repositories/sqlite_repo.py
from __future__ import annotations

import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import desc, select

from app.database import SessionLocal
from app.models import Ball, LifetimeStats, Match, MatchScoreEntry, Player
from app.repositories.base import Repository

MAX_STORED_MATCHES = 10


def _parse_iso(iso_str: str) -> datetime:
    if not iso_str:
        return datetime.now(timezone.utc)
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return datetime.now(timezone.utc)


def _normalize_mode(mode: str) -> str:
    return "superover" if mode == "super_over" else mode


def _default_stats_dict(player_id: str) -> Dict[str, Any]:
    return {
        "player_id": player_id,
        "totalMatches": 0,
        "byMode": {
            "classic": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
            "timed": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
            "superover": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
        },
        "bestScore": {"classic": 0, "timed": 0, "superover": 0},
        "longestNotOutStreak": 0,
        "pickCounts": {str(i): 0 for i in range(7)},
        "sixesScored": 0,
        "foursScored": 0,
        "currentWinStreak": 0,
        "bestWinStreak": 0,
    }


def _player_to_dict(player: Player) -> Dict[str, Any]:
    return {
        "player_id": player.id,
        "nickname": player.nickname,
        "token_hash": player.token_hash,
        "created_at": player.created_at.isoformat() if player.created_at else "",
    }


def _match_to_dict(match: Match) -> Dict[str, Any]:
    return {
        "id": match.match_id,
        "schemaVersion": match.schema_version,
        "mode": match.mode,
        "result": match.result,
        "playerScore": match.player_score,
        "cpuScore": match.cpu_score,
        "target": match.target,
        "wicketsLost": match.wickets_lost,
        "ballsPlayed": match.balls_played,
        "date": match.played_at.isoformat() if match.played_at else "",
        "balls": [
            {
                "matchId": b.match_id or match.match_id,
                "ballNumber": b.ball_number,
                "innings": b.innings,
                "role": b.role,
                "playerPick": b.player_pick,
                "cpuPick": b.cpu_pick,
                "runs": b.runs,
                "out": b.out,
                "timestamp": b.timestamp,
            }
            for b in (match.balls or [])
        ],
    }

class SQLiteRepository(Repository):
    """SQLite/SQLAlchemy implementation of the Repository interface."""

    def __init__(self, session_factory=SessionLocal) -> None:
        self._session_factory = session_factory
        self._rl_lock = threading.Lock()
        self._rl_buckets: Dict[str, tuple[int, int]] = {}

    # --- Players ---
    def create_player(self, player_id: str, nickname: str, token_hash: str, created_at: str) -> Dict[str, Any]:
        with self._session_factory() as db:
            player = Player(
                id=player_id,
                nickname=nickname,
                token_hash=token_hash,
                created_at=_parse_iso(created_at),
            )
            db.add(player)
            db.commit()
            db.refresh(player)
            return _player_to_dict(player)

    def get_player_by_token_hash(self, token_hash: str) -> Optional[Dict[str, Any]]:
        with self._session_factory() as db:
            player = db.scalar(select(Player).where(Player.token_hash == token_hash))
            return _player_to_dict(player) if player else None

    def get_player_by_id(self, player_id: str) -> Optional[Dict[str, Any]]:
        with self._session_factory() as db:
            player = db.get(Player, player_id)
            return _player_to_dict(player) if player else None

    def update_player_nickname(self, player_id: str, nickname: str) -> Optional[Dict[str, Any]]:
        with self._session_factory() as db:
            player = db.get(Player, player_id)
            if not player:
                return None
            player.nickname = nickname
            db.commit()
            db.refresh(player)
            return _player_to_dict(player)

    def delete_player(self, player_id: str) -> bool:
        with self._session_factory() as db:
            player = db.get(Player, player_id)
            if not player:
                return False
            db.delete(player)  # Cascades to matches, balls, score_entries, lifetime_stats
            db.commit()
            return True

    # --- Matches ---
    def save_match(self, player_id: str, match: Dict[str, Any]) -> Dict[str, Any]:
        match_id = str(match["id"])
        played_at = _parse_iso(match.get("date") or match.get("played_at") or "")
        mode = _normalize_mode(match.get("mode", "classic"))
        result = match.get("result", "finished")
        player_score = int(match.get("playerScore", 0))

        with self._session_factory() as db:
            # Idempotency check using MatchScoreEntry
            existing_entry = db.scalar(
                select(MatchScoreEntry).where(
                    MatchScoreEntry.player_id == player_id,
                    MatchScoreEntry.match_id == match_id,
                )
            )
            if existing_entry:
                return {"accepted": True, "duplicate": True, "id": match_id}

            # Store lightweight score entry (retained even after 10-match pruning)
            db.add(
                MatchScoreEntry(
                    player_id=player_id,
                    match_id=match_id,
                    mode=mode,
                    score=player_score,
                    result=result,
                    played_at=played_at,
                )
            )

            # Store full match + balls
            match_row = Match(
                player_id=player_id,
                match_id=match_id,
                schema_version=int(match.get("schemaVersion", 1)),
                mode=mode,
                result=result,
                player_score=player_score,
                cpu_score=match.get("cpuScore"),
                target=match.get("target"),
                wickets_lost=int(match.get("wicketsLost", 0)),
                balls_played=int(match.get("ballsPlayed", len(match.get("balls", [])))),
                played_at=played_at,
            )
            for idx, b in enumerate(match.get("balls", []), start=1):
                match_row.balls.append(
                    Ball(
                        match_id=match_id,
                        ball_number=int(b.get("ballNumber", idx)),
                        innings=int(b.get("innings", 1)),
                        role=str(b.get("role", "batting")),
                        player_pick=int(b.get("playerPick", 0)),
                        cpu_pick=int(b.get("cpuPick", 0)),
                        runs=int(b.get("runs", 0)),
                        out=bool(b.get("out", False)),
                        timestamp=str(b.get("timestamp", "")),
                    )
                )
            db.add(match_row)
            db.flush()

            # Prune to latest 10 matches per player
            all_matches = db.scalars(
                select(Match)
                .where(Match.player_id == player_id)
                .order_by(desc(Match.played_at), desc(Match.id))
            ).all()
            for old_match in all_matches[MAX_STORED_MATCHES:]:
                db.delete(old_match)

            # Update lifetime stats
            self._update_stats_in_session(db, player_id, match, mode, result, player_score)
            db.commit()

        return {"accepted": True, "duplicate": False, "id": match_id}

    def list_matches(self, player_id: str, limit: int = 10) -> List[Dict[str, Any]]:
        with self._session_factory() as db:
            rows = db.scalars(
                select(Match)
                .where(Match.player_id == player_id)
                .order_by(desc(Match.played_at), desc(Match.id))
                .limit(min(limit, MAX_STORED_MATCHES))
            ).all()
            return [_match_to_dict(r) for r in rows]

    # --- Stats & Best Scores ---
    def get_stats(self, player_id: str) -> Dict[str, Any]:
        with self._session_factory() as db:
            row = db.get(LifetimeStats, player_id)
            if not row:
                return _default_stats_dict(player_id)
            return {
                "player_id": row.player_id,
                "totalMatches": row.total_matches,
                "byMode": row.by_mode,
                "bestScore": row.best_score,
                "longestNotOutStreak": row.longest_not_out_streak,
                "pickCounts": row.pick_counts,
                "sixesScored": row.sixes_scored,
                "foursScored": row.fours_scored,
                "currentWinStreak": row.current_win_streak,
                "bestWinStreak": row.best_win_streak,
            }

    def _update_stats_in_session(
        self,
        db,
        player_id: str,
        match: Dict[str, Any],
        mode: str,
        result: str,
        score: int,
    ) -> None:
        row = db.get(LifetimeStats, player_id)
        if not row:
            defaults = _default_stats_dict(player_id)
            row = LifetimeStats(
                player_id=player_id,
                total_matches=0,
                by_mode=defaults["byMode"],
                best_score=defaults["bestScore"],
                longest_not_out_streak=0,
                current_not_out_streak=0,
                pick_counts=defaults["pickCounts"],
                sixes_scored=0,
                fours_scored=0,
                current_win_streak=0,
                best_win_streak=0,
            )
            db.add(row)

        by_mode = dict(row.by_mode or {})
        best_score = dict(row.best_score or {})
        pick_counts = dict(row.pick_counts or {})

        if mode not in by_mode:
            mode = "classic"
        by_mode.setdefault(mode, {"matches": 0, "wins": 0, "losses": 0, "draws": 0})

        row.total_matches = (row.total_matches or 0) + 1
        by_mode[mode]["matches"] = int(by_mode[mode].get("matches", 0)) + 1

        current_win_streak = row.current_win_streak or 0
        best_win_streak = row.best_win_streak or 0

        if result == "won":
            by_mode[mode]["wins"] = int(by_mode[mode].get("wins", 0)) + 1
            current_win_streak += 1
            best_win_streak = max(best_win_streak, current_win_streak)
        elif result == "lost":
            by_mode[mode]["losses"] = int(by_mode[mode].get("losses", 0)) + 1
            current_win_streak = 0
        elif result == "draw":
            by_mode[mode]["draws"] = int(by_mode[mode].get("draws", 0)) + 1
            current_win_streak = 0

        row.current_win_streak = current_win_streak
        row.best_win_streak = best_win_streak

        if score > int(best_score.get(mode, 0)):
            best_score[mode] = score

        running_not_out = row.current_not_out_streak or 0
        longest_not_out = row.longest_not_out_streak or 0
        sixes_scored = row.sixes_scored or 0
        fours_scored = row.fours_scored or 0

        for b in match.get("balls", []):
            pick = b.get("playerPick")
            if isinstance(pick, int) and 0 <= pick <= 6:
                k = str(pick)
                pick_counts[k] = int(pick_counts.get(k, 0)) + 1
            if b.get("role") == "batting":
                if b.get("out"):
                    running_not_out = 0
                else:
                    running_not_out += 1
                    longest_not_out = max(longest_not_out, running_not_out)
                    runs = int(b.get("runs", 0))
                    if runs == 6:
                        sixes_scored += 1
                    elif runs == 4:
                        fours_scored += 1

        row.current_not_out_streak = running_not_out
        row.longest_not_out_streak = longest_not_out
        row.sixes_scored = sixes_scored
        row.fours_scored = fours_scored
        row.by_mode = by_mode
        row.best_score = best_score
        row.pick_counts = pick_counts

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
        mode = _normalize_mode(mode)
        with self._session_factory() as db:
            row = db.get(LifetimeStats, player_id)
            if not row:
                defaults = _default_stats_dict(player_id)
                row = LifetimeStats(
                    player_id=player_id,
                    by_mode=defaults["byMode"],
                    best_score=defaults["bestScore"],
                    pick_counts=defaults["pickCounts"],
                )
                db.add(row)

            best_score = dict(row.best_score)
            current = int(best_score.get(mode, 0))
            if int(score) <= current:
                return False

            best_score[mode] = int(score)
            row.best_score = best_score
            db.commit()
            return True

    # --- Leaderboards ---
    def get_leaderboard(
        self,
        mode: str,
        period: str = "all",
        week_key: Optional[str] = None,
        limit: int = 20,
        player_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        mode = _normalize_mode(mode)
        with self._session_factory() as db:
            stmt = select(MatchScoreEntry, Player.nickname).join(
                Player, Player.id == MatchScoreEntry.player_id
            ).where(MatchScoreEntry.mode == mode)

            if period == "week":
                cutoff = datetime.now(timezone.utc) - timedelta(days=7)
                stmt = stmt.where(MatchScoreEntry.played_at >= cutoff)

            rows = db.execute(stmt).all()

            # Keep each player's highest score, tie-break by earliest played_at
            best_by_player: Dict[str, tuple[int, datetime, str, str]] = {}
            for entry, nickname in rows:
                prev = best_by_player.get(entry.player_id)
                if prev is None or entry.score > prev[0] or (
                    entry.score == prev[0] and entry.played_at < prev[1]
                ):
                    best_by_player[entry.player_id] = (
                        entry.score,
                        entry.played_at,
                        entry.player_id,
                        nickname,
                    )

            ranked = sorted(
                best_by_player.values(),
                key=lambda x: (-x[0], x[1], x[2]),
            )

            entries = [
                {
                    "rank": idx + 1,
                    "player_id": pid,
                    "nickname": nick,
                    "score": score,
                    "achieved_at": ts.isoformat(),
                }
                for idx, (score, ts, pid, nick) in enumerate(ranked[:limit])
            ]

            my_rank: Optional[int] = None
            if player_id:
                for idx, (_score, _ts, pid, _nick) in enumerate(ranked):
                    if pid == player_id:
                        my_rank = idx + 1
                        break

            return {"entries": entries, "myRank": my_rank}

    # --- Rate Limiting (in-process for local SQLite dev) ---
    def check_rate_limit(self, token_hash: str, limit: int, window_seconds: int = 60) -> bool:
        bucket = int(time.time()) // window_seconds
        key = f"{token_hash}:{bucket}"
        with self._rl_lock:
            stored_bucket, count = self._rl_buckets.get(key, (bucket, 0))
            if stored_bucket != bucket:
                count = 0
            if count >= limit:
                return False
            self._rl_buckets[key] = (bucket, count + 1)
            return True
