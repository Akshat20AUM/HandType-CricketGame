import { ScreenManager } from './screenManager.js';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, applyReducedMotionClass } from './settings.js';
import { preloadAssets } from './preloader.js';
import {
  GAME_MODES,
  resolveToss,
  createMatchState,
  playBall,
  tickTimedClock,
  finishTimedMatch,
} from './gameLogic.js';
import { audio } from './audioManager.js';
import {
  animateCoinFlip,
  playHandReveal,
  animateScoreTick,
  triggerOutEffects,
  triggerRunSticker,
  triggerSixConfetti,
} from './effects.js';

const router = new ScreenManager(['start', 'loading', 'menu', 'settings', 'toss', 'game', 'result']);
let activeSettings = loadSettings();
let draftSettings = { ...activeSettings };
let previousScreenBeforeSettings = 'menu';

applyReducedMotionClass(activeSettings.reducedMotion);
audio.init(activeSettings);
window.audio = audio;

// Match & Mode State
let selectedMode = GAME_MODES.CLASSIC;
let matchState = null;
let pendingCpuRole = null;
let isAnimatingTurn = false;
let displayedScore = 0;

// Timed Mode Clock State
let timedRafId = null;
let lastFrameTimestamp = null;
let isTimedPaused = false;
let lastWarnedSecond = null;

// =========================================================
// GLOBAL UI BUTTON CLICK SOUND
// =========================================================
document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  if (btn.classList.contains('arcade-num-btn') || btn.dataset.call) return;
  audio.playSfx('click');
});

// =========================================================
// SETTINGS CONTROLS (Volume Sliders, Mute & Reduced Motion)
// =========================================================
const sliderMusic = document.getElementById('slider-music');
const sliderSfx = document.getElementById('slider-sfx');
const valMusic = document.getElementById('val-music');
const valSfx = document.getElementById('val-sfx');
const toggleMute = document.getElementById('toggle-mute');
const toggleMotion = document.getElementById('toggle-motion');

function updateSliderFill(slider, colorHex) {
  if (!slider) return;
  const pct = slider.value;
  slider.style.background = `linear-gradient(90deg, ${colorHex} 0%, ${colorHex} ${pct}%, #384e66 ${pct}%, #384e66 100%)`;
}

function syncToggleVisual(btn, isOn) {
  if (!btn) return;
  btn.setAttribute('aria-checked', String(isOn));
  const txt = btn.querySelector('.toggle-text');
  if (txt) txt.textContent = isOn ? 'ON' : 'OFF';
}

function renderSettingsControls(settings) {
  if (!sliderMusic || !sliderSfx) return;
  sliderMusic.value = settings.musicVolume;
  sliderSfx.value = settings.sfxVolume;
  valMusic.textContent = `${settings.musicVolume}%`;
  valSfx.textContent = `${settings.sfxVolume}%`;

  syncToggleVisual(toggleMute, settings.muted);
  syncToggleVisual(toggleMotion, settings.reducedMotion);

  updateSliderFill(sliderMusic, '#3ae028');
  updateSliderFill(sliderSfx, '#1ea8ff');
}

function openSettingsFrom(origin) {
  previousScreenBeforeSettings = origin;
  if (origin === 'game') {
    pauseTimedClock();
  }
  draftSettings = { ...activeSettings };
  renderSettingsControls(draftSettings);
  router.show('settings');
}

function returnFromSettings() {
  router.show(previousScreenBeforeSettings);
  if (previousScreenBeforeSettings === 'game' && !document.hidden) {
    resumeTimedClock();
  }
}

sliderMusic?.addEventListener('input', () => {
  draftSettings.musicVolume = Number(sliderMusic.value);
  valMusic.textContent = `${draftSettings.musicVolume}%`;
  updateSliderFill(sliderMusic, '#3ae028');
  audio.applySettings(draftSettings);
});

sliderSfx?.addEventListener('input', () => {
  draftSettings.sfxVolume = Number(sliderSfx.value);
  valSfx.textContent = `${draftSettings.sfxVolume}%`;
  updateSliderFill(sliderSfx, '#1ea8ff');
  audio.applySettings(draftSettings);
});

