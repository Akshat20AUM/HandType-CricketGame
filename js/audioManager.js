export const AUDIO_MANIFEST = {
  bgm: 'assets/audio/bgm.mp3',
  click: 'assets/audio/click.mp3',
  heads: 'assets/audio/heads.mp3',
  tails: 'assets/audio/tails.mp3',
  tick: 'assets/audio/tick.mp3',
  batHit: 'assets/audio/bat_hit.mp3',
  cheer: 'assets/audio/crowd_cheer.mp3',
  out: 'assets/audio/out.mp3',
  win: 'assets/audio/win.mp3',
  lose: 'assets/audio/lose.mp3',
  timerWarning: 'assets/audio/timer_warning.mp3',
};

class AudioManager {
  constructor() {
    this.tracks = {};
    this.failedKeys = new Set();
    this.unlocked = false;
    this.bgmStarted = false;
    this.settings = {
      musicVolume: 70,
      sfxVolume: 70,
      muted: false,
    };
  }

  init(initialSettings) {
    if (initialSettings) {
      this.applySettings(initialSettings);
    }

    Object.entries(AUDIO_MANIFEST).forEach(([key, src]) => {
      if (this.tracks[key]) return;
      const audio = new Audio();
      audio.preload = 'auto';
      audio.src = src;

      if (key === 'bgm') {
        audio.loop = true;
      }

      audio.addEventListener('error', () => {
        this.failedKeys.add(key);
        this.tracks[key] = null;
      });

      this.tracks[key] = audio;
    });

    this.syncBgmState();
  }

  preloadAll(onAssetSettled) {
    const entries = Object.entries(AUDIO_MANIFEST);
    if (entries.length === 0) return;

    entries.forEach(([key, src]) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (typeof onAssetSettled === 'function') onAssetSettled(key);
      };

      let audio = this.tracks[key];
      if (!audio && !this.failedKeys.has(key)) {
        audio = new Audio();
        audio.preload = 'auto';
        audio.src = src;
        if (key === 'bgm') audio.loop = true;
        this.tracks[key] = audio;
      }

      if (!audio || this.failedKeys.has(key)) {
        finish();
        return;
      }

      if (audio.readyState >= 2) {
        finish();
        return;
      }

      const onReady = () => {
        cleanup();
        finish();
      };

      const onErr = () => {
        cleanup();
        this.failedKeys.add(key);
        this.tracks[key] = null;
        finish();
      };

      const cleanup = () => {
        audio.removeEventListener('canplaythrough', onReady);
        audio.removeEventListener('loadeddata', onReady);
        audio.removeEventListener('error', onErr);
      };

      audio.addEventListener('canplaythrough', onReady, { once: true });
      audio.addEventListener('loadeddata', onReady, { once: true });
      audio.addEventListener('error', onErr, { once: true });

      setTimeout(onReady, 1800);
    });
  }

  unlockAndStartMusic() {
    this.unlocked = true;
    this.bgmStarted = true;
    this.syncBgmState();
  }

  applySettings(nextSettings) {
    this.settings = {
      ...this.settings,
      ...nextSettings,
    };
    this.syncBgmState();
  }

  syncBgmState() {
    const bgm = this.tracks.bgm;
    if (!bgm || this.failedKeys.has('bgm')) return;

    const effectiveVol = this.settings.muted
      ? 0
      : Math.max(0, Math.min(1, (this.settings.musicVolume ?? 70) / 100));

    bgm.volume = effectiveVol;

    if (this.settings.muted || effectiveVol === 0) {
      if (!bgm.paused) bgm.pause();
      return;
    }

    if (this.unlocked && this.bgmStarted && bgm.paused) {
      bgm.play().catch(() => {});
    }
  }

  playSfx(key) {
    if (this.settings.muted) return;
    const vol = Math.max(0, Math.min(1, (this.settings.sfxVolume ?? 70) / 100));
    if (vol <= 0) return;

    const base = this.tracks[key];
    if (!base || this.failedKeys.has(key)) return;

    try {
      const instance = base.cloneNode();
      instance.volume = vol;
      instance.play().catch(() => {});
    } catch {
      try {
        base.currentTime = 0;
        base.volume = vol;
        base.play().catch(() => {});
      } catch {
        // Fail silently if audio cannot play
      }
    }
  }

  getMissingSounds() {
    return Array.from(this.failedKeys).map((key) => ({
      slot: key,
      expectedPath: AUDIO_MANIFEST[key],
    }));
  }
}

export const audio = new AudioManager();