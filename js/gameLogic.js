export const GAME_MODES = {
  CLASSIC: 'classic',
  TIMED: 'timed',
  SUPER_OVER: 'super_over',
};

export const MODE_CONFIG = {
  [GAME_MODES.CLASSIC]: {
    maxWickets: 1,
    maxBalls: Infinity,
    durationSeconds: null,
  },
  [GAME_MODES.TIMED]: {
    maxWickets: 3,
    maxBalls: Infinity,
    durationSeconds: 60,
  },
  [GAME_MODES.SUPER_OVER]: {
    maxWickets: 2,
    maxBalls: 6,
    durationSeconds: null,
  },
};

const TIMED_BEST_STORAGE_KEY = 'handtype_cricket_timed_best_v1';

export function getTimedBestScore() {
  try {
    const raw = localStorage.getItem(TIMED_BEST_STORAGE_KEY);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

export function saveTimedBestScore(score) {
  const prevBest = getTimedBestScore();
  const nextBest = Math.max(prevBest, Math.floor(score));
  try {
    localStorage.setItem(TIMED_BEST_STORAGE_KEY, String(nextBest));
  } catch {
    // Ignore storage errors in restricted environments
  }
  return nextBest;
}

export function resolveToss(playerCall) {
  const coinResult = Math.random() < 0.5 ? 'heads' : 'tails';
  const winner = playerCall === coinResult ? 'player' : 'cpu';
  const playerInitialRole =
    winner === 'player' ? null : Math.random() < 0.5 ? 'batting' : 'bowling';

  return {
    playerCall,
    coinResult,
    winner,
    playerInitialRole,
  };
}

export function createMatchState(playerInitialRole = 'batting', mode = GAME_MODES.CLASSIC) {
  const resolvedMode = MODE_CONFIG[mode] ? mode : GAME_MODES.CLASSIC;
  const config = MODE_CONFIG[resolvedMode];
  const initialRole = resolvedMode === GAME_MODES.TIMED ? 'batting' : playerInitialRole;

  return {
    mode: resolvedMode,
    innings: 1,
    playerInitialRole: initialRole,
    playerRole: initialRole, // 'batting' | 'bowling'
    playerScore: 0,
    cpuScore: 0,
    wicketsLost: 0,
    maxWickets: config.maxWickets,
    wicketsLeft: config.maxWickets,
    ballsBowledInInnings: 0,
    maxBalls: config.maxBalls,
    ballsLeft: Number.isFinite(config.maxBalls) ? config.maxBalls : null,
    timeLeft: config.durationSeconds,
    isTimeUp: false,
    target: null,
    balls: [],
    isMatchOver: false,
  };
}

export function tickTimedClock(prevState, elapsedSeconds) {
  if (prevState.mode !== GAME_MODES.TIMED || prevState.isMatchOver || prevState.timeLeft === null) {
    return { state: prevState, timeExpired: false };
  }

  const nextTime = Math.max(0, prevState.timeLeft - Math.max(0, elapsedSeconds));
  const timeExpired = nextTime <= 0;

  return {
    state: {
      ...prevState,
      timeLeft: nextTime,
      isTimeUp: prevState.isTimeUp || timeExpired,
    },
    timeExpired,
  };
}

export function finishTimedMatch(prevState, bestScoreOverride = null) {
  if (prevState.mode !== GAME_MODES.TIMED) {
    return { state: prevState, matchResult: null };
  }

  const bestScore =
    typeof bestScoreOverride === 'number'
      ? Math.max(bestScoreOverride, prevState.playerScore)
      : saveTimedBestScore(prevState.playerScore);

  const state = {
    ...prevState,
    timeLeft: prevState.timeLeft !== null ? Math.max(0, prevState.timeLeft) : 0,
    isTimeUp: true,
    isMatchOver: true,
  };

  const matchResult = {
    mode: GAME_MODES.TIMED,
    status: 'timed_complete',
    margin:
      prevState.playerScore > 0 && prevState.playerScore >= bestScore
        ? `New Personal Best! ${prevState.playerScore} runs in 60s!`
        : `Time's up! You scored ${prevState.playerScore} runs!`,
    playerScore: prevState.playerScore,
    cpuScore: prevState.cpuScore,
    wicketsLost: prevState.wicketsLost,
    ballsFaced: prevState.ballsBowledInInnings,
    bestScore,
  };

  return { state, matchResult };
}

function getCpuPick() {
  return Math.floor(Math.random() * 7); // 0 to 6
}

export function playBall(prevState, playerPick, cpuPickOverride = null) {
  if (prevState.isMatchOver) {
    return { state: prevState, ball: null, inningsEnded: true, matchResult: null };
  }

  const state = {
    ...prevState,
    balls: [...prevState.balls],
  };

  // Single-ball rule unchanged: fair random 0–6, matching number = out, otherwise runs added
  const cpuPick =
    typeof cpuPickOverride === 'number' && cpuPickOverride >= 0 && cpuPickOverride <= 6
      ? cpuPickOverride
      : getCpuPick();

  const isOut = playerPick === cpuPick;
  const batterPick = state.playerRole === 'batting' ? playerPick : cpuPick;
  const runs = isOut ? 0 : batterPick;

  if (isOut) {
    state.wicketsLost += 1;
    state.wicketsLeft = Math.max(0, state.maxWickets - state.wicketsLost);
  } else if (state.playerRole === 'batting') {
    state.playerScore += runs;
  } else {
    state.cpuScore += runs;
  }

  state.ballsBowledInInnings += 1;
  if (Number.isFinite(state.maxBalls)) {
    state.ballsLeft = Math.max(0, state.maxBalls - state.ballsBowledInInnings);
  }

  const ballRecord = {
    mode: state.mode,
    innings: state.innings,
    playerRole: state.playerRole,
    playerPick,
    cpuPick,
    isOut,
    runs,
  };
  state.balls.push(ballRecord);

  let inningsEnded = false;
  let matchResult = null;

  // ---------------------------------------------------------
  // MODE 1: TIMED (Solo 60s score attack, 3 wickets)
  // ---------------------------------------------------------
  if (state.mode === GAME_MODES.TIMED) {
    const outOfWickets = state.wicketsLost >= state.maxWickets;
    const outOfTime = state.isTimeUp || (state.timeLeft !== null && state.timeLeft <= 0);

    if (outOfWickets || outOfTime) {
      inningsEnded = true;
      const finished = finishTimedMatch(state);
      return {
        state: finished.state,
        ball: ballRecord,
        inningsEnded: true,
        matchResult: finished.matchResult,
      };
    }

    return { state, ball: ballRecord, inningsEnded: false, matchResult: null };
  }

  // ---------------------------------------------------------
  // MODE 2 & 3: CLASSIC & SUPER OVER (2-innings chase)
  // ---------------------------------------------------------
  const wicketsExhausted = state.wicketsLost >= state.maxWickets;
  const ballsExhausted =
    Number.isFinite(state.maxBalls) && state.ballsBowledInInnings >= state.maxBalls;

  if (state.innings === 1) {
    if (wicketsExhausted || ballsExhausted) {
      inningsEnded = true;
      const firstInningsTotal =
        state.playerRole === 'batting' ? state.playerScore : state.cpuScore;
      state.target = firstInningsTotal + 1;
      state.innings = 2;
      state.playerRole = state.playerRole === 'batting' ? 'bowling' : 'batting';
      state.wicketsLost = 0;
      state.wicketsLeft = state.maxWickets;
      state.ballsBowledInInnings = 0;
      state.ballsLeft = Number.isFinite(state.maxBalls) ? state.maxBalls : null;
    }
  } else {
    const chasingScore =
      state.playerRole === 'batting' ? state.playerScore : state.cpuScore;
    const targetReached = chasingScore >= state.target;

    if (targetReached || wicketsExhausted || ballsExhausted) {
      inningsEnded = true;
      state.isMatchOver = true;
      matchResult = evaluateMatchResult(state);
    }
  }

  return {
    state,
    ball: ballRecord,
    inningsEnded,
    matchResult,
  };
}

function evaluateMatchResult(state) {
  const { playerScore, cpuScore, playerRole, mode } = state;

  if (playerScore > cpuScore) {
    const margin =
      playerRole === 'batting'
        ? 'You chased down the target!'
        : `You won by ${playerScore - cpuScore} run${playerScore - cpuScore === 1 ? '' : 's'}!`;
    return { mode, status: 'won', margin, playerScore, cpuScore };
  }

  if (cpuScore > playerScore) {
    const margin =
      playerRole === 'bowling'
        ? 'CPU chased down your target!'
        : `CPU won by ${cpuScore - playerScore} run${cpuScore - playerScore === 1 ? '' : 's'}.`;
    return { mode, status: 'lost', margin, playerScore, cpuScore };
  }

  return {
    mode,
    status: 'draw',
    margin: `Scores level at ${playerScore} runs apiece!`,
    playerScore,
    cpuScore,
  };
}