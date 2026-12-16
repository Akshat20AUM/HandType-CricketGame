import { SCHEMA_VERSION, normalizeMode } from '../src/storage/storage.js';

export const GAME_MODES = {
  CLASSIC: 'classic',
  TIMED: 'timed',
  SUPER_OVER: 'superover',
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

function generateMatchId() {
  const rand = Math.random().toString(36).slice(2, 8);
  return `match_${Date.now()}_${rand}`;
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
  const resolvedMode = normalizeMode(mode);
  const config = MODE_CONFIG[resolvedMode] || MODE_CONFIG[GAME_MODES.CLASSIC];
  const initialRole = resolvedMode === GAME_MODES.TIMED ? 'batting' : playerInitialRole;

  return {
    matchId: generateMatchId(),
    startedAt: Date.now(),
    mode: resolvedMode,
    innings: 1,
    playerInitialRole: initialRole,
    playerRole: initialRole, // 'batting' | 'bowling'
    playerScore: 0,
    cpuScore: 0,
    wicketsLost: 0,
    totalWicketsLost: 0,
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

export function buildMatchRecord(state, matchResult, nowMs = Date.now()) {
  const mode = normalizeMode(state.mode);
  const elapsedSec = Math.max(1, Math.round((nowMs - (state.startedAt || nowMs)) / 1000));
  const durationSeconds =
    mode === GAME_MODES.TIMED
      ? Math.min(60, Math.max(1, Math.round(60 - (state.timeLeft ?? 0))))
      : elapsedSec;

  const result =
    mode === GAME_MODES.TIMED
      ? 'finished'
      : matchResult?.status || 'draw';

  // Ensure every stored ball strictly conforms to the clean Part 6 schema
  const cleanBalls = state.balls.map((b, idx) => ({
    matchId: state.matchId,
    ballNumber: typeof b.ballNumber === 'number' ? b.ballNumber : idx + 1,
    innings: b.innings,
    role: b.role || b.playerRole,
    playerPick: b.playerPick,
    cpuPick: b.cpuPick,
    runs: b.runs,
    out: Boolean(b.out ?? b.isOut),
    timestamp: b.timestamp || new Date(nowMs).toISOString(),
  }));

  const record = {
    id: state.matchId,
    schemaVersion: SCHEMA_VERSION,
    mode,
    date: new Date(nowMs).toISOString(),
    result,
    playerScore: state.playerScore,
    wicketsLost: state.totalWicketsLost,
    ballsPlayed: cleanBalls.length,
    durationSeconds,
    balls: cleanBalls,
  };

  if (mode !== GAME_MODES.TIMED) {
    record.cpuScore = state.cpuScore;
  }
  if (state.target !== null && state.target !== undefined) {
    record.target = state.target;
  }

  return record;
}

export function finishTimedMatch(prevState, bestScore = 0) {
  if (prevState.mode !== GAME_MODES.TIMED) {
    return { state: prevState, matchResult: null };
  }

  const state = {
    ...prevState,
    timeLeft: prevState.timeLeft !== null ? Math.max(0, prevState.timeLeft) : 0,
    isTimeUp: true,
    isMatchOver: true,
  };

  const effectiveBest = Math.max(Number(bestScore) || 0, state.playerScore);
  const matchResult = {
    mode: GAME_MODES.TIMED,
    status: 'finished',
    margin:
      state.playerScore > 0 && state.playerScore >= effectiveBest
        ? `New Personal Best! ${state.playerScore} runs in 60s!`
        : `Time's up! You scored ${state.playerScore} runs!`,
    playerScore: state.playerScore,
    cpuScore: state.cpuScore,
    wicketsLost: state.wicketsLost,
    ballsFaced: state.ballsBowledInInnings,
    bestScore: effectiveBest,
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
    state.totalWicketsLost = (state.totalWicketsLost || 0) + 1;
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
    matchId: state.matchId,
    ballNumber: state.balls.length + 1,
    innings: state.innings,
    role: state.playerRole,
    playerPick,
    cpuPick,
    runs,
    out: isOut,
    timestamp: new Date().toISOString(),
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