from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.dependencies import get_current_player
from app.models import Ball, LifetimeStats, Match, MatchScoreEntry, Player
from app.schemas import (
    BallRecordOut,
    MatchRecordIn,
    MatchRecordOut,
    MatchUploadResponse,
)
from app.validation import MatchValidationError, validate_match_record

router = APIRouter(prefix="/matches", tags=["matches"])

MAX_STORED_MATCHES = 10


def _ensure_lifetime_stats(db: Session, player_id: str) -> LifetimeStats:
    stats = db.query(LifetimeStats).filter(LifetimeStats.player_id == player_id).first()
    if stats is None:
        stats = LifetimeStats(
            player_id=player_id,
            schema_version=1,
            total_matches=0,
            current_win_streak=0,
            best_win_streak=0,
            sixes_scored=0,
            fours_scored=0,
            current_not_out_streak=0,
            longest_not_out_streak=0,
            by_mode={
                "classic": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
                "timed": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
                "superover": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
            },
            best_score={"classic": 0, "timed": 0, "superover": 0},
            pick_counts={"0": 0, "1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "6": 0},
        )
        db.add(stats)
        db.flush()
    return stats


def _update_lifetime_stats(stats: LifetimeStats, record: MatchRecordIn) -> None:
    stats.total_matches += 1

    # Win streak (Timed mode is solo and does not break/extend PvE win streak)
    if record.result == "won":
        stats.current_win_streak += 1
        if stats.current_win_streak > stats.best_win_streak:
            stats.best_win_streak = stats.current_win_streak
    elif record.result in ("lost", "draw"):
        stats.current_win_streak = 0

    # Deep copy JSON dicts so SQLAlchemy always detects mutations
    by_mode = {k: dict(v) for k, v in stats.by_mode.items()}
    mode_bucket = by_mode.setdefault(
        record.mode, {"matches": 0, "wins": 0, "losses": 0, "draws": 0}
    )
    mode_bucket["matches"] += 1
    if record.result == "won":
        mode_bucket["wins"] += 1
    elif record.result == "lost":
        mode_bucket["losses"] += 1
    elif record.result == "draw":
        mode_bucket["draws"] += 1
    stats.by_mode = by_mode

    best_score = dict(stats.best_score)
    if record.playerScore > best_score.get(record.mode, 0):
        best_score[record.mode] = record.playerScore
    stats.best_score = best_score

    pick_counts = dict(stats.pick_counts)
    for ball in record.balls:
        pick_key = str(ball.playerPick)
        pick_counts[pick_key] = pick_counts.get(pick_key, 0) + 1

        if ball.role == "batting":
            if ball.out:
                stats.current_not_out_streak = 0
            else:
                stats.current_not_out_streak += 1
                if stats.current_not_out_streak > stats.longest_not_out_streak:
                    stats.longest_not_out_streak = stats.current_not_out_streak
                if ball.runs == 6:
                    stats.sixes_scored += 1
                elif ball.runs == 4:
                    stats.fours_scored += 1
    stats.pick_counts = pick_counts


def _prune_old_matches(db: Session, player_id: str) -> None:
    rows = (
        db.query(Match.id)
        .filter(Match.player_id == player_id)
        .order_by(Match.played_at.desc(), Match.id.desc())
        .all()
    )
    if len(rows) > MAX_STORED_MATCHES:
        ids_to_delete = [row.id for row in rows[MAX_STORED_MATCHES:]]
        db.query(Match).filter(Match.id.in_(ids_to_delete)).delete(synchronize_session=False)


def _format_iso_utc(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


@router.post("", response_model=MatchUploadResponse, status_code=status.HTTP_201_CREATED)
def upload_match(
    payload: MatchRecordIn,
    player: Player = Depends(get_current_player),
    db: Session = Depends(get_db),
):
    # Strictly validate the match payload before any DB check/write
    try:
        played_at = validate_match_record(payload)
    except MatchValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=exc.detail,
        ) from exc

    # Idempotency check against lightweight score entries (persists even after 10-match pruning)
    existing = (
        db.query(MatchScoreEntry)
        .filter(
            MatchScoreEntry.player_id == player.id,
            MatchScoreEntry.match_id == payload.id,
        )
        .first()
    )
    if existing is not None:
        return MatchUploadResponse(
            id=payload.id,
            accepted=True,
            duplicate=True,
            mode=existing.mode,
            result=existing.result,
            playerScore=existing.score,
            cpuScore=payload.cpuScore,
            target=payload.target,
            wicketsLost=payload.wicketsLost,
            ballsPlayed=payload.ballsPlayed,
        )

    match_row = Match(
        player_id=player.id,
        match_id=payload.id,
        schema_version=payload.schemaVersion,
        mode=payload.mode,
        result=payload.result,
        player_score=payload.playerScore,
        cpu_score=payload.cpuScore,
        target=payload.target,
        wickets_lost=payload.wicketsLost,
        balls_played=payload.ballsPlayed,
        played_at=played_at,
    )
    db.add(match_row)
    db.flush()

    ball_rows = [
        Ball(
            match_row_id=match_row.id,
            match_id=b.matchId,
            ball_number=b.ballNumber,
            innings=b.innings,
            role=b.role,
            player_pick=b.playerPick,
            cpu_pick=b.cpuPick,
            runs=b.runs,
            out=b.out,
            timestamp=b.timestamp,
        )
        for b in payload.balls
    ]
    db.add_all(ball_rows)

    score_entry = MatchScoreEntry(
        player_id=player.id,
        match_id=payload.id,
        mode=payload.mode,
        score=payload.playerScore,
        result=payload.result,
        played_at=played_at,
    )
    db.add(score_entry)

    stats = _ensure_lifetime_stats(db, player.id)
    _update_lifetime_stats(stats, payload)

    db.flush()
    _prune_old_matches(db, player.id)
    db.commit()

    return MatchUploadResponse(
        id=payload.id,
        accepted=True,
        duplicate=False,
        mode=payload.mode,
        result=payload.result,
        playerScore=payload.playerScore,
        cpuScore=payload.cpuScore,
        target=payload.target,
        wicketsLost=payload.wicketsLost,
        ballsPlayed=payload.ballsPlayed,
    )


@router.get("/me", response_model=list[MatchRecordOut])
def get_my_matches(
    player: Player = Depends(get_current_player),
    db: Session = Depends(get_db),
):
    matches = (
        db.query(Match)
        .options(selectinload(Match.balls))
        .filter(Match.player_id == player.id)
        .order_by(Match.played_at.desc(), Match.id.desc())
        .limit(MAX_STORED_MATCHES)
        .all()
    )

    return [
        MatchRecordOut(
            id=m.match_id,
            schemaVersion=m.schema_version,
            mode=m.mode,
            result=m.result,
            playerScore=m.player_score,
            cpuScore=m.cpu_score,
            target=m.target,
            wicketsLost=m.wickets_lost,
            ballsPlayed=m.balls_played,
            date=_format_iso_utc(m.played_at),
            balls=[
                BallRecordOut(
                    matchId=b.match_id,
                    ballNumber=b.ball_number,
                    innings=b.innings,
                    role=b.role,
                    playerPick=b.player_pick,
                    cpuPick=b.cpu_pick,
                    runs=b.runs,
                    out=b.out,
                    timestamp=b.timestamp,
                )
                for b in m.balls
            ],
        )
        for m in matches
    ]
