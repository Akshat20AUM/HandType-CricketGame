import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  setStorageAdapter,
  saveMatch,
  getMatches,
  getMatch,
  getLifetimeStats,
  getBestScore,
  clearAll,
} from '../src/storage/storage.js';
import { createLocalStorageAdapter } from '../src/storage/local.js';
import {
  GAME_MODES,
  createMatchState,
  playBall,
  tickTimedClock,
  finishTimedMatch,
  buildMatchRecord,
} from '../js/gameLogic.js';

function createMemoryStore() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    _raw: map,
  };
}

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

// 1. Record format for Classic, Timed, and Super Over + 1:1 ball records
await runTest('Record format for Classic, Timed, and Super Over matches & balls', async () => {
  setStorageAdapter(createLocalStorageAdapter(createMemoryStore()));
  await clearAll();

  // Classic match
  let classic = createMatchState('batting', GAME_MODES.CLASSIC);
  classic = playBall(classic, 6, 1).state;
  const classicOut = playBall(classic, 2, 2); // 1st innings ends (target 7)
  classic = playBall(classicOut.state, 3, 4).state;
  const classicEnd = playBall(classic, 5, 5); // CPU out on 4 -> Player wins
  const classicRec = buildMatchRecord(classicEnd.state, classicEnd.matchResult);

  assert.equal(classicRec.schemaVersion, SCHEMA_VERSION);
  assert.equal(classicRec.mode, 'classic');
  assert.equal(classicRec.result, 'won');
  assert.equal(classicRec.playerScore, 6);
  assert.equal(classicRec.cpuScore, 4);
  assert.equal(classicRec.target, 7);
  assert.equal(classicRec.wicketsLost, 2);
  assert.equal(classicRec.ballsPlayed, 4);
  assert.equal(classicRec.balls.length, 4);

  const b0 = classicRec.balls[0];
  assert.equal(b0.matchId, classicRec.id);
  assert.equal(b0.ballNumber, 1);
  assert.equal(b0.innings, 1);
  assert.equal(b0.role, 'batting');
  assert.equal(b0.playerPick, 6);
  assert.equal(b0.cpuPick, 1);
  assert.equal(b0.runs, 6);
  assert.equal(b0.out, false);
  assert.equal(typeof b0.timestamp, 'string');

  // Timed match
  let timed = createMatchState('batting', GAME_MODES.TIMED);
  timed = playBall(timed, 4, 2).state;
  const timedClock = tickTimedClock(timed, 60);
  const timedDone = finishTimedMatch(timedClock.state);
  const timedRec = buildMatchRecord(timedDone.state, timedDone.matchResult);

  assert.equal(timedRec.mode, 'timed');
  assert.equal(timedRec.result, 'finished');
  assert.equal(timedRec.playerScore, 4);
  assert.equal(timedRec.cpuScore, undefined);
  assert.equal(timedRec.target, undefined);
  assert.equal(timedRec.ballsPlayed, 1);
  assert.equal(timedRec.balls.length, 1);

  // Super Over match
  let so = createMatchState('batting', GAME_MODES.SUPER_OVER);
  so = playBall(so, 6, 1).state;
  so = playBall(so, 2, 2).state;
  const so1End = playBall(so, 3, 3); // 2nd wicket -> target 7
  so = playBall(so1End.state, 1, 6).state;
  so = playBall(so, 4, 4).state;
  const so2End = playBall(so, 5, 5); // 2nd wicket at 6 -> Draw
  const soRec = buildMatchRecord(so2End.state, so2End.matchResult);

  assert.equal(soRec.mode, 'superover');
  assert.equal(soRec.result, 'draw');
  assert.equal(soRec.ballsPlayed, 6);
  assert.equal(soRec.balls.length, 6);
});