toggleMute?.addEventListener('click', () => {
  draftSettings.muted = !draftSettings.muted;
  syncToggleVisual(toggleMute, draftSettings.muted);
  audio.applySettings(draftSettings);
});

toggleMotion?.addEventListener('click', () => {
  draftSettings.reducedMotion = !draftSettings.reducedMotion;
  syncToggleVisual(toggleMotion, draftSettings.reducedMotion);
});

document.getElementById('btn-reset-settings')?.addEventListener('click', () => {
  draftSettings = { ...DEFAULT_SETTINGS };
  renderSettingsControls(draftSettings);
  audio.applySettings(draftSettings);
});

document.getElementById('btn-apply-settings')?.addEventListener('click', () => {
  activeSettings = { ...draftSettings };
  saveSettings(activeSettings);
  applyReducedMotionClass(activeSettings.reducedMotion);
  audio.applySettings(activeSettings);
  returnFromSettings();
});

document.getElementById('btn-settings-back')?.addEventListener('click', () => {
  audio.applySettings(activeSettings);
  returnFromSettings();
});

// =========================================================
// START -> LOADING -> MENU NAVIGATION
// =========================================================
const loadBarFill = document.getElementById('load-bar-fill');
const loadBarWrapper = document.getElementById('load-bar-wrapper');
const loadPercent = document.getElementById('load-percent');

function beginLoadingSequence() {
  audio.unlockAndStartMusic();
  router.show('loading');
  preloadAssets({
    onProgress(pct) {
      if (loadBarFill) loadBarFill.style.width = `${pct}%`;
      if (loadBarWrapper) loadBarWrapper.setAttribute('aria-valuenow', String(pct));
      if (loadPercent) loadPercent.textContent = `${pct}%`;
    },
    onComplete() {
      router.show('menu');
    },
  });
}

document.getElementById('btn-tap-play')?.addEventListener('click', beginLoadingSequence);
document.getElementById('btn-start-settings')?.addEventListener('click', () => openSettingsFrom('start'));

// Info Modals
const infoTitle = document.getElementById('modal-info-title');
const infoBody = document.getElementById('modal-info-body');

function openInfoModal(title, html) {
  if (infoTitle) infoTitle.textContent = title;
  if (infoBody) infoBody.innerHTML = html;
  router.openModal('modal-info');
}

document.getElementById('btn-start-rules')?.addEventListener('click', () => {
  openInfoModal(
    'How to Play',
    `
    <p><strong>Classic Now:</strong> Toss for Bat/Bowl, 1 wicket per side, chase the target.</p>
    <p><strong>Timed (60s):</strong> Solo score attack! 60 seconds and 3 wickets to score as many runs as possible.</p>
    <p><strong>Super Over:</strong> Toss for Bat/Bowl, 6 balls and 2 wickets per side. Level scores end in a Draw!</p>
    <p><strong>Rule:</strong> Pick <strong>0 to 6</strong>. Same number = OUT; different numbers = batter scores their pick.</p>
    `
  );
});

const showHistory = () =>
  openInfoModal('Match History', `<p>Select <strong>Classic Now</strong>, <strong>Timed</strong>, or <strong>Super Over</strong> to play!</p>`);

document.getElementById('btn-start-trophy')?.addEventListener('click', showHistory);
document.getElementById('btn-open-history')?.addEventListener('click', showHistory);
document.getElementById('btn-close-info')?.addEventListener('click', () => router.closeModal('modal-info'));

document.getElementById('btn-menu-back')?.addEventListener('click', () => router.show('start'));
document.getElementById('btn-open-modes')?.addEventListener('click', () => router.openModal('modal-select-mode'));
document.getElementById('btn-close-modes')?.addEventListener('click', () => router.closeModal('modal-select-mode'));
document.getElementById('btn-open-settings')?.addEventListener('click', () => openSettingsFrom('menu'));

