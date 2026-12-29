from functools import lru_cache
from types import SimpleNamespace

from fastapi import Depends, HTTPException, Request, status

from app.repositories import get_repository
from app.repositories.base import Repository
from app.security import hash_token


@lru_cache(maxsize=1)
def get_repo() -> Repository:
    return get_repository()


def _extract_bearer_token(request: Request) -> str | None:
    auth_header = request.headers.get("authorization")
    if not auth_header:
        return None
    parts = auth_header.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    return token or None


def _to_player_namespace(player_data):
    if isinstance(player_data, dict):
        data = dict(player_data)
        if "player_id" in data and "id" not in data:
            data["id"] = data["player_id"]
        elif "id" in data and "player_id" not in data:
            data["player_id"] = data["id"]
        return SimpleNamespace(**data)
    return player_data


def get_current_player(request: Request):
    token = _extract_bearer_token(request)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization Bearer token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token_hash = hash_token(token)
    player_data = get_repo().get_player_by_token_hash(token_hash)
    if not player_data:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid player token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return _to_player_namespace(player_data)


def get_optional_player(request: Request):
    token = _extract_bearer_token(request)
    if not token:
        return None

    token_hash = hash_token(token)
    player_data = get_repo().get_player_by_token_hash(token_hash)
    if not player_data:
        return None
    return _to_player_namespace(player_data)
