from datetime import datetime, timezone

from app.config import settings
from app.schemas import MatchRecordIn

VALID_MODES = {"classic", "timed", "superover"}


class MatchValidationError(Exception):
    def __init__(self, detail: str):
        super().__init__(detail)
        self.detail = detail


def parse_match_date(raw_date: str | None) -> datetime:
    if not raw_date:
        return datetime.now(timezone.utc)
    try:
        cleaned = raw_date.replace("Z", "+00:00")
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError as exc:
        raise MatchValidationError("Invalid match date format. Expected ISO 8601 timestamp.") from exc


def validate_match_record(record: MatchRecordIn) -> datetime:
    if record.mode not in VALID_MODES:
        raise MatchValidationError(
            f"Invalid mode '{record.mode}'. Must be one of: classic, timed, superover."
        )

    if record.ballsPlayed != len(record.balls):
        raise MatchValidationError(
            f"ballsPlayed ({record.ballsPlayed}) does not match number of ball records ({len(record.balls)})."
        )

    played_at = parse_match_date(record.date)

    player_score = 0
    cpu_score = 0
    total_wickets = 0
    innings_balls: dict[int, int] = {1: 0, 2: 0}
    innings_wickets: dict[int, int] = {1: 0, 2: 0}
    seen_innings_2 = False

    for idx, ball in enumerate(record.balls, start=1):
        if ball.matchId != record.id:
            raise MatchValidationError(
                f"Ball {idx} has matchId '{ball.matchId}', expected '{record.id}'."
            )

        if ball.ballNumber != idx:
            raise MatchValidationError(
                f"Ball {idx} has ballNumber {ball.ballNumber}; ball numbers must be sequential starting at 1."
            )

        if not (0 <= ball.playerPick <= 6):
            raise MatchValidationError(
                f"Ball {idx} playerPick ({ball.playerPick}) is out of range. Must be 0 to 6."
            )

        if not (0 <= ball.cpuPick <= 6):
            raise MatchValidationError(
                f"Ball {idx} cpuPick ({ball.cpuPick}) is out of range. Must be 0 to 6."
            )

        expected_out = ball.playerPick == ball.cpuPick
        if ball.out != expected_out:
            raise MatchValidationError(
                f"Ball {idx} out={ball.out} is inconsistent with picks ({ball.playerPick} vs {ball.cpuPick})."
            )

        batter_pick = ball.playerPick if ball.role == "batting" else ball.cpuPick
        expected_runs = 0 if expected_out else batter_pick
        if ball.runs != expected_runs:
            raise MatchValidationError(
                f"Ball {idx} runs ({ball.runs}) does not match expected runs ({expected_runs})."
            )

        if ball.innings == 2:
            seen_innings_2 = True
        elif seen_innings_2:
            raise MatchValidationError(
                f"Ball {idx} returns to innings 1 after innings 2 already began."
            )

        innings_balls[ball.innings] += 1
        if expected_out:
            total_wickets += 1
            innings_wickets[ball.innings] += 1
        else:
            if ball.role == "batting":
                player_score += expected_runs
            else:
                cpu_score += expected_runs

    if record.playerScore != player_score:
        raise MatchValidationError(
            f"playerScore ({record.playerScore}) does not match recomputed score ({player_score})."
        )

    if record.wicketsLost != total_wickets:
        raise MatchValidationError(
            f"wicketsLost ({record.wicketsLost}) does not match recomputed wickets ({total_wickets})."
        )

    if record.mode == "timed":
        if innings_balls[2] > 0:
            raise MatchValidationError("Timed mode cannot contain innings 2 balls.")
        if total_wickets > 3:
            raise MatchValidationError(
                f"Timed mode allows at most 3 wickets, got {total_wickets}."
            )
        if record.ballsPlayed > settings.timed_max_balls:
            raise MatchValidationError(
                f"Timed mode allows at most {settings.timed_max_balls} balls in 60 seconds, got {record.ballsPlayed}."
            )
        if record.result != "finished":
            raise MatchValidationError(
                f"Timed mode result must be 'finished', got '{record.result}'."
            )
    else:
        if record.cpuScore is None:
            raise MatchValidationError(f"{record.mode} mode requires cpuScore.")
        if record.cpuScore != cpu_score:
            raise MatchValidationError(
                f"cpuScore ({record.cpuScore}) does not match recomputed score ({cpu_score})."
            )

        if record.mode == "classic":
            if innings_wickets[1] > 1 or innings_wickets[2] > 1:
                raise MatchValidationError("Classic mode allows at most 1 wicket per innings.")
        elif record.mode == "superover":
            if innings_balls[1] > 6 or innings_balls[2] > 6:
                raise MatchValidationError("Super Over allows at most 6 balls per innings.")
            if innings_wickets[1] > 2 or innings_wickets[2] > 2:
                raise MatchValidationError("Super Over allows at most 2 wickets per innings.")

        if player_score > cpu_score:
            expected_result = "won"
        elif player_score < cpu_score:
            expected_result = "lost"
        else:
            expected_result = "draw"

        if record.result != expected_result:
            raise MatchValidationError(
                f"Result '{record.result}' is inconsistent with scores ({player_score} vs {cpu_score}); expected '{expected_result}'."
            )

    return played_at