// =========================================================
// MODE LAUNCHERS & TOSS SCREEN CONTROLLER
// =========================================================
function launchSelectedMode(mode) {
  selectedMode = mode;
  stopTimedClock();
  router.closeAllModals();

  if (mode === GAME_MODES.TIMED) {
    // Timed mode has no toss and no chase — start solo batting immediately
    startMatchArena('batting', GAME_MODES.TIMED);
  } else {
    openTossScreen(mode);
  }
}

function openTossScreen(mode = selectedMode) {
  selectedMode = mode;
  matchState = null;
  pendingCpuRole = null;
  isAnimatingTurn = false;
  stopTimedClock();

  const tossMessageText = document.getElementById('toss-message-text');
  const tossCallGroup = document.getElementById('toss-call-group');
  const tossChoiceGroup = document.getElementById('toss-choice-group');
  const btnCpuProceed = document.getElementById('btn-cpu-proceed');
  const tossCoin3d = document.getElementById('toss-coin-3d');
  const tossGlow = document.getElementById('toss-glow');

  const modeTitle = mode === GAME_MODES.SUPER_OVER ? 'Super Over Toss: ' : '';
  if (tossMessageText) tossMessageText.textContent = `${modeTitle}Call Heads or Tails!`;
  if (tossCallGroup) tossCallGroup.hidden = false;
  if (tossChoiceGroup) tossChoiceGroup.hidden = true;
  if (btnCpuProceed) btnCpuProceed.hidden = true;
  if (tossGlow) tossGlow.hidden = true;
  if (tossCoin3d) tossCoin3d.style.transform = 'rotateY(0deg)';

  router.closeAllModals();
  router.show('toss');
}

document.getElementById('btn-mode-classic')?.addEventListener('click', () => launchSelectedMode(GAME_MODES.CLASSIC));
document.getElementById('btn-mode-timed')?.addEventListener('click', () => launchSelectedMode(GAME_MODES.TIMED));
document.getElementById('btn-mode-super-over')?.addEventListener('click', () => launchSelectedMode(GAME_MODES.SUPER_OVER));

document.getElementById('btn-toss-back')?.addEventListener('click', () => router.show('menu'));

document.getElementById('toss-call-group')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-call]');
  if (!btn || isAnimatingTurn) return;

  isAnimatingTurn = true;
  const call = btn.dataset.call;
  audio.playSfx(call === 'tails' ? 'tails' : 'heads');

  const tossMessageText = document.getElementById('toss-message-text');
  const tossCallGroup = document.getElementById('toss-call-group');
  const tossChoiceGroup = document.getElementById('toss-choice-group');
  const btnCpuProceed = document.getElementById('btn-cpu-proceed');

  const toss = resolveToss(call);
  if (tossCallGroup) tossCallGroup.hidden = true;
  if (tossMessageText) tossMessageText.textContent = `Flipping coin... You called ${call.toUpperCase()}!`;

  await animateCoinFlip({
    coinResult: toss.coinResult,
    reducedMotion: activeSettings.reducedMotion,
  });

  if (toss.winner === 'player') {
    if (tossMessageText) {
      tossMessageText.textContent = `It's ${toss.coinResult.toUpperCase()}! You won the toss! Choose your option...`;
    }
    if (tossChoiceGroup) tossChoiceGroup.hidden = false;
  } else {
    pendingCpuRole = toss.playerInitialRole;
    const cpuAction = pendingCpuRole === 'bowling' ? 'Bat' : 'Bowl';
    if (tossMessageText) {
      tossMessageText.textContent = `CPU won the toss (${toss.coinResult.toUpperCase()}) and chose to ${cpuAction} first.`;
    }
    if (btnCpuProceed) btnCpuProceed.hidden = false;
  }

  isAnimatingTurn = false;
});

document.getElementById('toss-choice-group')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-role]');
  if (!btn) return;
  startMatchArena(btn.dataset.role, selectedMode);
});

document.getElementById('btn-cpu-proceed')?.addEventListener('click', () => {
  if (pendingCpuRole) startMatchArena(pendingCpuRole, selectedMode);
});

