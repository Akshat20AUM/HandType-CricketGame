from fastapi import APIRouter, Depends

from app.dependencies import get_current_player, get_repo
from app.schemas import LifetimeStatsOut

router = APIRouter(prefix="/stats", tags=["stats"])


@router.get("/me", response_model=LifetimeStatsOut)
def get_my_stats(player=Depends(get_current_player)):
    stats = get_repo().get_stats(player.id)
    return LifetimeStatsOut(**stats)
