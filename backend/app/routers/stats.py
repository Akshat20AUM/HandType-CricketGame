from fastapi import APIRouter, Depends

from app.dependencies import get_current_player, get_repo
from app.schemas import LifetimeStatsOut

router = APIRouter(prefix="/stats", tags=["stats"])


@router.get("/me", response_model=LifetimeStatsOut)
def get_my_stats(player=Depends(get_current_player)):
    raw = dict(get_repo().get_stats(player.id) or {})
    normalized = {
        "schemaVersion": raw.get("schemaVersion") or 1,
        "totalMatches": raw.get("totalMatches") or 0,
        "currentWinStreak": raw.get("currentWinStreak") or 0,
        "bestWinStreak": raw.get("bestWinStreak") or 0,
        "sixesScored": raw.get("sixesScored") or 0,
        "foursScored": raw.get("foursScored") or 0,
        "currentNotOutStreak": raw.get("currentNotOutStreak") or 0,
        "longestNotOutStreak": raw.get("longestNotOutStreak") or 0,
        "byMode": raw.get("byMode") or {},
        "bestScore": raw.get("bestScore") or {},
        "pickCounts": raw.get("pickCounts") or {},
    }
    return LifetimeStatsOut(**normalized)
