# backend/app/repositories/__init__.py
from __future__ import annotations

import os
from functools import lru_cache

from .base import Repository


@lru_cache(maxsize=1)
def get_repository() -> Repository:
    """Select repository implementation via STORAGE_BACKEND=sqlite|dynamodb."""
    backend = os.getenv("STORAGE_BACKEND", "sqlite").strip().lower()
    if backend == "dynamodb":
        from .dynamodb_repo import DynamoDBRepository

        return DynamoDBRepository()

    from .sqlite_repo import SQLiteRepository

    return SQLiteRepository()
