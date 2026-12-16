export const LOOKUP_CACHE_FAILED_TTL_MS = 30000;

export function isCacheExpired(embyCache, now = Date.now()) {
  return !embyCache?.exactIndex?.size || now - embyCache.lastUpdate > embyCache.cacheDuration;
}

export function hasUsableEmbyIndex(embyCache) {
  return Boolean(
    embyCache?.exactIndex?.size > 0 ||
    embyCache?.cleanIndex?.size > 0 ||
    embyCache?.codeIndex?.size > 0
  );
}

export function resetEmbyIndexData(embyCache) {
  embyCache.items = [];
  embyCache.itemCount = 0;
  embyCache.serverId = null;
  embyCache.exactIndex = new Map();
  embyCache.cleanIndex = new Map();
  embyCache.codeIndex = new Map();
  embyCache.lastUpdate = 0;
}

export function buildIndexCachePayload(embyCache, options) {
  return {
    schemaVersion: options.schemaVersion,
    sourceKey: options.sourceKey,
    itemCount: embyCache.itemCount,
    serverId: embyCache.serverId,
    lastUpdate: embyCache.lastUpdate,
    exactEntries: Array.from(embyCache.exactIndex.entries()),
    cleanEntries: Array.from(embyCache.cleanIndex.entries()),
    codeEntries: Array.from(embyCache.codeIndex.entries())
  };
}

export function getHydratableIndexCache(saved, options) {
  if (!saved || typeof saved !== 'object') {
    return null;
  }

  const cacheMatchesRuntime = saved.schemaVersion === options.schemaVersion &&
    saved.sourceKey === options.sourceKey;

  if (!cacheMatchesRuntime || !saved.lastUpdate || options.now - saved.lastUpdate > options.maxAge) {
    return null;
  }

  const exactEntries = Array.isArray(saved.exactEntries) ? saved.exactEntries : [];
  const cleanEntries = Array.isArray(saved.cleanEntries) ? saved.cleanEntries : [];
  const codeEntries = Array.isArray(saved.codeEntries) ? saved.codeEntries : [];

  return {
    serverId: saved.serverId || null,
    lastUpdate: saved.lastUpdate,
    exactIndex: new Map(exactEntries),
    cleanIndex: new Map(cleanEntries),
    codeIndex: new Map(codeEntries),
    items: [],
    itemCount: Number(saved.itemCount) || 0,
    sourceKey: options.sourceKey
  };
}

export function buildFailureStatePayload(embyCache, options) {
  return {
    schemaVersion: options.schemaVersion,
    sourceKey: options.sourceKey,
    at: embyCache.lastRefreshFailedAt,
    error: embyCache.lastRefreshError
  };
}

export function getHydratableFailureState(saved, options) {
  if (!saved || typeof saved !== 'object') {
    return null;
  }

  if (saved.schemaVersion !== options.schemaVersion || saved.sourceKey !== options.sourceKey) {
    return null;
  }

  return {
    lastRefreshFailedAt: Number(saved.at) || 0,
    lastRefreshError: saved.error || ''
  };
}

export function buildStaleCacheResult(embyCache, failedResult) {
  const refreshError = failedResult?.error || embyCache.lastRefreshError || '刷新 Emby 数据失败';
  return {
    success: true,
    count: embyCache.itemCount,
    serverId: embyCache.serverId,
    cached: true,
    stale: true,
    refreshError,
    retryAt: failedResult?.retryAt
  };
}

export function buildRefreshInProgressResult(embyCache, error) {
  if (hasUsableEmbyIndex(embyCache)) {
    return {
      ...buildStaleCacheResult(embyCache, { error }),
      progressive: true
    };
  }

  return {
    success: false,
    progressive: true,
    error: error || 'Emby 刷新正在进行中，请稍候'
  };
}

export function getLookupCacheResult(lookupCache, key, options) {
  const entry = lookupCache[key];
  if (!entry) {
    return null;
  }

  if (entry.result?.detectionPending || entry.result?.needRefresh) {
    delete lookupCache[key];
    return null;
  }

  const effectiveCacheDuration = entry.result?.detectionFailed
    ? (options.failedCacheDuration ?? LOOKUP_CACHE_FAILED_TTL_MS)
    : options.cacheDuration;

  if (
    entry.schemaVersion !== options.schemaVersion ||
    entry.sourceKey !== options.sourceKey ||
    options.now - entry.cachedAt > effectiveCacheDuration
  ) {
    delete lookupCache[key];
    return null;
  }

  entry.accessedAt = options.now;
  return entry.result;
}

export function setLookupCacheResult(lookupCache, key, result, options) {
  if (result?.detectionPending || result?.needRefresh) {
    delete lookupCache[key];
    return false;
  }

  lookupCache[key] = {
    schemaVersion: options.schemaVersion,
    sourceKey: options.sourceKey,
    cachedAt: options.now,
    accessedAt: options.now,
    result
  };
  return pruneLookupCacheEntries(lookupCache, options.maxEntries);
}

export function clearStaleLookupCacheEntries(lookupCache, options) {
  let changed = false;

  Object.entries(lookupCache).forEach(([key, entry]) => {
    if (
      !entry ||
      entry.result?.detectionPending ||
      entry.result?.needRefresh ||
      entry.schemaVersion !== options.schemaVersion ||
      entry.sourceKey !== options.sourceKey ||
      options.now - entry.cachedAt > options.cacheDuration
    ) {
      delete lookupCache[key];
      changed = true;
    }
  });

  if (pruneLookupCacheEntries(lookupCache, options.maxEntries)) {
    changed = true;
  }

  return changed;
}

export function pruneLookupCacheEntries(lookupCache, maxEntries) {
  const entries = Object.entries(lookupCache);
  if (entries.length <= maxEntries) {
    return false;
  }

  entries
    .sort(([, first], [, second]) => getLookupEntryAccessTime(first) - getLookupEntryAccessTime(second))
    .slice(0, entries.length - maxEntries)
    .forEach(([key]) => {
      delete lookupCache[key];
    });

  return true;
}

export function getLookupEntryAccessTime(entry) {
  return Number(entry?.accessedAt) || Number(entry?.cachedAt) || 0;
}