// =========================================================
// TIMED MODE CONTINUOUS CLOCK (PAUSES ON SETTINGS OR TAB HIDE)
// =========================================================
const hudTimerPill = document.getElementById('hud-timer-pill');
const hudTimer = document.getElementById('hud-timer');

function updateTimerVisual() {
  if (!matchState || matchState.mode !== GAME_MODES.TIMED || !hudTimerPill || !hudTimer) {
    if (hudTimerPill) hudTimerPill.hidden = true;
    return;
  }

  hudTimerPill.hidden = false;
  const secsLeft = Math.max(0, Math.ceil(matchState.timeLeft));
  hudTimer.textContent = `${secsLeft}s`;

  const isLastTenSeconds = secsLeft <= 10 && secsLeft > 0;
  hudTimerPill.classList.toggle('timer-warning', isLastTenSeconds || secsLeft === 0);

  if (isLastTenSeconds && lastWarnedSecond !== secsLeft) {
    lastWarnedSecond = secsLeft;
    audio.playSfx('timerWarning');
  }
}

function stopTimedClock() {
  if (timedRafId !== null) {
    cancelAnimationFrame(timedRafId);
    timedRafId = null;
  }
  lastFrameTimestamp = null;
  isTimedPaused = false;
  lastWarnedSecond = null;
}

function pauseTimedClock() {
  if (matchState?.mode !== GAME_MODES.TIMED || matchState.isMatchOver) return;
  isTimedPaused = true;
  lastFrameTimestamp = null;
}

function resumeTimedClock() {
  if (matchState?.mode !== GAME_MODES.TIMED || matchState.isMatchOver) return;
  if (router.currentScreen !== 'game' || document.hidden) return;
  isTimedPaused = false;
  lastFrameTimestamp = performance.now();
  if (timedRafId === null) {
    timedRafId = requestAnimationFrame(stepTimedClock);
  }
}

function stepTimedClock(now) {
  if (!matchState || matchState.mode !== GAME_MODES.TIMED || matchState.isMatchOver) {
    timedRafId = null;
    return;
  }

  if (isTimedPaused || document.hidden || router.currentScreen !== 'game') {
    lastFrameTimestamp = null;
    timedRafId = requestAnimationFrame(stepTimedClock);
    return;
  }

  if (lastFrameTimestamp === null) {
    lastFrameTimestamp = now;
  }

  const deltaSeconds = (now - lastFrameTimestamp) / 1000;
  lastFrameTimestamp = now;

  const ticked = tickTimedClock(matchState, deltaSeconds);
  matchState = ticked.state;
  updateTimerVisual();

  if (ticked.timeExpired) {
    timedRafId = null;
    // If a ball reveal is currently in flight, let that ball finish and count first!
    if (!isAnimatingTurn) {
      setNumpadDisabled(true);
      const finished = finishTimedMatch(matchState);
      matchState = finished.state;
      if (arenaStatus) arenaStatus.textContent = "Time's up!";
      setTimeout(() => showResultScreen(finished.matchResult), 650);
    }
    return;
  }

  timedRafId = requestAnimationFrame(stepTimedClock);
}

function startTimedClock() {
  stopTimedClock();
  updateTimerVisual();
  lastFrameTimestamp = performance.now();
  timedRafId = requestAnimationFrame(stepTimedClock);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pauseTimedClock();
  } else {
    resumeTimedClock();
  }
});

// =========================================================
// MAIN GAME ARENA & REVEAL SEQUENCE
// =========================================================
const hudInnings = document.getElementById('hud-innings');
const hudRole = document.getElementById('hud-role');
const hudScore = document.getElementById('hud-score');
const hudWicketsPill = document.getElementById('hud-wickets-pill');
const hudWickets = document.getElementById('hud-wickets');
const hudTargetPill = document.getElementById('hud-target-pill');
const hudTarget = document.getElementById('hud-target');
const hudBallsLabel = document.getElementById('hud-balls-label');
const hudBalls = document.getElementById('hud-balls');
const arenaStatus = document.getElementById('arena-status-banner');
const numPadButtons = document.querySelectorAll('.arcade-num-btn');
const btnNextInnings = document.getElementById('btn-next-innings');

