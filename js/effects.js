const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const RUN_STICKERS = {
  0: 'assets/banners/dot_ball.webp',
  4: 'assets/banners/four_runs.webp',
  6: 'assets/banners/six_runs.webp',
};

export function animateCoinFlip({ coinResult, reducedMotion }) {
  return new Promise((resolve) => {
    const coinEl = document.getElementById('toss-coin-3d');
    const glowEl = document.getElementById('toss-glow');

    glowEl.hidden = true;
    glowEl.classList.remove('is-active');

    const spins = reducedMotion ? 1 : 5;
    const finalAngle = spins * 360 + (coinResult === 'tails' ? 180 : 0);
    const duration = reducedMotion ? 0.35 : 1.35;

    if (window.gsap) {
      gsap.killTweensOf(coinEl);
      gsap.set(coinEl, { rotateY: 0, scale: 1 });
      const tl = gsap.timeline({
        onComplete: () => {
          glowEl.hidden = false;
          glowEl.classList.add('is-active');
          resolve();
        },
      });

      tl.to(coinEl, {
        rotateY: finalAngle,
        scale: reducedMotion ? 1.05 : 1.25,
        duration: duration * 0.65,
        ease: 'power2.out',
      }).to(coinEl, {
        scale: 1,
        duration: duration * 0.35,
        ease: 'bounce.out',
      });
    } else {
      coinEl.style.transition = `transform ${duration}s cubic-bezier(0.2, 0.8, 0.2, 1)`;
      coinEl.style.transform = `rotateY(${finalAngle}deg)`;
      setTimeout(() => {
        glowEl.hidden = false;
        glowEl.classList.add('is-active');
        resolve();
      }, duration * 1000);
    }
  });
}

export async function playHandReveal({ playerPick, cpuPick, reducedMotion }) {
  const playerImg = document.getElementById('img-hand-player');
  const cpuImg = document.getElementById('img-hand-cpu');
  const playerBox = document.getElementById('player-hand-box');
  const cpuBox = document.getElementById('cpu-hand-box');
  const playerLabel = document.getElementById('label-pick-player');
  const cpuLabel = document.getElementById('label-pick-cpu');
  const callout = document.getElementById('countdown-callout');
  const spark = document.getElementById('clash-spark');

  // Reset to closed fists (0) and hide previous labels
  playerImg.src = 'assets/hands/hand_blue_0.webp';
  cpuImg.src = 'assets/hands/hand_red_0.webp';
  playerLabel.textContent = '?';
  cpuLabel.textContent = '?';
  spark.hidden = true;

  if (!reducedMotion) {
    playerBox.classList.add('hand-bobbing');
    cpuBox.classList.add('hand-bobbing');
  }

  // "3, 2, 1, SHOW!" countdown
  const steps = reducedMotion ? ['SHOW!'] : ['3', '2', '1', 'SHOW!'];
  const stepDelay = reducedMotion ? 180 : 280;

  callout.hidden = false;
  for (const label of steps) {
    callout.textContent = label;
    if (window.gsap && !reducedMotion) {
      gsap.fromTo(callout, { scale: 1.5, opacity: 0.4 }, { scale: 1, opacity: 1, duration: 0.2, ease: 'back.out(2)' });
    }
    await wait(stepDelay);
  }

  playerBox.classList.remove('hand-bobbing');
  cpuBox.classList.remove('hand-bobbing');
  callout.hidden = true;

  // Swap both hands simultaneously to locked-in picks
  playerImg.src = `assets/hands/hand_blue_${playerPick}.webp`;
  cpuImg.src = `assets/hands/hand_red_${cpuPick}.webp`;
  playerLabel.textContent = String(playerPick);
  cpuLabel.textContent = String(cpuPick);

  // Clash inward in the middle with a spark
  spark.hidden = false;
  if (window.gsap && !reducedMotion) {
    gsap.fromTo(playerBox, { x: 0 }, { x: 34, duration: 0.14, yoyo: true, repeat: 1, ease: 'power2.out' });
    gsap.fromTo(cpuBox, { x: 0 }, { x: -34, duration: 0.14, yoyo: true, repeat: 1, ease: 'power2.out' });
  }

  await wait(240);
}

export function animateScoreTick(el, fromVal, toVal, reducedMotion) {
  if (reducedMotion || fromVal === toVal || !window.gsap) {
    el.textContent = String(toVal);
    return;
  }
  const counter = { val: fromVal };
  gsap.to(counter, {
    val: toVal,
    duration: 0.45,
    ease: 'power1.out',
    onUpdate: () => {
      el.textContent = String(Math.round(counter.val));
    },
  });
}

export function triggerOutEffects(reducedMotion) {
  const stage = document.getElementById('stage');
  const flash = document.getElementById('fx-red-flash');
  const outOverlay = document.getElementById('fx-out-overlay');

  flash.classList.remove('flash-active');
  void flash.offsetWidth;
  flash.classList.add('flash-active');

  if (!reducedMotion) {
    stage.classList.remove('screen-shake');
    void stage.offsetWidth;
    stage.classList.add('screen-shake');
  }

  outOverlay.hidden = false;
  setTimeout(() => {
    outOverlay.hidden = true;
    stage.classList.remove('screen-shake');
  }, 800);
}

export function triggerRunSticker(runs, reducedMotion) {
  const src = RUN_STICKERS[runs];
  if (!src) return;

  const overlay = document.getElementById('fx-run-overlay');
  const img = document.getElementById('fx-run-img');
  img.src = src;
  overlay.hidden = false;

  if (window.gsap && !reducedMotion) {
    gsap.fromTo(
      img,
      { scale: 1.9, opacity: 0, rotate: -6 },
      { scale: 1, opacity: 1, rotate: 0, duration: 0.28, ease: 'back.out(1.8)' }
    );
  }

  setTimeout(() => {
    overlay.hidden = true;
  }, 800);
}

export function triggerSixConfetti(reducedMotion) {
  if (reducedMotion) return;
  const layer = document.getElementById('fx-confetti-layer');
  const colors = ['#ffe033', '#2ee572', '#27b5ff', '#ff5454', '#ffffff'];

  for (let i = 0; i < 42; i += 1) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.backgroundColor = colors[i % colors.length];
    piece.style.animationDuration = `${1.1 + Math.random() * 1.1}s`;
    piece.style.animationDelay = `${Math.random() * 0.25}s`;
    layer.appendChild(piece);
    setTimeout(() => piece.remove(), 2400);
  }
}