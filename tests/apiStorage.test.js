// tests/apiStorage.test.js — Unit tests with mocked fetch (Node built-in test runner)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiStorageAdapter } from '../src/storage/api.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function createFakeLocalAdapter() {
  const matches = [];
  return {
    matches,
    saveMatch: async (m) => {
      matches.unshift(m);
      return m;
    },
    getMatches: async () => [...matches],
    getMatch: async (id) => matches.find((m) => m.id === id) || null,
    getLifetimeStats: async () => ({ totalMatches: matches.length }),
    getBestScore: async () => 0,
    clearAll: async () => {
      matches.length = 0;
    },
    getSettings: async () => ({}),
    saveSettings: async (s) => s,
    getHasSeenHowToPlay: async () => true,
    setHasSeenHowToPlay: async () => {},
  };
}

const sampleMatch = {
  id: 'match-123',
  mode: 'classic',
  result: 'won',
  playerScore: 24,
  cpuScore: 18,
  balls: [],
};

test('opt-out by default: saves locally and never calls fetch', async () => {
  let called = 0;
  const local = createFakeLocalAdapter();
  const adapter = createApiStorageAdapter({
    localAdapter: local,
    storage: createMemoryStorage(),
    fetchImpl: async () => {
      called += 1;
      throw new Error('Should not be called');
    },
  });

  await adapter.saveMatch(sampleMatch);
  assert.equal(local.matches.length, 1);
  assert.equal(called, 0);
  assert.equal(adapter.getQueue().length, 0);
});

test('offline queue then online retry reuses same match id', async () => {
  let online = false;
  const postedIds = [];
  const storage = createMemoryStorage();
  const local = createFakeLocalAdapter();

  const adapter = createApiStorageAdapter({
    localAdapter: local,
    storage,
    baseUrl: 'https://api.example.com',
    fetchImpl: async (url, opts) => {
      if (url.endsWith('/players') && opts.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ token: 'tok', player_id: 'p1', nickname: 'Ace' }) };
      }
      if (url.endsWith('/matches') && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        postedIds.push(body.id);
        if (!online) throw new Error('Network offline');
        return { ok: true, status: 201, json: async () => ({ id: body.id, duplicate: false }) };
      }
      throw new Error('Unexpected URL ' + url);
    },
  });

  await adapter.setOnlineEnabled(true, 'Ace');
  await adapter.saveMatch(sampleMatch);

  // Offline: still saved locally and queued
  assert.equal(local.matches.length, 1);
  assert.equal(adapter.getQueue().length, 1);

  // Come back online and flush queue
  online = true;
  // Clear nextRetryAt so immediate flush runs in test
  const q = adapter.getQueue();
  q[0].nextRetryAt = 0;
  storage.setItem('handtype_sync_queue', JSON.stringify(q));

  const res = await adapter.flushQueue();
  assert.equal(res.uploaded, 1);
  assert.equal(adapter.getQueue().length, 0);
  assert.equal(postedIds.length, 2);
  assert.equal(postedIds[0], 'match-123');
  assert.equal(postedIds[1], 'match-123');
});

test('401 clears token and triggers onAuthExpired callback', async () => {
  let expiredCalled = false;
  const storage = createMemoryStorage();
  const local = createFakeLocalAdapter();

  const adapter = createApiStorageAdapter({
    localAdapter: local,
    storage,
    baseUrl: 'https://api.example.com',
    onAuthExpired: () => {
      expiredCalled = true;
    },
    fetchImpl: async (url, opts) => {
      if (url.endsWith('/players')) {
        return { ok: true, status: 201, json: async () => ({ token: 'tok', player_id: 'p1', nickname: 'Ace' }) };
      }
      return { ok: false, status: 401, json: async () => ({ detail: 'Unauthorized' }) };
    },
  });

  await adapter.setOnlineEnabled(true, 'Ace');
  await adapter.saveMatch(sampleMatch);
  assert.equal(expiredCalled, true);
  assert.equal(adapter.getAuth().token, null);
  assert.equal(local.matches.length, 1);
});

test('timeout aborts slow fetch and keeps game working', async () => {
  const storage = createMemoryStorage();
  const local = createFakeLocalAdapter();

  const adapter = createApiStorageAdapter({
    localAdapter: local,
    storage,
    baseUrl: 'https://api.example.com',
    timeoutMs: 30,
    fetchImpl: (url, opts) =>
      new Promise((resolve, reject) => {
        if (url.endsWith('/players')) {
          return resolve({ ok: true, status: 201, json: async () => ({ token: 'tok', player_id: 'p1' }) });
        }
        opts.signal.addEventListener('abort', () => reject(new Error('Aborted')));
      }),
  });

  await adapter.setOnlineEnabled(true);
  await adapter.saveMatch(sampleMatch);
  assert.equal(local.matches.length, 1);
  assert.equal(adapter.getQueue().length, 1);
});