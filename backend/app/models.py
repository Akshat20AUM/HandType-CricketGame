from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Player(Base):
    __tablename__ = "players"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    nickname: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    matches: Mapped[list["Match"]] = relationship(
        "Match",
        back_populates="player",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    score_entries: Mapped[list["MatchScoreEntry"]] = relationship(
        "MatchScoreEntry",
        back_populates="player",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    lifetime_stats: Mapped["LifetimeStats | None"] = relationship(
        "LifetimeStats",
        back_populates="player",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class Match(Base):
    """Stores the latest 10 matches (with balls) per player."""

    __tablename__ = "matches"
    __table_args__ = (
        UniqueConstraint("player_id", "match_id", name="uq_player_match_id"),
        Index("ix_matches_player_played_at", "player_id", "played_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    player_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("players.id", ondelete="CASCADE"), nullable=False, index=True
    )
    match_id: Mapped[str] = mapped_column(String(128), nullable=False)
    schema_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    mode: Mapped[str] = mapped_column(String(16), nullable=False)
    result: Mapped[str] = mapped_column(String(16), nullable=False)
    player_score: Mapped[int] = mapped_column(Integer, nullable=False)
    cpu_score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    target: Mapped[int | None] = mapped_column(Integer, nullable=True)
    wickets_lost: Mapped[int] = mapped_column(Integer, nullable=False)
    balls_played: Mapped[int] = mapped_column(Integer, nullable=False)
    played_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    player: Mapped["Player"] = relationship("Player", back_populates="matches")
    balls: Mapped[list["Ball"]] = relationship(
        "Ball",
        back_populates="match",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="Ball.ball_number",
    )


class Ball(Base):
    __tablename__ = "balls"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    match_row_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("matches.id", ondelete="CASCADE"), nullable=False, index=True
    )
    match_id: Mapped[str] = mapped_column(String(128), nullable=False)
    ball_number: Mapped[int] = mapped_column(Integer, nullable=False)
    innings: Mapped[int] = mapped_column(Integer, nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    player_pick: Mapped[int] = mapped_column(Integer, nullable=False)
    cpu_pick: Mapped[int] = mapped_column(Integer, nullable=False)
    runs: Mapped[int] = mapped_column(Integer, nullable=False)
    out: Mapped[bool] = mapped_column(Boolean, nullable=False)
    timestamp: Mapped[str] = mapped_column(String(64), nullable=False)

    match: Mapped["Match"] = relationship("Match", back_populates="balls")


class MatchScoreEntry(Base):
    """Lightweight record kept for idempotency & accurate all/week leaderboards even after 10-match pruning."""

    __tablename__ = "match_score_entries"
    __table_args__ = (
        UniqueConstraint("player_id", "match_id", name="uq_score_player_match_id"),
        Index("ix_score_mode_played_at", "mode", "played_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    player_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("players.id", ondelete="CASCADE"), nullable=False, index=True
    )
    match_id: Mapped[str] = mapped_column(String(128), nullable=False)
    mode: Mapped[str] = mapped_column(String(16), nullable=False)
    score: Mapped[int] = mapped_column(Integer, nullable=False)
    result: Mapped[str] = mapped_column(String(16), nullable=False)
    played_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    player: Mapped["Player"] = relationship("Player", back_populates="score_entries")


class LifetimeStats(Base):
    __tablename__ = "lifetime_stats"

    player_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("players.id", ondelete="CASCADE"), primary_key=True
    )
    schema_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    total_matches: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    current_win_streak: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    best_win_streak: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sixes_scored: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    fours_scored: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    current_not_out_streak: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    longest_not_out_streak: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    by_mode: Mapped[dict] = mapped_column(JSON, nullable=False)
    best_score: Mapped[dict] = mapped_column(JSON, nullable=False)
    pick_counts: Mapped[dict] = mapped_column(JSON, nullable=False)

    player: Mapped["Player"] = relationship("Player", back_populates="lifetime_stats")
