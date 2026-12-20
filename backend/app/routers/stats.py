from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_player
from app.models import LifetimeStats, Player
from app.schemas import LifetimeStatsOut

router = APIRouter(prefix="/stats", tags=["stats"])


@router.get("/me", response_model=LifetimeStatsOut)
def get_my_stats(
    player: Player = Depends(get_current_player),
    db: Session = Depends(get_db),
):
    stats = (
        db.query(LifetimeStats)
        .filter(LifetimeStats.player_id == player.id)
        .first()
    )

    if stats is None:
        return LifetimeStatsOut(
            schemaVersion=1,
            totalMatches=0,
            currentWinStreak=0,
            bestWinStreak=0,
            sixesScored=0,
            foursScored=0,
            currentNotOutStreak=0,
            longestNotOutStreak=0,
            byMode={
                "classic": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
                "timed": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
                "superover": {"matches": 0, "wins": 0, "losses": 0, "draws": 0},
            },
            bestScore={"classic": 0, "timed": 0, "superover": 0},
            pickCounts={"0": 0, "1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "6": 0},
        )

    return LifetimeStatsOut(
        schemaVersion=stats.schema_version,
        totalMatches=stats.total_matches,
        currentWinStreak=stats.current_win_streak,
        bestWinStreak=stats.best_win_streak,
        sixesScored=stats.sixes_scored,
        foursScored=stats.fours_scored,
        currentNotOutStreak=stats.current_not_out_streak,
        longestNotOutStreak=stats.longest_not_out_streak,
        byMode=stats.by_mode,
        bestScore=stats.best_score,
        pickCounts=stats.pick_counts,
    )
