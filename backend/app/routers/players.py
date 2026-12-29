from datetime import datetime, timezone
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status

from app.dependencies import get_current_player, get_repo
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


@router.post("", response_model=PlayerCreateResponse, status_code=status.HTTP_201_CREATED)
def create_player(payload: PlayerCreateRequest | None = None):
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
    player_id = str(uuid.uuid4())
    created_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    created = get_repo().create_player(
        player_id=player_id,
        nickname=nickname,
        token_hash=hash_token(raw_token),
        created_at=created_at,
    ) or {}

    return PlayerCreateResponse(
        player_id=created.get("id") or created.get("player_id") or player_id,
        nickname=created.get("nickname") or nickname,
        token=raw_token,
    )


@router.patch("/me", response_model=PlayerResponse)
def update_my_nickname(
    payload: PlayerUpdateRequest,
    player=Depends(get_current_player),
):
    try:
        nickname = validate_nickname(payload.nickname)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    updated = get_repo().update_player_nickname(player.id, nickname)
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Player not found.")

    return PlayerResponse(
        player_id=updated.get("id") or updated.get("player_id") or player.id,
        nickname=updated.get("nickname") or nickname,
        created_at=updated.get("created_at") or player.created_at,
    )


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
def delete_my_account(player=Depends(get_current_player)):
    get_repo().delete_player(player.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
