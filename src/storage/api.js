// src/storage/api.js — Offline-first storage adapter with background API sync
import { resolveApiBaseUrl, REQUEST_TIMEOUT_MS } from '../../js/config.js';
import { createLocalStorageAdapter } from './local.js';
import { normalizeMode } from './storage.js';

const KEYS = {
  OPT_IN: 'handtype_online_opt_in',
  PROMPT_SEEN: 'handtype_online_prompt_seen',
  PLAYER_ID: 'handtype_api_player_id',
  TOKEN: 'handtype_api_token',
  NICKNAME: 'handtype_api_nickname',
  SYNC_QUEUE: 'handtype_sync_queue',
};

const MAX_BACKOFF_MS = 60_000;
const BASE_BACKOFF_MS = 2_000;

export function createApiStorageAdapter({
  localAdapter = createLocalStorageAdapter(),
  fetchImpl = (...args) => fetch(...args),
  baseUrl = resolveApiBaseUrl(),
  storage = window.localStorage,
  timeoutMs = REQUEST_TIMEOUT_MS,
  onAuthExpired = () => {},
} = {}) {
  let isFlushing = false;
  let retryTimer = null;

  function readJson(key, fallback) {
    try {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, value) {
    storage.setItem(key, JSON.stringify(value));
  }

  function isOptedIn() {
    return storage.getItem(KEYS.OPT_IN) === 'true';
  }

  function hasSeenOptInPrompt() {
    return storage.getItem(KEYS.PROMPT_SEEN) === 'true';
  }

  function markOptInPromptSeen() {
    storage.setItem(KEYS.PROMPT_SEEN, 'true');
  }

  function getAuth() {
    const token = storage.getItem(KEYS.TOKEN);
    const playerId = storage.getItem(KEYS.PLAYER_ID);
    const nickname = storage.getItem(KEYS.NICKNAME) || '';
    return { token, playerId, nickname };
  }

  function clearAuth() {
    storage.removeItem(KEYS.TOKEN);
    storage.removeItem(KEYS.PLAYER_ID);
  }

  function getQueue() {
    const q = readJson(KEYS.SYNC_QUEUE, []);
    return Array.isArray(q) ? q : [];
  }

  function saveQueue(queue) {
    writeJson(KEYS.SYNC_QUEUE, queue);
  }

  function enqueueMatch(match) {
    const queue = getQueue();
    const exists = queue.some((item) => item.match?.id === match.id);
    if (!exists) {
      queue.push({ match, attempts: 0, nextRetryAt: 0 });
      saveQueue(queue);
    }
  }

  function scheduleRetry(delayMs) {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      flushQueue().catch(() => {});
    }, delayMs);
  }

  async function apiFetch(path, { method = 'GET', body = null, auth = false } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth) {
      const { token } = getAuth();
      if (!token) {
        const err = new Error('Not registered');
        err.status = 401;
        throw err;
      }
      headers['Authorization'] = `Bearer ${token}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if (res.status === 401) {
        clearAuth();
        onAuthExpired();
        const err = new Error('Unauthorized');
        err.status = 401;
        throw err;
      }

      if (res.status === 204) return null;

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.detail || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function registerPlayer(nickname = null) {
    const payload = nickname ? { nickname } : {};
    const data = await apiFetch('/players', { method: 'POST', body: payload });
    storage.setItem(KEYS.TOKEN, data.token);
    storage.setItem(KEYS.PLAYER_ID, data.player_id);
    if (data.nickname) storage.setItem(KEYS.NICKNAME, data.nickname);
    return { player_id: data.player_id, nickname: data.nickname };
  }

  async function setOnlineEnabled(enabled, nickname = null) {
    storage.setItem(KEYS.OPT_IN, String(Boolean(enabled)));
    markOptInPromptSeen();
    if (!enabled) return { enabled: false };

    const { token } = getAuth();
    if (!token) {
      await registerPlayer(nickname);
    } else if (nickname) {
      await updateNickname(nickname);
    }
    flushQueue().catch(() => {});
    return { enabled: true, nickname: getAuth().nickname };
  }

  async function updateNickname(nickname) {
    const clean = String(nickname || '').trim();
    storage.setItem(KEYS.NICKNAME, clean);
    if (!isOptedIn() || !getAuth().token) return { nickname: clean };

    const data = await apiFetch('/players/me', {
      method: 'PATCH',
      body: { nickname: clean },
      auth: true,
    });
    if (data?.nickname) storage.setItem(KEYS.NICKNAME, data.nickname);
    return { player_id: data.player_id, nickname: data.nickname };
  }

  async function deleteOnlineData() {
    if (getAuth().token) {
      try {
        await apiFetch('/players/me', { method: 'DELETE', auth: true });
      } catch (err) {
        if (err.status !== 401) throw err;
      }
    }
    clearAuth();
    storage.setItem(KEYS.OPT_IN, 'false');
    saveQueue([]);
  }

  async function uploadSingleMatch(match) {
    const payload = {
      ...match,
      mode: normalizeMode(match.mode),
    };
    return apiFetch('/matches', {
      method: 'POST',
      body: payload,
      auth: true,
    });
  }

  async function flushQueue() {
    if (!isOptedIn() || isFlushing) return { uploaded: 0, remaining: getQueue().length };
    if (!getAuth().token) return { uploaded: 0, remaining: getQueue().length };

    isFlushing = true;
    let uploaded = 0;
    let earliestRetry = null;

    try {
      const now = Date.now();
      const queue = getQueue();
      const nextQueue = [];

      for (const item of queue) {
        if (item.nextRetryAt && item.nextRetryAt > now) {
          nextQueue.push(item);
          earliestRetry = earliestRetry === null ? item.nextRetryAt : Math.min(earliestRetry, item.nextRetryAt);
          continue;
        }

        try {
          await uploadSingleMatch(item.match);
          uploaded += 1;
        } catch (err) {
          if (err.status === 401) {
            nextQueue.push(item);
            // Stop flushing until the user rejoins
            const restIdx = queue.indexOf(item) + 1;
            nextQueue.push(...queue.slice(restIdx));
            saveQueue(nextQueue);
            return { uploaded, remaining: nextQueue.length, authExpired: true };
          }

          const attempts = (item.attempts || 0) + 1;
          const backoff = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, attempts - 1));
          const nextRetryAt = Date.now() + backoff;
          nextQueue.push({ match: item.match, attempts, nextRetryAt });
          earliestRetry = earliestRetry === null ? nextRetryAt : Math.min(earliestRetry, nextRetryAt);
        }
      }

      saveQueue(nextQueue);
      if (earliestRetry !== null) {
        scheduleRetry(Math.max(500, earliestRetry - Date.now()));
      }
      return { uploaded, remaining: nextQueue.length };
    } finally {
      isFlushing = false;
    }
  }

  async function fetchLeaderboard(mode = 'classic', period = 'all') {
    const cleanMode = normalizeMode(mode);
    const hasToken = Boolean(getAuth().token);
    return apiFetch(
      `/leaderboard?mode=${encodeURIComponent(cleanMode)}&period=${encodeURIComponent(period)}`,
      { auth: hasToken }
    );
  }

  return {
    // --- Standard Part 6 storage adapter interface ---
    async saveMatch(match) {
      // 1. Always save locally first (source of truth)
      const saved = await localAdapter.saveMatch(match);

      // 2. If opted in, queue and sync in background (never blocks or throws)
      if (isOptedIn()) {
        enqueueMatch(match);
        flushQueue().catch(() => {});
      }
      return saved;
    },
    getMatches: () => localAdapter.getMatches(),
    getMatch: (id) => localAdapter.getMatch(id),
    getLifetimeStats: () => localAdapter.getLifetimeStats(),
    getBestScore: (mode) => localAdapter.getBestScore(mode),
    async clearAll({ alsoDeleteOnline = false } = {}) {
      if (alsoDeleteOnline) {
        await deleteOnlineData();
      }
      return localAdapter.clearAll();
    },
    getSettings: () => localAdapter.getSettings(),
    saveSettings: (settings) => localAdapter.saveSettings(settings),
    getHasSeenHowToPlay: () => localAdapter.getHasSeenHowToPlay(),
    setHasSeenHowToPlay: (seen) => localAdapter.setHasSeenHowToPlay(seen),

    // --- Part 8B online helpers ---
    isOptedIn,
    hasSeenOptInPrompt,
    markOptInPromptSeen,
    getAuth,
    getQueue,
    setOnlineEnabled,
    updateNickname,
    deleteOnlineData,
    flushQueue,
    fetchLeaderboard,
    registerPlayer,
  };
}