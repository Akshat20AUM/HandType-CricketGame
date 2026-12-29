from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status

from app.dependencies import get_current_player, get_repo
from app.schemas import (
    BallRecordOut,
    MatchRecordIn,
    MatchRecordOut,
    MatchUploadResponse,
)
from app.validation import MatchValidationError, validate_match_record

router = APIRouter(prefix="/matches", tags=["matches"])

MAX_STORED_MATCHES = 10


def _current_week_key(dt: datetime) -> str:
    iso_year, iso_week, _ = dt.isocalendar()
    return f"{iso_year}-W{iso_week:02d}"


def _format_iso_utc(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _get_player_id(player) -> str:
    return getattr(player, "id", None) or player.player_id


@router.post("", response_model=MatchUploadResponse, status_code=status.HTTP_201_CREATED)
def upload_match(
    payload: MatchRecordIn,
    player=Depends(get_current_player),
):
    try:
        played_at = validate_match_record(payload)
    except MatchValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=exc.detail,
        ) from exc

    played_at_iso = _format_iso_utc(played_at)
    player_id = _get_player_id(player)
    repo = get_repo()

    match_dict = {
        "id": payload.id,
        "schemaVersion": payload.schemaVersion,
        "mode": payload.mode,
        "result": payload.result,
        "playerScore": payload.playerScore,
        "cpuScore": payload.cpuScore,
        "target": payload.target,
        "wicketsLost": payload.wicketsLost,
        "ballsPlayed": payload.ballsPlayed,
        "date": played_at_iso,
        "balls": [b.model_dump() for b in payload.balls],
    }

    saved = repo.save_match(player_id, match_dict)
    duplicate = bool(saved.get("duplicate", False)) if saved else False

    if not duplicate:
        week_key = _current_week_key(played_at)
        repo.update_best_score(
            player_id=player_id,
            nickname=player.nickname,
            mode=payload.mode,
            period="all",
            score=payload.playerScore,
            achieved_at=played_at_iso,
        )
        repo.update_best_score(
            player_id=player_id,
            nickname=player.nickname,
            mode=payload.mode,
            period="week",
            score=payload.playerScore,
            achieved_at=played_at_iso,
            week_key=week_key,
        )

    return MatchUploadResponse(
        id=payload.id,
        accepted=True,
        duplicate=duplicate,
        mode=payload.mode,
        result=payload.result,
        playerScore=payload.playerScore,
        cpuScore=payload.cpuScore,
        target=payload.target,
        wicketsLost=payload.wicketsLost,
        ballsPlayed=payload.ballsPlayed,
    )


@router.get("/me", response_model=list[MatchRecordOut])
def get_my_matches(player=Depends(get_current_player)):
    player_id = _get_player_id(player)
    matches = get_repo().list_matches(player_id, limit=MAX_STORED_MATCHES)

    return [
        MatchRecordOut(
            id=m["id"],
            schemaVersion=m["schemaVersion"],
            mode=m["mode"],
            result=m["result"],
            playerScore=m["playerScore"],
            cpuScore=m["cpuScore"],
            target=m["target"],
            wicketsLost=m["wicketsLost"],
            ballsPlayed=m["ballsPlayed"],
            date=m["date"],
            balls=[BallRecordOut(**b) for b in m.get("balls", [])],
        )
        for m in matches
    ]
