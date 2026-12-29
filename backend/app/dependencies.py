import os
from functools import lru_cache
from types import SimpleNamespace

from fastapi import Depends, HTTPException, Request, status

from app.repositories.dynamodb_repo import DynamoDBRepository
from app.security import hash_token


@lru_cache(maxsize=1)
def get_repo() -> DynamoDBRepository:
    table_name = os.environ.get("DYNAMODB_TABLE_NAME") or os.environ.get("DYNAMODB_TABLE", "")
    if not table_name:
        raise RuntimeError(
            "Missing DynamoDB table name. Set DYNAMODB_TABLE_NAME or DYNAMODB_TABLE in Lambda env vars."
        )
    region_name = os.environ.get("AWS_REGION", "ap-south-1")
    return DynamoDBRepository(table_name=table_name, region_name=region_name)


def _extract_bearer_token(request: Request) -> str | None:
    auth_header = request.headers.get("authorization")
    if not auth_header:
        return None
    parts = auth_header.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    return token or None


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

    return SimpleNamespace(**player_data)


def get_optional_player(request: Request):
    token = _extract_bearer_token(request)
    if not token:
        return None

    token_hash = hash_token(token)
    player_data = get_repo().get_player_by_token_hash(token_hash)
    if not player_data:
        return None
    return SimpleNamespace(**player_data)
