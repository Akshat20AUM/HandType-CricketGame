import { ScreenManager } from './screenManager.js';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, applyReducedMotionClass } from './settings.js';
import { preloadAssets } from './preloader.js';
import { resolveToss, createMatchState, playBall } from './gameLogic.js';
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

// Match State
let matchState = null;
let pendingCpuRole = null;
let isAnimatingTurn = false;
let displayedScore = 0;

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
  draftSettings = { ...activeSettings };
  renderSettingsControls(draftSettings);
  router.show('settings');
}

sliderMusic?.addEventListener('input', () => {
  draftSettings.musicVolume = Number(sliderMusic.value);
  valMusic.textContent = `${draftSettings.musicVolume}%`;
  updateSliderFill(sliderMusic, '#3ae028');
});

sliderSfx?.addEventListener('input', () => {
  draftSettings.sfxVolume = Number(sliderSfx.value);
  valSfx.textContent = `${draftSettings.sfxVolume}%`;
  updateSliderFill(sliderSfx, '#1ea8ff');
});

toggleMute?.addEventListener('click', () => {
  draftSettings.muted = !draftSettings.muted;
  syncToggleVisual(toggleMute, draftSettings.muted);
});

toggleMotion?.addEventListener('click', () => {
  draftSettings.reducedMotion = !draftSettings.reducedMotion;
  syncToggleVisual(toggleMotion, draftSettings.reducedMotion);
});

document.getElementById('btn-reset-settings')?.addEventListener('click', () => {
  draftSettings = { ...DEFAULT_SETTINGS };
  renderSettingsControls(draftSettings);
});

document.getElementById('btn-apply-settings')?.addEventListener('click', () => {
  activeSettings = { ...draftSettings };
  saveSettings(activeSettings);
  applyReducedMotionClass(activeSettings.reducedMotion);
  router.show(previousScreenBeforeSettings);
});

document.getElementById('btn-settings-back')?.addEventListener('click', () => {
  router.show(previousScreenBeforeSettings);
});

// =========================================================
// START -> LOADING -> MENU NAVIGATION
// =========================================================
const loadBarFill = document.getElementById('load-bar-fill');
const loadBarWrapper = document.getElementById('load-bar-wrapper');
const loadPercent = document.getElementById('load-percent');

