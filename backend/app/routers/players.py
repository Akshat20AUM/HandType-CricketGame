import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_player
from app.models import LifetimeStats, Player
from app.schemas import (
    PlayerCreateRequest,
    PlayerCreateResponse,
    PlayerResponse,
    PlayerUpdateRequest,
)
from app.security import (
    generate_default_nickname,
    generate_token,
    hash_token,
    validate_nickname,
)

router = APIRouter(prefix="/players", tags=["players"])


def _default_lifetime_stats(player_id: str) -> LifetimeStats:
    return LifetimeStats(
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


@router.post("", response_model=PlayerCreateResponse, status_code=status.HTTP_201_CREATED)
def create_player(
    payload: PlayerCreateRequest | None = None,
    db: Session = Depends(get_db),
):
    if payload and payload.nickname is not None:
        try:
            nickname = validate_nickname(payload.nickname)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc
    else:
        nickname = generate_default_nickname()

    raw_token = generate_token()
    player = Player(
        id=str(uuid.uuid4()),
        token_hash=hash_token(raw_token),
        nickname=nickname,
    )
    db.add(player)
    db.add(_default_lifetime_stats(player.id))
    db.commit()
    db.refresh(player)

    return PlayerCreateResponse(
        player_id=player.id,
        nickname=player.nickname,
        token=raw_token,
    )


@router.patch("/me", response_model=PlayerResponse)
def update_my_nickname(
    payload: PlayerUpdateRequest,
    player: Player = Depends(get_current_player),
    db: Session = Depends(get_db),
):
    try:
        nickname = validate_nickname(payload.nickname)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    player.nickname = nickname
    db.commit()
    db.refresh(player)

    return PlayerResponse(
        player_id=player.id,
        nickname=player.nickname,
        created_at=player.created_at,
    )


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
def delete_my_account(
    player: Player = Depends(get_current_player),
    db: Session = Depends(get_db),
):
    db.delete(player)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
