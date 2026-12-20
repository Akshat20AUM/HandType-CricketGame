export const SCHEMA_VERSION = 1;
export const MAX_STORED_MATCHES = 10;

export const DEFAULT_USER_SETTINGS = {
  musicVolume: 70,
  sfxVolume: 70,
  muted: false,
  reducedMotion: false,
};

export function normalizeMode(mode) {
  if (mode === 'super_over' || mode === 'superover') return 'superover';
  if (mode === 'timed') return 'timed';
  return 'classic';
}

export function createEmptyLifetimeStats() {
  return {
    schemaVersion: SCHEMA_VERSION,
    totalMatches: 0,
    byMode: {
      classic: { matches: 0, wins: 0, losses: 0, draws: 0 },
      timed: { matches: 0, wins: 0, losses: 0, draws: 0 },
      superover: { matches: 0, wins: 0, losses: 0, draws: 0 },
    },
    bestScore: {
      classic: 0,
      timed: 0,
      superover: 0,
    },
    longestNotOutStreak: 0,
    pickCounts: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
    sixesScored: 0,
    currentWinStreak: 0,
    bestWinStreak: 0,
  };
}

export function computeUpdatedLifetimeStats(prevStats, match) {
  const base =
    prevStats && prevStats.schemaVersion === SCHEMA_VERSION
      ? prevStats
      : createEmptyLifetimeStats();

  const mode = normalizeMode(match.mode);
  const next = {
    schemaVersion: SCHEMA_VERSION,
    totalMatches: (base.totalMatches || 0) + 1,
    byMode: {
      classic: { ...base.byMode.classic },
      timed: { ...base.byMode.timed },
      superover: { ...base.byMode.superover },
    },
    bestScore: {
      classic: base.bestScore.classic || 0,
      timed: base.bestScore.timed || 0,
      superover: base.bestScore.superover || 0,
    },
    longestNotOutStreak: base.longestNotOutStreak || 0,
    pickCounts: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, ...(base.pickCounts || {}) },
    sixesScored: base.sixesScored || 0,
    currentWinStreak: base.currentWinStreak || 0,
    bestWinStreak: base.bestWinStreak || 0,
  };

  // Per-mode match & outcome totals
  next.byMode[mode].matches += 1;
  if (match.result === 'won') {
    next.byMode[mode].wins += 1;
    next.currentWinStreak += 1;
    if (next.currentWinStreak > next.bestWinStreak) {
      next.bestWinStreak = next.currentWinStreak;
    }
  } else if (match.result === 'lost') {
    next.byMode[mode].losses += 1;
    next.currentWinStreak = 0;
  } else if (match.result === 'draw') {
    next.byMode[mode].draws += 1;
    next.currentWinStreak = 0;
  }

  // Best score per mode
  const score = Number(match.playerScore) || 0;
  if (score > next.bestScore[mode]) {
    next.bestScore[mode] = score;
  }

  // Ball-by-ball lifetime tallies (picks 0..6, 6s scored, longest not-out streak)
  let runningNotOut = 0;
  const balls = Array.isArray(match.balls) ? match.balls : [];
  for (const ball of balls) {
    const pick = Number(ball.playerPick);
    if (Number.isInteger(pick) && pick >= 0 && pick <= 6) {
      next.pickCounts[pick] = (next.pickCounts[pick] || 0) + 1;
    }

    if (ball.role === 'batting') {
      if (ball.out) {
        runningNotOut = 0;
      } else {
        runningNotOut += 1;
        if (runningNotOut > next.longestNotOutStreak) {
          next.longestNotOutStreak = runningNotOut;
        }
        if (ball.runs === 6) {
          next.sixesScored += 1;
        }
      }
    }
  }

  return next;
}

import { createLocalStorageAdapter } from './local.js';

let activeAdapter = createLocalStorageAdapter();

export function setStorageAdapter(adapter) {
  activeAdapter = adapter;
}

export async function saveMatch(match) {
  return activeAdapter.saveMatch(match);
}

export async function getMatches() {
  return activeAdapter.getMatches();
}

export async function getMatch(id) {
  return activeAdapter.getMatch(id);
}

export async function getLifetimeStats() {
  return activeAdapter.getLifetimeStats();
}

export async function getBestScore(mode) {
  return activeAdapter.getBestScore(normalizeMode(mode));
}

export async function clearAll() {
  return activeAdapter.clearAll();
}

export async function getSettings() {
  return activeAdapter.getSettings();
}

export async function saveSettings(settings) {
  return activeAdapter.saveSettings(settings);
}

export async function getHasSeenHowToPlay() {
  return activeAdapter.getHasSeenHowToPlay();
}

export async function setHasSeenHowToPlay(seen = true) {
  return activeAdapter.setHasSeenHowToPlay(seen);
}