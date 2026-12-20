from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Player
from app.security import hash_token


def _extract_bearer_token(request: Request) -> str | None:
    auth_header = request.headers.get("authorization")
    if not auth_header:
        return None
    parts = auth_header.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    return token or None


def get_current_player(
    request: Request,
    db: Session = Depends(get_db),
) -> Player:
    token = _extract_bearer_token(request)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization Bearer token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token_hash = hash_token(token)
    player = db.query(Player).filter(Player.token_hash == token_hash).first()
    if player is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid player token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return player


def get_optional_player(
    request: Request,
    db: Session = Depends(get_db),
) -> Player | None:
    token = _extract_bearer_token(request)
    if not token:
        return None

    token_hash = hash_token(token)
    return db.query(Player).filter(Player.token_hash == token_hash).first()
