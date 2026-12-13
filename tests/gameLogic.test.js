import assert from 'node:assert/strict';
import {
  GAME_MODES,
  createMatchState,
  playBall,
  tickTimedClock,
  finishTimedMatch,
} from '../js/gameLogic.js';

function runTest(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

// 1. Timed mode: Timer reaching zero ends the innings and builds score summary
runTest('Timed mode ends when the 60s timer reaches zero', () => {
  let state = createMatchState('batting', GAME_MODES.TIMED);
  assert.equal(state.timeLeft, 60);
  assert.equal(state.wicketsLeft, 3);

  // Score 6 runs on ball 1
  let turn = playBall(state, 6, 2);
  state = turn.state;
  assert.equal(state.playerScore, 6);
  assert.equal(state.balls[0].mode, GAME_MODES.TIMED);
  assert.equal(turn.inningsEnded, false);

  // Advance clock 60 seconds
  const ticked = tickTimedClock(state, 60);
  assert.equal(ticked.timeExpired, true);
  assert.equal(ticked.state.timeLeft, 0);

  // Simulate completing an active ball reveal right as timer expires
  turn = playBall(ticked.state, 4, 1);
  assert.equal(turn.inningsEnded, true);
  assert.equal(turn.state.isMatchOver, true);
  assert.equal(turn.matchResult.status, 'timed_complete');
  assert.equal(turn.matchResult.playerScore, 10);
  assert.equal(turn.matchResult.ballsFaced, 2);
  assert.equal(turn.matchResult.wicketsLost, 0);
});

// 2. Timed mode: Third wicket ends the innings
runTest('Timed mode ends when the third wicket falls', () => {
  let state = createMatchState('batting', GAME_MODES.TIMED);

  // 1st wicket (does not end innings)
  let turn = playBall(state, 3, 3);
  state = turn.state;
  assert.equal(state.wicketsLost, 1);
  assert.equal(state.wicketsLeft, 2);
  assert.equal(turn.inningsEnded, false);

  // 2nd wicket (does not end innings)
  turn = playBall(state, 5, 5);
  state = turn.state;
  assert.equal(state.wicketsLost, 2);
  assert.equal(state.wicketsLeft, 1);
  assert.equal(turn.inningsEnded, false);

  // 3rd wicket (ends Timed innings immediately)
  turn = playBall(state, 0, 0);
  assert.equal(turn.state.wicketsLost, 3);
  assert.equal(turn.state.wicketsLeft, 0);
  assert.equal(turn.inningsEnded, true);
  assert.equal(turn.state.isMatchOver, true);
  assert.equal(turn.matchResult.wicketsLost, 3);
});

// 3. Super Over: Six-ball limit ends the innings
runTest('Super Over ends an innings after 6 balls', () => {
  let state = createMatchState('batting', GAME_MODES.SUPER_OVER);
  assert.equal(state.ballsLeft, 6);
  assert.equal(state.wicketsLeft, 2);

  for (let i = 0; i < 5; i += 1) {
    const turn = playBall(state, 2, 1);
    state = turn.state;
    assert.equal(turn.inningsEnded, false);
    assert.equal(state.ballsLeft, 5 - i);
    assert.equal(state.balls[i].mode, GAME_MODES.SUPER_OVER);
  }

  // 6th ball ends 1st innings and sets target (6 * 2 + 1 = 13)
  const finalBall = playBall(state, 2, 1);
  assert.equal(finalBall.inningsEnded, true);
  assert.equal(finalBall.state.innings, 2);
  assert.equal(finalBall.state.target, 13);
  assert.equal(finalBall.state.ballsLeft, 6);
  assert.equal(finalBall.state.wicketsLeft, 2);
});

// 4. Super Over: Second wicket ends the innings
runTest('Super Over ends an innings when the second wicket falls', () => {
  let state = createMatchState('batting', GAME_MODES.SUPER_OVER);

  // Score 4, then lose 1st wicket
  state = playBall(state, 4, 1).state;
  let turn = playBall(state, 2, 2);
  state = turn.state;
  assert.equal(state.wicketsLost, 1);
  assert.equal(state.wicketsLeft, 1);
  assert.equal(turn.inningsEnded, false);

  // Lose 2nd wicket -> 1st innings ends after 3 balls, target = 5
  turn = playBall(state, 6, 6);
  assert.equal(turn.inningsEnded, true);
  assert.equal(turn.state.innings, 2);
  assert.equal(turn.state.target, 5);
});

// 5. Super Over: Chase finishes early as soon as target is beaten
runTest('Super Over 2nd innings chase finishes early when target is beaten', () => {
  let state = createMatchState('bowling', GAME_MODES.SUPER_OVER);

  // CPU bats 1st innings and scores 8 runs in 6 balls (target = 9)
  state = playBall(state, 1, 4).state;
  state = playBall(state, 1, 4).state;
  state = playBall(state, 1, 0).state;
  state = playBall(state, 1, 0).state;
  state = playBall(state, 1, 0).state;
  const endFirst = playBall(state, 1, 0);
  state = endFirst.state;
  assert.equal(state.target, 9);
  assert.equal(state.playerRole, 'batting');

  // Player chases 9 in just 2 balls (6 + 4 = 10 >= 9) with 4 balls still left
  state = playBall(state, 6, 2).state;
  const winningBall = playBall(state, 4, 1);
  assert.equal(winningBall.inningsEnded, true);
  assert.equal(winningBall.state.isMatchOver, true);
  assert.equal(winningBall.state.ballsLeft, 4);
  assert.equal(winningBall.matchResult.status, 'won');
});

// 6. Super Over: Level score results in a Draw
runTest('Super Over produces a Draw when both teams finish on the same score', () => {
  let state = createMatchState('batting', GAME_MODES.SUPER_OVER);

  // Player scores 6 runs in 1st innings (target = 7)
  state = playBall(state, 6, 1).state;
  for (let i = 0; i < 5; i += 1) {
    state = playBall(state, 0, 2).state;
  }
  assert.equal(state.target, 7);

  // CPU scores 6 runs in 2nd innings and loses 2nd wicket on ball 2
  state = playBall(state, 1, 6).state;
  state = playBall(state, 3, 3).state;
  const tiedBall = playBall(state, 4, 4);

  assert.equal(tiedBall.inningsEnded, true);
  assert.equal(tiedBall.state.isMatchOver, true);
  assert.equal(tiedBall.matchResult.status, 'draw');
  assert.equal(tiedBall.matchResult.playerScore, 6);
  assert.equal(tiedBall.matchResult.cpuScore, 6);
});

// 7. Classic mode remains unchanged (1 wicket per innings, no ball cap, 2-innings chase)
runTest('Classic mode rules remain unchanged', () => {
  let state = createMatchState('batting');
  assert.equal(state.mode, GAME_MODES.CLASSIC);
  assert.equal(state.maxWickets, 1);
  assert.equal(state.ballsLeft, null);

  // Play 8 balls without getting out (proving no 6-ball cap in Classic)
  for (let i = 0; i < 8; i += 1) {
    const turn = playBall(state, 1, 2);
    state = turn.state;
    assert.equal(turn.inningsEnded, false);
    assert.equal(state.balls[i].mode, GAME_MODES.CLASSIC);
  }
  assert.equal(state.playerScore, 8);

  // Single wicket ends 1st innings (target = 9)
  const outTurn = playBall(state, 4, 4);
  assert.equal(outTurn.inningsEnded, true);
  assert.equal(outTurn.state.innings, 2);
  assert.equal(outTurn.state.target, 9);

  // CPU chases 9 in 2nd innings -> CPU wins
  state = playBall(outTurn.state, 1, 6).state;
  const cpuWinTurn = playBall(state, 1, 4);
  assert.equal(cpuWinTurn.inningsEnded, true);
  assert.equal(cpuWinTurn.state.isMatchOver, true);
  assert.equal(cpuWinTurn.matchResult.status, 'lost');
});

console.log('All Part 5A gameLogic tests passed!');