// 2. No duplicate matches saved
await runTest('Duplicate match IDs are ignored and not double-counted', async () => {
  setStorageAdapter(createLocalStorageAdapter(createMemoryStore()));
  await clearAll();

  let state = createMatchState('batting', GAME_MODES.CLASSIC);
  state = playBall(state, 4, 1).state;
  const end1 = playBall(state, 2, 2);
  const end2 = playBall(end1.state, 3, 3); // CPU 0 -> Player won
  const rec = buildMatchRecord(end2.state, end2.matchResult);

  const firstSave = await saveMatch(rec);
  const duplicateSave = await saveMatch(rec);

  assert.equal(firstSave, true);
  assert.equal(duplicateSave, false);

  const matches = await getMatches();
  const stats = await getLifetimeStats();
  assert.equal(matches.length, 1);
  assert.equal(stats.totalMatches, 1);
  assert.equal(stats.byMode.classic.wins, 1);
});

// 3. 10-match limit drops oldest & lifetime stats stay accurate after drop
await runTest('10-match limit drops oldest while lifetime stats stay accurate', async () => {
  setStorageAdapter(createLocalStorageAdapter(createMemoryStore()));
  await clearAll();

  // Save 12 matches: Match 1 scores 30 (five 6s), Matches 2..12 score 6 (one 6 each)
  for (let i = 1; i <= 12; i += 1) {
    let s = createMatchState('batting', GAME_MODES.TIMED);
    s.matchId = `match_seq_${i}`;
    if (i === 1) {
      // 5 consecutive 6s (not-out streak = 5, sixes = 5, score = 30)
      for (let b = 0; b < 5; b += 1) {
        s = playBall(s, 6, 1).state;
      }
    } else {
      s = playBall(s, 6, 2).state;
    }
    const done = finishTimedMatch(tickTimedClock(s, 60).state);
    await saveMatch(buildMatchRecord(done.state, done.matchResult));
  }

  const matches = await getMatches();
  assert.equal(matches.length, 10);
  // Newest first -> match_seq_12 is first, match_seq_3 is oldest retained, match_seq_1 & 2 dropped
  assert.equal(matches[0].id, 'match_seq_12');
  assert.equal(matches[9].id, 'match_seq_3');
  assert.equal(await getMatch('match_seq_1'), null);
  assert.equal(await getMatch('match_seq_2'), null);

  // Lifetime stats MUST still reflect Match 1's 30 best score, 5 not-out streak, and all 16 sixes
  const stats = await getLifetimeStats();
  assert.equal(stats.totalMatches, 12);
  assert.equal(stats.byMode.timed.matches, 12);
  assert.equal(await getBestScore('timed'), 30);
  assert.equal(stats.longestNotOutStreak, 5);
  assert.equal(stats.sixesScored, 16);
  assert.equal(stats.pickCounts[6], 16);
});

// 4. Corrupt data and older schemaVersion handling
await runTest('Corrupt JSON and older schemaVersion recover cleanly without crashing', async () => {
  const mem = createMemoryStore();
  mem.setItem('htc_matches_v1', '{broken-json');
  mem.setItem('htc_lifetime_stats_v1', JSON.stringify({ schemaVersion: 0, totalMatches: 999 }));
  mem.setItem('htc_settings_v1', 'not_valid_json');

  setStorageAdapter(createLocalStorageAdapter(mem));

  const matches = await getMatches();
  const stats = await getLifetimeStats();
  assert.deepEqual(matches, []);
  assert.equal(stats.totalMatches, 0);
  assert.equal(stats.schemaVersion, SCHEMA_VERSION);
});

// 5. Storage failure (quota exceeded / private browsing throwing errors)
await runTest('Storage throwing errors never crashes saving or reading', async () => {
  const brokenStore = {
    getItem() {
      throw new Error('SecurityError: The operation is insecure.');
    },
    setItem() {
      throw new Error('QuotaExceededError: Storage full.');
    },
    removeItem() {
      throw new Error('SecurityError');
    },
  };

  setStorageAdapter(createLocalStorageAdapter(brokenStore));

  let s = createMatchState('batting', GAME_MODES.TIMED);
  s = playBall(s, 4, 1).state;
  const done = finishTimedMatch(tickTimedClock(s, 60).state);
  const saved = await saveMatch(buildMatchRecord(done.state, done.matchResult));

  assert.equal(saved, false);
  assert.deepEqual(await getMatches(), []);
  assert.equal(await getBestScore('timed'), 0);
});

console.log('All Part 6 storage & match-recording tests passed!');