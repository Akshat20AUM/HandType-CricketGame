const STORAGE_KEY = 'handtype_cricket_settings_v2';

export const DEFAULT_SETTINGS = {
  musicVolume: 70,
  sfxVolume: 70,
  muted: false,
  reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false,
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      musicVolume: Number.isFinite(parsed.musicVolume) ? parsed.musicVolume : 70,
      sfxVolume: Number.isFinite(parsed.sfxVolume) ? parsed.sfxVolume : 70,
      muted: Boolean(parsed.muted),
      reducedMotion: Boolean(parsed.reducedMotion),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function applyReducedMotionClass(isReduced) {
  document.body.classList.toggle('reduced-motion', Boolean(isReduced));
}