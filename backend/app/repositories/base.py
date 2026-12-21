# backend/app/repositories/base.py
from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional


class Repository(ABC):
    """Storage interface for players, matches, lifetime stats, leaderboards, and rate limits."""

    # --- Players ---
    @abstractmethod
    def create_player(self, player_id: str, nickname: str, token_hash: str, created_at: str) -> Dict[str, Any]:
        ...

    @abstractmethod
    def get_player_by_token_hash(self, token_hash: str) -> Optional[Dict[str, Any]]:
        ...

    @abstractmethod
    def get_player_by_id(self, player_id: str) -> Optional[Dict[str, Any]]:
        ...

    @abstractmethod
    def update_player_nickname(self, player_id: str, nickname: str) -> Optional[Dict[str, Any]]:
        ...

    @abstractmethod
    def delete_player(self, player_id: str) -> bool:
        """Delete the player and ALL associated items (matches, stats, best scores, leaderboard rows)."""
        ...

    # --- Matches ---
    @abstractmethod
    def save_match(self, player_id: str, match: Dict[str, Any]) -> Dict[str, Any]:
        """
        Idempotently save a match for a player, keeping only the latest 10 matches.
        Returns {"accepted": True, "duplicate": bool, "id": match_id}.
        """
        ...

    @abstractmethod
    def list_matches(self, player_id: str, limit: int = 10) -> List[Dict[str, Any]]:
        ...

    # --- Stats & Best Scores ---
    @abstractmethod
    def get_stats(self, player_id: str) -> Dict[str, Any]:
        ...

    @abstractmethod
    def update_best_score(
        self,
        player_id: str,
        nickname: str,
        mode: str,
        period: str,
        score: int,
        achieved_at: str,
        week_key: Optional[str] = None,
        ttl: Optional[int] = None,
    ) -> bool:
        """
        Conditionally update a best score ONLY if `score` is strictly greater than the stored best.
        Returns True if updated, False otherwise.
        """
        ...

    # --- Leaderboards ---
    @abstractmethod
    def get_leaderboard(
        self,
        mode: str,
        period: str = "all",
        week_key: Optional[str] = None,
        limit: int = 20,
        player_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Returns {"entries": [...], "myRank": Optional[int]}.
        Entries sorted by score DESC, then earlier timestamp ASC (deterministic tie-break).
        """
        ...

    # --- Distributed Rate Limiting ---
    @abstractmethod
    def check_rate_limit(self, token_hash: str, limit: int, window_seconds: int = 60) -> bool:
        """
        Increment per-token counter for the current window.
        Returns True if request is allowed, False if limit exceeded.
        """
        ...
