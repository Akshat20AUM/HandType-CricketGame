import { audio, AUDIO_MANIFEST } from './audioManager.js';

const HAND_ASSETS = [];
for (let n = 0; n <= 6; n += 1) {
  HAND_ASSETS.push(`assets/hands/hand_blue_${n}.webp`);
  HAND_ASSETS.push(`assets/hands/hand_red_${n}.webp`);
}

const IMAGE_ASSETS = [
  'assets/images/stadium-bg.png',
  'assets/images/logo.png',
  'assets/images/bat-stumps.png',
  'assets/images/ball.png',
  'assets/images/hands-clash.png',
  'assets/banners/you_won.webp',
  'assets/banners/cpu_won.webp',
  'assets/banners/out.webp',
  'assets/banners/dot_ball.webp',
  'assets/banners/four_runs.webp',
  'assets/banners/six_runs.webp',
  'assets/toss/coin_heads.webp',
  'assets/toss/coin_tails.webp',
  'assets/toss/btn_heads.webp',
  'assets/toss/btn_tails.webp',
  'assets/toss/ribbon_toss.webp',
  'assets/toss/glow_burst.webp',
  ...HAND_ASSETS,
];

const GAME_TIPS = [
  'Match the CPU’s number when bowling to take a wicket!',
  'Picking 0 is risky—if the CPU also picks 0, you are OUT!',
  'Watch for patterns, or mix up 1s and 6s to keep the CPU guessing.',
  'Use keys 0 to 6 on your keyboard for rapid-fire batting!',
  'In the 2nd innings, pass the target score to win immediately.',
];

export function preloadAssets({ onProgress, onComplete }) {
  const tipEl = document.getElementById('loading-tip-text');
  let tipIndex = 0;

  const tipTimer = setInterval(() => {
    tipIndex = (tipIndex + 1) % GAME_TIPS.length;
    if (tipEl) {
      tipEl.innerHTML = `<strong>Tip:</strong> ${GAME_TIPS[tipIndex]}`;
    }
  }, 1500);

  let loadedCount = 0;
  const total = IMAGE_ASSETS.length + Object.keys(AUDIO_MANIFEST).length;
  const startTime = performance.now();
  const minDisplayMs = 1500;

  const markLoaded = () => {
    loadedCount += 1;
    const pct = Math.min(100, Math.round((loadedCount / total) * 100));
    onProgress(pct);

    if (loadedCount >= total) {
      const elapsed = performance.now() - startTime;
      const waitMs = Math.max(0, minDisplayMs - elapsed);
      setTimeout(() => {
        clearInterval(tipTimer);
        onProgress(100);
        setTimeout(onComplete, 200);
      }, waitMs);
    }
  };

  IMAGE_ASSETS.forEach((src) => {
    const img = new Image();
    img.onload = markLoaded;
    img.onerror = markLoaded;
    img.src = src;
  });

  audio.preloadAll(markLoaded);
}