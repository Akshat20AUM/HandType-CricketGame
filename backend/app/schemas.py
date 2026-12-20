from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


ModeType = Literal["classic", "timed", "superover"]
ResultType = Literal["won", "lost", "draw", "finished"]
RoleType = Literal["batting", "bowling"]


class PlayerCreateRequest(BaseModel):
    nickname: str | None = None


class PlayerCreateResponse(BaseModel):
    player_id: str
    nickname: str
    token: str


class PlayerUpdateRequest(BaseModel):
    nickname: str


class PlayerResponse(BaseModel):
    player_id: str
    nickname: str
    created_at: datetime


class BallRecordIn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    matchId: str = Field(..., min_length=1, max_length=128)
    ballNumber: int = Field(..., ge=1)
    innings: int = Field(..., ge=1, le=2)
    role: RoleType
    playerPick: int
    cpuPick: int
    runs: int
    out: bool
    timestamp: str = Field(..., min_length=1, max_length=64)


class MatchRecordIn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(..., min_length=1, max_length=128)
    schemaVersion: int = Field(default=1, ge=1)
    mode: str
    result: str
    playerScore: int
    cpuScore: int | None = None
    target: int | None = None
    wicketsLost: int
    ballsPlayed: int
    date: str | None = None
    balls: list[BallRecordIn]


class MatchUploadResponse(BaseModel):
    id: str
    accepted: bool
    duplicate: bool
    mode: ModeType
    result: ResultType
    playerScore: int
    cpuScore: int | None = None
    target: int | None = None
    wicketsLost: int
    ballsPlayed: int


class BallRecordOut(BaseModel):
    matchId: str
    ballNumber: int
    innings: int
    role: RoleType
    playerPick: int
    cpuPick: int
    runs: int
    out: bool
    timestamp: str


class MatchRecordOut(BaseModel):
    id: str
    schemaVersion: int
    mode: ModeType
    result: ResultType
    playerScore: int
    cpuScore: int | None = None
    target: int | None = None
    wicketsLost: int
    ballsPlayed: int
    date: str
    balls: list[BallRecordOut]


class ModeStatsOut(BaseModel):
    matches: int
    wins: int
    losses: int
    draws: int


class LifetimeStatsOut(BaseModel):
    schemaVersion: int
    totalMatches: int
    currentWinStreak: int
    bestWinStreak: int
    sixesScored: int
    foursScored: int
    currentNotOutStreak: int
    longestNotOutStreak: int
    byMode: dict[str, ModeStatsOut]
    bestScore: dict[str, int]
    pickCounts: dict[str, int]


class LeaderboardEntryOut(BaseModel):
    rank: int
    nickname: str
    score: int


class CallerRankOut(BaseModel):
    rank: int
    nickname: str
    score: int


class LeaderboardResponse(BaseModel):
    mode: ModeType
    period: Literal["all", "week"]
    entries: list[LeaderboardEntryOut]
    myRank: CallerRankOut | None = None


class HealthResponse(BaseModel):
    status: str
    environment: str
