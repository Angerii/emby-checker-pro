import { describe, expect, it } from 'vitest';

import {
  buildRefreshInProgressResult,
  buildFailureStatePayload,
  buildIndexCachePayload,
  clearStaleLookupCacheEntries,
  getHydratableFailureState,
  getHydratableIndexCache,
  getLookupCacheResult,
  getLookupEntryAccessTime,
  hasUsableEmbyIndex,
  isCacheExpired,
  LOOKUP_CACHE_FAILED_TTL_MS,
  pruneLookupCacheEntries,
  resetEmbyIndexData,
  setLookupCacheResult
} from '../src/core/cache.js';

function createIndexCache(overrides = {}) {
  return {
    exactIndex: new Map(),
    cleanIndex: new Map(),
    codeIndex: new Map(),
    lastUpdate: Date.now(),
    cacheDuration: 300000,
    ...overrides
  };
}

describe('core cache module', () => {
  it('detects expired or empty Emby indexes', () => {
    expect(isCacheExpired(createIndexCache())).toBe(true);

    const cache = createIndexCache();
    cache.exactIndex.set('abc-001', { id: '1' });
    expect(isCacheExpired(cache)).toBe(false);

    cache.lastUpdate = Date.now() - 301000;
    expect(isCacheExpired(cache)).toBe(true);
  });

  it('detects any usable Emby index', () => {
    expect(hasUsableEmbyIndex(createIndexCache())).toBe(false);

    expect(hasUsableEmbyIndex(createIndexCache({
      codeIndex: new Map([['ABC-001', { id: '1' }]])
    }))).toBe(true);
  });

  it('builds a progressive refresh result without blocking when no usable index exists yet', () => {
    expect(buildRefreshInProgressResult(createIndexCache(), 'refreshing')).toEqual({
      success: false,
      progressive: true,
      error: 'refreshing'
    });
  });

  it('reuses stale-cache semantics during refresh once partial index data is available', () => {
    const cache = createIndexCache({
      codeIndex: new Map([['ABC-001', { id: '1' }]]),
      itemCount: 1,
      serverId: 'server-a',
      lastRefreshError: 'old'
    });

    expect(buildRefreshInProgressResult(cache, 'refreshing')).toMatchObject({
      success: true,
      cached: true,
      stale: true,
      progressive: true,
      refreshError: 'refreshing',
      count: 1,
      serverId: 'server-a'
    });
  });

  it('reads valid lookup cache entries and marks access time', () => {
    const lookupCache = {
      abc: {
        schemaVersion: 3,
        sourceKey: 'source-a',
        cachedAt: 1000,
        accessedAt: 1000,
        result: { exists: true }
      }
    };

    const result = getLookupCacheResult(lookupCache, 'abc', {
      schemaVersion: 3,
      sourceKey: 'source-a',
      cacheDuration: 300000,
      now: 2000
    });

    expect(result).toEqual({ exists: true });
    expect(lookupCache.abc.accessedAt).toBe(2000);
  });

  it('drops pending lookup cache entries so transitional states do not get stuck', () => {
    const lookupCache = {
      abc: {
        schemaVersion: 3,
        sourceKey: 'source-a',
        cachedAt: 1000,
        accessedAt: 1000,
        result: { exists: false, detectionPending: true }
      }
    };

    const result = getLookupCacheResult(lookupCache, 'abc', {
      schemaVersion: 3,
      sourceKey: 'source-a',
      cacheDuration: 300000,
      now: 2000
    });

    expect(result).toBeNull();
    expect(lookupCache.abc).toBeUndefined();
  });

  it('drops invalid lookup cache entries', () => {
    const lookupCache = {
      abc: {
        schemaVersion: 2,
        sourceKey: 'source-a',
        cachedAt: 1000,
        accessedAt: 1000,
        result: { exists: true }
      }
    };

    const result = getLookupCacheResult(lookupCache, 'abc', {
      schemaVersion: 3,
      sourceKey: 'source-a',
      cacheDuration: 300000,
      now: 2000
    });

    expect(result).toBeNull();
    expect(lookupCache.abc).toBeUndefined();
  });

  it('sets and prunes lookup cache entries by least recent access', () => {
    const lookupCache = {
      old: { cachedAt: 1, accessedAt: 1, result: { exists: false } },
      warm: { cachedAt: 2, accessedAt: 2, result: { exists: false } }
    };

    setLookupCacheResult(lookupCache, 'new', { exists: true }, {
      schemaVersion: 3,
      sourceKey: 'source-a',
      now: 3,
      maxEntries: 2
    });

    expect(Object.keys(lookupCache).sort()).toEqual(['new', 'warm']);
    expect(lookupCache.new).toMatchObject({
      schemaVersion: 3,
      sourceKey: 'source-a',
      cachedAt: 3,
      accessedAt: 3,
      result: { exists: true }
    });
  });

  it('drops needRefresh lookup cache entries and refuses to store them', () => {
    const lookupCache = {
      abc: {
        schemaVersion: 3,
        sourceKey: 'source-a',
        cachedAt: 1000,
        accessedAt: 1000,
        result: { exists: false, needRefresh: true }
      }
    };
    const options = {
      schemaVersion: 3,
      sourceKey: 'source-a',
      cacheDuration: 300000,
      now: 2000
    };

    expect(getLookupCacheResult(lookupCache, 'abc', options)).toBeNull();
    expect(lookupCache.abc).toBeUndefined();

    expect(setLookupCacheResult(lookupCache, 'def', { exists: false, needRefresh: true }, {
      ...options,
      maxEntries: 10
    })).toBe(false);
    expect(lookupCache.def).toBeUndefined();
  });

  it('uses the short failed-detection TTL for detectionFailed entries', () => {
    const lookupCache = {
      fresh: {
        schemaVersion: 3,
        sourceKey: 'source-a',
        cachedAt: 2000 - 29000,
        accessedAt: 2000 - 29000,
        result: { exists: false, detectionFailed: true }
      },
      stale: {
        schemaVersion: 3,
        sourceKey: 'source-a',
        cachedAt: 2000 - 31000,
        accessedAt: 2000 - 31000,
        result: { exists: false, detectionFailed: true }
      }
    };
    const options = {
      schemaVersion: 3,
      sourceKey: 'source-a',
      cacheDuration: 300000,
      now: 2000
    };

    expect(getLookupCacheResult(lookupCache, 'fresh', options)).toMatchObject({ detectionFailed: true });
    expect(getLookupCacheResult(lookupCache, 'stale', options)).toBeNull();
    expect(lookupCache.stale).toBeUndefined();
    expect(LOOKUP_CACHE_FAILED_TTL_MS).toBe(30000);
  });

  it('clears stale lookup entries and reports whether it changed the cache', () => {
    const lookupCache = {
      keep: { schemaVersion: 3, sourceKey: 'source-a', cachedAt: 1800, accessedAt: 1800 },
      stale: { schemaVersion: 3, sourceKey: 'source-a', cachedAt: 1000, accessedAt: 1000 },
      wrongSource: { schemaVersion: 3, sourceKey: 'source-b', cachedAt: 1900, accessedAt: 1900 }
    };

    const changed = clearStaleLookupCacheEntries(lookupCache, {
      schemaVersion: 3,
      sourceKey: 'source-a',
      cacheDuration: 500,
      now: 2000,
      maxEntries: 10
    });

    expect(changed).toBe(true);
    expect(Object.keys(lookupCache)).toEqual(['keep']);
  });

  it('uses accessedAt before cachedAt when pruning', () => {
    expect(getLookupEntryAccessTime({ accessedAt: 20, cachedAt: 10 })).toBe(20);
    expect(getLookupEntryAccessTime({ cachedAt: 10 })).toBe(10);
    expect(getLookupEntryAccessTime(null)).toBe(0);

    const lookupCache = {
      a: { accessedAt: 1 },
      b: { accessedAt: 2 },
      c: { accessedAt: 3 }
    };

    expect(pruneLookupCacheEntries(lookupCache, 2)).toBe(true);
    expect(Object.keys(lookupCache).sort()).toEqual(['b', 'c']);
  });

  it('resets in-memory Emby index data before scoped rebuilds', () => {
    const cache = {
      items: [{ Id: 'old' }],
      itemCount: 99,
      serverId: 'server-old',
      exactIndex: new Map([['old-title', { id: 'old' }]]),
      cleanIndex: new Map([['old title', { id: 'old' }]]),
      codeIndex: new Map([['OLD-001', { id: 'old' }]]),
      lastUpdate: Date.now()
    };

    resetEmbyIndexData(cache);

    expect(cache.items).toEqual([]);
    expect(cache.itemCount).toBe(0);
    expect(cache.serverId).toBeNull();
    expect(cache.lastUpdate).toBe(0);
    expect(cache.exactIndex.size).toBe(0);
    expect(cache.cleanIndex.size).toBe(0);
    expect(cache.codeIndex.size).toBe(0);
  });

  it('builds persistent index cache payloads without runtime-only item arrays', () => {
    const cache = {
      itemCount: 2,
      serverId: 'server-a',
      lastUpdate: 1000,
      items: [{ Id: 'runtime-only' }],
      exactIndex: new Map([['title-a', { id: '1' }]]),
      cleanIndex: new Map([['title a', { id: '1' }]]),
      codeIndex: new Map([['ABC-001', { id: '1' }]])
    };

    expect(buildIndexCachePayload(cache, {
      schemaVersion: 5,
      sourceKey: 'source-a'
    })).toEqual({
      schemaVersion: 5,
      sourceKey: 'source-a',
      itemCount: 2,
      serverId: 'server-a',
      lastUpdate: 1000,
      exactEntries: [['title-a', { id: '1' }]],
      cleanEntries: [['title a', { id: '1' }]],
      codeEntries: [['ABC-001', { id: '1' }]]
    });
  });

  it('hydrates valid persistent index cache payloads into map-backed cache data', () => {
    const hydrated = getHydratableIndexCache({
      schemaVersion: 5,
      sourceKey: 'source-a',
      itemCount: '3',
      serverId: 'server-a',
      lastUpdate: 1000,
      exactEntries: [['title-a', { id: '1' }]],
      cleanEntries: [['title a', { id: '1' }]],
      codeEntries: [['ABC-001', { id: '1' }]]
    }, {
      schemaVersion: 5,
      sourceKey: 'source-a',
      now: 2000,
      maxAge: 10000
    });

    expect(hydrated.itemCount).toBe(3);
    expect(hydrated.serverId).toBe('server-a');
    expect(hydrated.lastUpdate).toBe(1000);
    expect(hydrated.items).toEqual([]);
    expect(hydrated.exactIndex).toBeInstanceOf(Map);
    expect(hydrated.exactIndex.get('title-a')).toEqual({ id: '1' });
    expect(hydrated.cleanIndex.get('title a')).toEqual({ id: '1' });
    expect(hydrated.codeIndex.get('ABC-001')).toEqual({ id: '1' });
  });

  it('rejects stale or mismatched persistent index cache payloads', () => {
    const payload = {
      schemaVersion: 5,
      sourceKey: 'source-a',
      lastUpdate: 1000
    };

    expect(getHydratableIndexCache(payload, {
      schemaVersion: 4,
      sourceKey: 'source-a',
      now: 2000,
      maxAge: 10000
    })).toBeNull();
    expect(getHydratableIndexCache(payload, {
      schemaVersion: 5,
      sourceKey: 'source-b',
      now: 2000,
      maxAge: 10000
    })).toBeNull();
    expect(getHydratableIndexCache(payload, {
      schemaVersion: 5,
      sourceKey: 'source-a',
      now: 20000,
      maxAge: 10000
    })).toBeNull();
  });

  it('builds and hydrates refresh failure state for the active source only', () => {
    const payload = buildFailureStatePayload({
      lastRefreshFailedAt: 1234,
      lastRefreshError: 'boom'
    }, {
      schemaVersion: 5,
      sourceKey: 'source-a'
    });

    expect(payload).toEqual({
      schemaVersion: 5,
      sourceKey: 'source-a',
      at: 1234,
      error: 'boom'
    });
    expect(getHydratableFailureState(payload, {
      schemaVersion: 5,
      sourceKey: 'source-a'
    })).toEqual({
      lastRefreshFailedAt: 1234,
      lastRefreshError: 'boom'
    });
    expect(getHydratableFailureState(payload, {
      schemaVersion: 5,
      sourceKey: 'source-b'
    })).toBeNull();
  });
});
