import {
  DEFAULT_USER_SETTINGS,
  getSettings as storageGetSettings,
  saveSettings as storageSaveSettings,
} from '../src/storage/storage.js';

function getSystemReducedMotion() {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const DEFAULT_SETTINGS = {
  ...DEFAULT_USER_SETTINGS,
  reducedMotion: getSystemReducedMotion(),
};

export async function loadSettings() {
  const stored = await storageGetSettings();
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
  };
}

export async function saveSettings(settings) {
  return storageSaveSettings(settings);
}

export function applyReducedMotionClass(isReduced) {
  document.documentElement.classList.toggle('reduced-motion', Boolean(isReduced));
  document.body.classList.toggle('reduced-motion', Boolean(isReduced));
}