function beginLoadingSequence() {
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
    <p><strong>1. Coin Toss:</strong> Call Heads or Tails. Winner chooses to Bat or Bowl first.</p>
    <p><strong>2. 3, 2, 1, Show!</strong> Pick a number from <strong>0 to 6</strong>. Both hands reveal together.</p>
    <p><strong>3. Runs & Outs:</strong> Matching numbers = <strong>OUT!</strong> Different numbers = batter scores their pick.</p>
    <p><strong>4. The Chase:</strong> Beat the 1st innings target in the 2nd innings to win!</p>
    `
  );
});

const showHistory = () =>
  openInfoModal('Match History', `<p>No saved matches yet. Select <strong>Classic Now</strong> to play!</p>`);

document.getElementById('btn-start-trophy')?.addEventListener('click', showHistory);
document.getElementById('btn-open-history')?.addEventListener('click', showHistory);
document.getElementById('btn-close-info')?.addEventListener('click', () => router.closeModal('modal-info'));

document.getElementById('btn-menu-back')?.addEventListener('click', () => router.show('start'));
document.getElementById('btn-open-modes')?.addEventListener('click', () => router.openModal('modal-select-mode'));
document.getElementById('btn-close-modes')?.addEventListener('click', () => router.closeModal('modal-select-mode'));
document.getElementById('btn-open-settings')?.addEventListener('click', () => openSettingsFrom('menu'));

// =========================================================
// TOSS SCREEN CONTROLLER
// =========================================================
function openTossScreen() {
  matchState = null;
  pendingCpuRole = null;
  isAnimatingTurn = false;

  const tossMessageText = document.getElementById('toss-message-text');
  const tossCallGroup = document.getElementById('toss-call-group');
  const tossChoiceGroup = document.getElementById('toss-choice-group');
  const btnCpuProceed = document.getElementById('btn-cpu-proceed');
  const tossCoin3d = document.getElementById('toss-coin-3d');
  const tossGlow = document.getElementById('toss-glow');

  if (tossMessageText) tossMessageText.textContent = 'Call Heads or Tails!';
  if (tossCallGroup) tossCallGroup.hidden = false;
  if (tossChoiceGroup) tossChoiceGroup.hidden = true;
  if (btnCpuProceed) btnCpuProceed.hidden = true;
  if (tossGlow) tossGlow.hidden = true;
  if (tossCoin3d) tossCoin3d.style.transform = 'rotateY(0deg)';

  router.closeAllModals();
  router.show('toss');
}

document.getElementById('btn-mode-classic')?.addEventListener('click', openTossScreen);
document.getElementById('btn-toss-back')?.addEventListener('click', () => router.show('menu'));

document.getElementById('toss-call-group')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-call]');
  if (!btn || isAnimatingTurn) return;

  isAnimatingTurn = true;
  const call = btn.dataset.call;

  const tossMessageText = document.getElementById('toss-message-text');
  const tossCallGroup = document.getElementById('toss-call-group');
  const tossChoiceGroup = document.getElementById('toss-choice-group');
  const btnCpuProceed = document.getElementById('btn-cpu-proceed');

  // 1. Decide toss outcome immediately via pure logic
  const toss = resolveToss(call);
  if (tossCallGroup) tossCallGroup.hidden = true;
  if (tossMessageText) tossMessageText.textContent = `Flipping coin... You called ${call.toUpperCase()}!`;

  // 2. Play 3D flip animation + glow burst
  await animateCoinFlip({
    coinResult: toss.coinResult,
    reducedMotion: activeSettings.reducedMotion,
  });

  // 3. Display result and Bat/Bowl options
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
  startMatchArena(btn.dataset.role);
});

document.getElementById('btn-cpu-proceed')?.addEventListener('click', () => {
  if (pendingCpuRole) startMatchArena(pendingCpuRole);
});

// =========================================================
// MAIN GAME ARENA & 3-2-1-SHOW REVEAL
// =========================================================
const hudInnings = document.getElementById('hud-innings');
const hudRole = document.getElementById('hud-role');
const hudScore = document.getElementById('hud-score');
const hudTargetPill = document.getElementById('hud-target-pill');
const hudTarget = document.getElementById('hud-target');
const hudBalls = document.getElementById('hud-balls');
const arenaStatus = document.getElementById('arena-status-banner');
const numPadButtons = document.querySelectorAll('.arcade-num-btn');
const btnNextInnings = document.getElementById('btn-next-innings');

function setNumpadDisabled(disabled) {
  numPadButtons.forEach((btn) => {
    btn.disabled = disabled;
  });
}

function startMatchArena(playerInitialRole) {
  matchState = createMatchState(playerInitialRole);
  displayedScore = 0;
  if (hudScore) hudScore.textContent = '0';
  if (btnNextInnings) btnNextInnings.hidden = true;
  setNumpadDisabled(false);

  document.getElementById('img-hand-player').src = 'assets/hands/hand_blue_0.webp';
  document.getElementById('img-hand-cpu').src = 'assets/hands/hand_red_0.webp';
  document.getElementById('label-pick-player').textContent = '-';
  document.getElementById('label-pick-cpu').textContent = '-';

  if (arenaStatus) {
    arenaStatus.textContent =
      playerInitialRole === 'batting'
        ? 'You are Batting! Pick a number (0–6).'
        : 'You are Bowling! Match the CPU number to take a wicket.';
  }

  updateArenaHUD(false);
  router.show('game');
}

function updateArenaHUD(animateCounter = true) {
  if (!matchState) return;
  if (hudInnings) hudInnings.textContent = matchState.innings === 1 ? '1st Innings' : '2nd Innings';
  if (hudRole) hudRole.textContent = matchState.playerRole === 'batting' ? 'Batting' : 'Bowling';

  const nextScore = matchState.playerRole === 'batting' ? matchState.playerScore : matchState.cpuScore;
  if (hudScore) {
    if (animateCounter) {
      animateScoreTick(hudScore, displayedScore, nextScore, activeSettings.reducedMotion);
    } else {
      hudScore.textContent = String(nextScore);
    }
  }
  displayedScore = nextScore;

  if (hudBalls) {
    hudBalls.textContent = String(matchState.balls.filter((b) => b.innings === matchState.innings).length);
  }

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

  isAnimatingTurn = true;
  setNumpadDisabled(true);

  const pressedBtn = document.querySelector(`.arcade-num-btn[data-num="${pick}"]`);
  if (pressedBtn) {
    pressedBtn.classList.add('is-pressed');
    setTimeout(() => pressedBtn.classList.remove('is-pressed'), 250);
  }

  const turn = playBall(matchState, pick);
  matchState = turn.state;

  if (arenaStatus) arenaStatus.textContent = '3... 2... 1...';

  await playHandReveal({
    playerPick: turn.ball.playerPick,
    cpuPick: turn.ball.cpuPick,
    reducedMotion: activeSettings.reducedMotion,
  });

  updateArenaHUD(true);

  if (turn.ball.isOut) {
    triggerOutEffects(activeSettings.reducedMotion);
    if (arenaStatus) {
      arenaStatus.textContent =
        turn.ball.playerRole === 'batting'
          ? `OUT! Both showed ${turn.ball.playerPick}!`
          : `WICKET! You caught the CPU on ${turn.ball.playerPick}!`;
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

  if (turn.matchResult) {
    setTimeout(() => {
      isAnimatingTurn = false;
      showResultScreen(turn.matchResult);
    }, 1150);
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

document.getElementById('btn-game-exit')?.addEventListener('click', () => {
  isAnimatingTurn = false;
  router.show('menu');
});

// =========================================================
// RESULT SCREEN (YOU WON / CPU WON / CSS DRAW BANNER)
// =========================================================
function showResultScreen(result) {
  const bannerImg = document.getElementById('img-result-banner');
  const drawBanner = document.getElementById('css-draw-banner');

  if (result.status === 'won') {
    bannerImg.src = 'assets/banners/you_won.webp';
    bannerImg.hidden = false;
    drawBanner.hidden = true;
    triggerSixConfetti(activeSettings.reducedMotion);
  } else if (result.status === 'lost') {
    bannerImg.src = 'assets/banners/cpu_won.webp';
    bannerImg.hidden = false;
    drawBanner.hidden = true;
  } else {
    bannerImg.hidden = true;
    drawBanner.hidden = false;
  }

  document.getElementById('result-margin-text').textContent = result.margin;
  document.getElementById('res-player-score').textContent = String(result.playerScore);
  document.getElementById('res-cpu-score').textContent = String(result.cpuScore);

  router.show('result');
}

document.getElementById('btn-play-again')?.addEventListener('click', openTossScreen);
document.getElementById('btn-result-menu')?.addEventListener('click', () => router.show('menu'));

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