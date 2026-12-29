from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Query

from app.dependencies import get_optional_player, get_repo
from app.schemas import (
    CallerRankOut,
    LeaderboardEntryOut,
    LeaderboardResponse,
    ModeType,
)

router = APIRouter(prefix="/leaderboard", tags=["leaderboard"])


def _current_week_key() -> str:
    now = datetime.now(timezone.utc)
    iso_year, iso_week, _ = now.isocalendar()
    return f"{iso_year}-W{iso_week:02d}"


@router.get("", response_model=LeaderboardResponse)
def get_leaderboard(
    mode: ModeType = Query(..., description="Game mode: classic, timed, or superover"),
    period: Literal["all", "week"] = Query("all", description="Time period: all or week"),
    caller=Depends(get_optional_player),
):
    repo = get_repo()
    caller_id = getattr(caller, "id", None) if caller else None
    week_key = _current_week_key() if period == "week" else None

    result = repo.get_leaderboard(
        mode=mode,
        period=period,
        week_key=week_key,
        limit=20,
        player_id=caller_id,
    )

    entries = [
        LeaderboardEntryOut(rank=e["rank"], nickname=e["nickname"], score=e["score"])
        for e in result["entries"]
    ]

    my_rank = None
    if result.get("myRank") is not None and caller_id is not None:
        match = next((e for e in result["entries"] if e["player_id"] == caller_id), None)
        if match:
            my_rank = CallerRankOut(
                rank=match["rank"],
                nickname=match["nickname"],
                score=match["score"],
            )

    return LeaderboardResponse(
        mode=mode,
        period=period,
        entries=entries,
        myRank=my_rank,
    )