function setNumpadDisabled(disabled) {
  numPadButtons.forEach((btn) => {
    btn.disabled = disabled;
  });
}

function startMatchArena(playerInitialRole, mode = selectedMode) {
  selectedMode = mode;
  matchState = createMatchState(playerInitialRole, mode);
  displayedScore = 0;
  isAnimatingTurn = false;

  if (hudScore) hudScore.textContent = '0';
  if (btnNextInnings) btnNextInnings.hidden = true;
  setNumpadDisabled(false);

  document.getElementById('img-hand-player').src = 'assets/hands/hand_blue_0.webp';
  document.getElementById('img-hand-cpu').src = 'assets/hands/hand_red_0.webp';
  document.getElementById('label-pick-player').textContent = '-';
  document.getElementById('label-pick-cpu').textContent = '-';

  if (arenaStatus) {
    if (mode === GAME_MODES.TIMED) {
      arenaStatus.textContent = '60s Timed Attack! Score fast — 3 wickets in hand!';
    } else if (mode === GAME_MODES.SUPER_OVER) {
      arenaStatus.textContent =
        playerInitialRole === 'batting'
          ? 'Super Over Batting! 6 balls & 2 wickets.'
          : 'Super Over Bowling! 6 balls to take 2 wickets.';
    } else {
      arenaStatus.textContent =
        playerInitialRole === 'batting'
          ? 'You are Batting! Pick a number (0–6).'
          : 'You are Bowling! Match the CPU number to take a wicket.';
    }
  }

  updateArenaHUD(false);
  router.show('game');

  if (mode === GAME_MODES.TIMED) {
    startTimedClock();
  } else {
    stopTimedClock();
    if (hudTimerPill) hudTimerPill.hidden = true;
  }
}

function updateArenaHUD(animateCounter = true) {
  if (!matchState) return;

  if (hudInnings && hudRole) {
    if (matchState.mode === GAME_MODES.TIMED) {
      hudInnings.textContent = 'Timed';
      hudRole.textContent = 'Solo Attack';
    } else if (matchState.mode === GAME_MODES.SUPER_OVER) {
      hudInnings.textContent = matchState.innings === 1 ? 'Super Over • 1st' : 'Super Over • 2nd';
      hudRole.textContent = matchState.playerRole === 'batting' ? 'Batting' : 'Bowling';
    } else {
      hudInnings.textContent = matchState.innings === 1 ? '1st Innings' : '2nd Innings';
      hudRole.textContent = matchState.playerRole === 'batting' ? 'Batting' : 'Bowling';
    }
  }

  const nextScore = matchState.playerRole === 'batting' ? matchState.playerScore : matchState.cpuScore;
  if (hudScore) {
    if (animateCounter) {
      animateScoreTick(hudScore, displayedScore, nextScore, activeSettings.reducedMotion);
    } else {
      hudScore.textContent = String(nextScore);
    }
  }
  displayedScore = nextScore;

  // Wickets Left pill (shown in Timed and Super Over)
  if (hudWicketsPill && hudWickets) {
    if (matchState.mode === GAME_MODES.TIMED || matchState.mode === GAME_MODES.SUPER_OVER) {
      hudWicketsPill.hidden = false;
      hudWickets.textContent = String(matchState.wicketsLeft);
    } else {
      hudWicketsPill.hidden = true;
    }
  }

  // Balls Left (Super Over) vs Balls Faced (Classic & Timed)
  if (hudBallsLabel && hudBalls) {
    if (matchState.mode === GAME_MODES.SUPER_OVER && matchState.ballsLeft !== null) {
      hudBallsLabel.textContent = 'BALLS LEFT';
      hudBalls.textContent = String(matchState.ballsLeft);
    } else {
      hudBallsLabel.textContent = 'BALLS';
      hudBalls.textContent = String(matchState.ballsBowledInInnings);
    }
  }

  // Target pill (2nd innings of Classic & Super Over)
  if (hudTargetPill && hudTarget) {
    if (matchState.innings === 2 && matchState.target !== null) {
      hudTargetPill.hidden = false;
      hudTarget.textContent = String(matchState.target);
    } else {
      hudTargetPill.hidden = true;
    }
  }
}

