from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_optional_player
from app.models import MatchScoreEntry, Player
from app.schemas import (
    CallerRankOut,
    LeaderboardEntryOut,
    LeaderboardResponse,
    ModeType,
)

router = APIRouter(prefix="/leaderboard", tags=["leaderboard"])


@router.get("", response_model=LeaderboardResponse)
def get_leaderboard(
    mode: ModeType = Query(..., description="Game mode: classic, timed, or superover"),
    period: Literal["all", "week"] = Query("all", description="Time period: all or week"),
    caller: Player | None = Depends(get_optional_player),
    db: Session = Depends(get_db),
):
    best_per_player = db.query(
        MatchScoreEntry.player_id.label("player_id"),
        func.max(MatchScoreEntry.score).label("best_score"),
    ).filter(MatchScoreEntry.mode == mode)

    if period == "week":
        cutoff = datetime.now(timezone.utc) - timedelta(days=7)
        best_per_player = best_per_player.filter(MatchScoreEntry.played_at >= cutoff)

    best_subq = best_per_player.group_by(MatchScoreEntry.player_id).subquery()

    rows = (
        db.query(
            Player.id,
            Player.nickname,
            best_subq.c.best_score,
        )
        .join(best_subq, Player.id == best_subq.c.player_id)
        .order_by(best_subq.c.best_score.desc(), Player.created_at.asc(), Player.id.asc())
        .all()
    )

    entries: list[LeaderboardEntryOut] = []
    my_rank: CallerRankOut | None = None

    for idx, (player_id, nickname, score) in enumerate(rows, start=1):
        if idx <= 20:
            entries.append(
                LeaderboardEntryOut(
                    rank=idx,
                    nickname=nickname,
                    score=score,
                )
            )
        if caller is not None and player_id == caller.id:
            my_rank = CallerRankOut(
                rank=idx,
                nickname=nickname,
                score=score,
            )

    return LeaderboardResponse(
        mode=mode,
        period=period,
        entries=entries,
        myRank=my_rank,
    )
