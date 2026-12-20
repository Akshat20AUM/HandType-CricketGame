import {
  SCHEMA_VERSION,
  MAX_STORED_MATCHES,
  DEFAULT_USER_SETTINGS,
  createEmptyLifetimeStats,
  computeUpdatedLifetimeStats,
  normalizeMode,
} from './storage.js';

const KEYS = {
  MATCHES: 'htc_matches_v1',
  STATS: 'htc_lifetime_stats_v1',
  SETTINGS: 'htc_settings_v1',
  HOWTO_SEEN: 'htc_howto_seen_v1',
};

function resolveStore(customStore) {
  if (customStore) return customStore;
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

function safeReadJson(store, key) {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.schemaVersion !== SCHEMA_VERSION) return null;
    return parsed;
  } catch {
    return null;
  }
}

function safeWriteJson(store, key, value) {
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // QuotaExceededError, SecurityError (private mode), or disabled storage
    return false;
  }
}

function isValidMatchRecord(m) {
  return (
    m &&
    typeof m === 'object' &&
    typeof m.id === 'string' &&
    m.schemaVersion === SCHEMA_VERSION &&
    Array.isArray(m.balls)
  );
}

export function createLocalStorageAdapter(customStore = null) {
  function readMatches() {
    const store = resolveStore(customStore);
    const envelope = safeReadJson(store, KEYS.MATCHES);
    if (!envelope || !Array.isArray(envelope.items)) return [];
    return envelope.items.filter(isValidMatchRecord);
  }

  function writeMatches(items) {
    const store = resolveStore(customStore);
    return safeWriteJson(store, KEYS.MATCHES, {
      schemaVersion: SCHEMA_VERSION,
      items: items.slice(0, MAX_STORED_MATCHES),
    });
  }

  function readStats() {
    const store = resolveStore(customStore);
    const stored = safeReadJson(store, KEYS.STATS);
    if (!stored || !stored.byMode || !stored.bestScore || !stored.pickCounts) {
      return createEmptyLifetimeStats();
    }
    return {
      ...createEmptyLifetimeStats(),
      ...stored,
      schemaVersion: SCHEMA_VERSION,
    };
  }

  function writeStats(stats) {
    const store = resolveStore(customStore);
    return safeWriteJson(store, KEYS.STATS, {
      ...stats,
      schemaVersion: SCHEMA_VERSION,
    });
  }

  return {
    async saveMatch(match) {
      if (!match || typeof match.id !== 'string') return false;

      const normalizedMatch = {
        ...match,
        schemaVersion: SCHEMA_VERSION,
        mode: normalizeMode(match.mode),
        balls: Array.isArray(match.balls) ? [...match.balls] : [],
      };

      const existing = readMatches();
      // Guard against duplicate saves of the same match ID
      if (existing.some((m) => m.id === normalizedMatch.id)) {
        return false;
      }

      // Newest first, keep only the latest 10 matches (drop oldest on 11th)
      const updatedMatches = [normalizedMatch, ...existing].slice(0, MAX_STORED_MATCHES);
      const updatedStats = computeUpdatedLifetimeStats(readStats(), normalizedMatch);

      const okMatches = writeMatches(updatedMatches);
      const okStats = writeStats(updatedStats);
      return okMatches && okStats;
    },

    async getMatches() {
      return readMatches();
    },

    async getMatch(id) {
      if (!id) return null;
      return readMatches().find((m) => m.id === id) || null;
    },

    async getLifetimeStats() {
      return readStats();
    },

    async getBestScore(mode) {
      const m = normalizeMode(mode);
      const stats = readStats();
      return Number(stats.bestScore?.[m]) || 0;
    },

    async clearAll() {
      const store = resolveStore(customStore);
      if (!store) return false;
      try {
        store.removeItem(KEYS.MATCHES);
        store.removeItem(KEYS.STATS);
        store.removeItem(KEYS.SETTINGS);
        store.removeItem(KEYS.HOWTO_SEEN);
        return true;
      } catch {
        return false;
      }
    },

    async getSettings() {
      const store = resolveStore(customStore);
      const stored = safeReadJson(store, KEYS.SETTINGS);
      if (!stored) return { ...DEFAULT_USER_SETTINGS };
      return {
        musicVolume:
          typeof stored.musicVolume === 'number'
            ? stored.musicVolume
            : DEFAULT_USER_SETTINGS.musicVolume,
        sfxVolume:
          typeof stored.sfxVolume === 'number'
            ? stored.sfxVolume
            : DEFAULT_USER_SETTINGS.sfxVolume,
        muted: Boolean(stored.muted),
        reducedMotion: Boolean(stored.reducedMotion),
      };
    },

    async saveSettings(settings) {
      const store = resolveStore(customStore);
      return safeWriteJson(store, KEYS.SETTINGS, {
        schemaVersion: SCHEMA_VERSION,
        musicVolume:
          typeof settings.musicVolume === 'number'
            ? settings.musicVolume
            : DEFAULT_USER_SETTINGS.musicVolume,
        sfxVolume:
          typeof settings.sfxVolume === 'number'
            ? settings.sfxVolume
            : DEFAULT_USER_SETTINGS.sfxVolume,
        muted: Boolean(settings.muted),
        reducedMotion: Boolean(settings.reducedMotion),
      });
    },

    async getHasSeenHowToPlay() {
      const store = resolveStore(customStore);
      const stored = safeReadJson(store, KEYS.HOWTO_SEEN);
      return Boolean(stored && stored.seen === true);
    },

    async setHasSeenHowToPlay(seen = true) {
      const store = resolveStore(customStore);
      return safeWriteJson(store, KEYS.HOWTO_SEEN, {
        schemaVersion: SCHEMA_VERSION,
        seen: Boolean(seen),
      });
    },
  };
}