async function handleNumberSelection(pick) {
  if (!matchState || matchState.isMatchOver || isAnimatingTurn || (btnNextInnings && !btnNextInnings.hidden)) return;
  if (matchState.mode === GAME_MODES.TIMED && matchState.isTimeUp) return;

  isAnimatingTurn = true;
  setNumpadDisabled(true);

  const pressedBtn = document.querySelector(`.arcade-num-btn[data-num="${pick}"]`);
  if (pressedBtn) {
    pressedBtn.classList.add('is-pressed');
    setTimeout(() => pressedBtn.classList.remove('is-pressed'), 250);
  }

  // 1. Resolve the ball immediately; if Timed clock expires during reveal, matchState.isTimeUp will be true on re-evaluation
  const turn = playBall(matchState, pick);
  matchState = {
    ...turn.state,
    isTimeUp: matchState.isTimeUp || turn.state.isTimeUp,
  };

  const isTimed = matchState.mode === GAME_MODES.TIMED;
  if (arenaStatus) {
    arenaStatus.textContent = isTimed ? 'Quick clash!' : '3... 2... 1...';
  }

  // 2. Fast reveal (~0.5s) for Timed mode; normal 3, 2, 1 reveal for Classic & Super Over
  await playHandReveal({
    playerPick: turn.ball.playerPick,
    cpuPick: turn.ball.cpuPick,
    isOut: turn.ball.isOut,
    runs: turn.ball.runs,
    reducedMotion: activeSettings.reducedMotion,
    fastReveal: isTimed,
  });

  // If the Timed clock hit zero while this reveal was finishing, finalize the ball and conclude Timed mode
  let finalResult = turn.matchResult;
  if (isTimed && matchState.isTimeUp && !finalResult) {
    const finished = finishTimedMatch(matchState);
    matchState = finished.state;
    finalResult = finished.matchResult;
  }

  updateArenaHUD(true);

  if (turn.ball.isOut) {
    triggerOutEffects(activeSettings.reducedMotion);
    if (arenaStatus) {
      if (isTimed) {
        arenaStatus.textContent = `WICKET! Matched ${turn.ball.playerPick} — ${matchState.wicketsLeft} left!`;
      } else {
        arenaStatus.textContent =
          turn.ball.playerRole === 'batting'
            ? `OUT! Both showed ${turn.ball.playerPick}!`
            : `WICKET! You caught the CPU on ${turn.ball.playerPick}!`;
      }
    }
  } else {
    triggerRunSticker(turn.ball.runs, activeSettings.reducedMotion);
    if (turn.ball.runs === 6) {
      triggerSixConfetti(activeSettings.reducedMotion);
    }
    const scorer = turn.ball.playerRole === 'batting' ? 'You' : 'CPU';
    const shout = turn.ball.runs === 6 ? 'MASSIVE SIX! ' : turn.ball.runs === 4 ? 'CRACKING FOUR! ' : '';
    if (arenaStatus) {
      arenaStatus.textContent = `${shout}${scorer} scored ${turn.ball.runs} run${turn.ball.runs === 1 ? '' : 's'}!`;
    }
  }

  if (finalResult) {
    stopTimedClock();
    setTimeout(() => {
      isAnimatingTurn = false;
      showResultScreen(finalResult);
    }, isTimed ? 750 : 1150);
  } else if (turn.inningsEnded) {
    if (arenaStatus) arenaStatus.textContent += ` Target to chase: ${matchState.target}!`;
    if (btnNextInnings) btnNextInnings.hidden = false;
    isAnimatingTurn = false;
  } else {
    setNumpadDisabled(false);
    isAnimatingTurn = false;
  }
}

