import assert from 'node:assert/strict';
import { createLocalStorageAdapter } from '../src/storage/local.js';

function createMemoryStore() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

const adapter = createLocalStorageAdapter(createMemoryStore());

// 1. Defaults to false for a first-time player
assert.equal(await adapter.getHasSeenHowToPlay(), false);

// 2. Persists true once shown/dismissed
const saved = await adapter.setHasSeenHowToPlay(true);
assert.equal(saved, true);
assert.equal(await adapter.getHasSeenHowToPlay(), true);

// 3. Resets to false when clearAll() is called
const cleared = await adapter.clearAll();
assert.equal(cleared, true);
assert.equal(await adapter.getHasSeenHowToPlay(), false);

console.log('PASS: howtoStorage first-time flag saved and cleared correctly.');