document.getElementById('number-pad')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-num]');
  if (btn) handleNumberSelection(Number(btn.dataset.num));
});

btnNextInnings?.addEventListener('click', () => {
  btnNextInnings.hidden = true;
  displayedScore = 0;
  if (hudScore) hudScore.textContent = '0';
  document.getElementById('img-hand-player').src = 'assets/hands/hand_blue_0.webp';
  document.getElementById('img-hand-cpu').src = 'assets/hands/hand_red_0.webp';
  document.getElementById('label-pick-player').textContent = '-';
  document.getElementById('label-pick-cpu').textContent = '-';
  setNumpadDisabled(false);

  if (arenaStatus) {
    arenaStatus.textContent =
      matchState.playerRole === 'batting'
        ? `2nd Innings: Chase ${matchState.target} runs!`
        : `2nd Innings: Defend ${matchState.target - 1} runs!`;
  }
  updateArenaHUD(false);
});

document.getElementById('btn-game-settings')?.addEventListener('click', () => {
  openSettingsFrom('game');
});

document.getElementById('btn-game-exit')?.addEventListener('click', () => {
  isAnimatingTurn = false;
  stopTimedClock();
  router.show('menu');
});

// =========================================================
// RESULT SCREEN (CLASSIC, SUPER OVER & TIMED SCORE SUMMARY)
// =========================================================
function showResultScreen(result) {
  const bannerImg = document.getElementById('img-result-banner');
  const drawBanner = document.getElementById('css-draw-banner');
  const timedBanner = document.getElementById('css-timed-banner');
  const versusGrid = document.getElementById('result-versus-grid');
  const timedGrid = document.getElementById('result-timed-grid');

  if (result.mode === GAME_MODES.TIMED) {
    bannerImg.hidden = true;
    drawBanner.hidden = true;
    timedBanner.hidden = false;
    versusGrid.hidden = true;
    timedGrid.hidden = false;

    document.getElementById('res-timed-score').textContent = String(result.playerScore);
    document.getElementById('res-timed-best').textContent = String(result.bestScore);
    document.getElementById('res-timed-wickets').textContent = `${result.wicketsLost} / 3`;
    document.getElementById('res-timed-balls').textContent = String(result.ballsFaced);

    if (result.playerScore > 0 && result.playerScore >= result.bestScore) {
      audio.playSfx('win');
      triggerSixConfetti(activeSettings.reducedMotion);
    }
  } else {
    timedBanner.hidden = true;
    timedGrid.hidden = true;
    versusGrid.hidden = false;

    if (result.status === 'won') {
      bannerImg.src = 'assets/banners/you_won.webp';
      bannerImg.hidden = false;
      drawBanner.hidden = true;
      audio.playSfx('win');
      triggerSixConfetti(activeSettings.reducedMotion);
    } else if (result.status === 'lost') {
      bannerImg.src = 'assets/banners/cpu_won.webp';
      bannerImg.hidden = false;
      drawBanner.hidden = true;
      audio.playSfx('lose');
    } else {
      bannerImg.hidden = true;
      drawBanner.hidden = false;
    }

    document.getElementById('res-player-score').textContent = String(result.playerScore);
    document.getElementById('res-cpu-score').textContent = String(result.cpuScore);
  }

  document.getElementById('result-margin-text').textContent = result.margin;
  router.show('result');
}

document.getElementById('btn-play-again')?.addEventListener('click', () => {
  launchSelectedMode(selectedMode);
});

document.getElementById('btn-result-menu')?.addEventListener('click', () => {
  stopTimedClock();
  router.show('menu');
});

// =========================================================
// KEYBOARD SUPPORT (Enter/Space on Start, Esc Modals, 0–6 Arena)
// =========================================================
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    router.closeAllModals();
    return;
  }

  if (router.currentScreen === 'start' && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    beginLoadingSequence();
    return;
  }

  if (router.currentScreen === 'game' && e.key >= '0' && e.key <= '6') {
    handleNumberSelection(Number(e.key));
  }
});

// Initialize settings visuals on boot
renderSettingsControls(activeSettings);