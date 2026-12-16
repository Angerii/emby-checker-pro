export function normalizeServerUrl(serverUrl) {
  let url = (serverUrl || '').trim();
  if (url && !/^https?:\/\//i.test(url)) {
    url = 'http://' + url;
  }
  return url.replace(/\/+$/, '');
}

export function normalizeLibraryIds(value) {
  const rawValues = Array.isArray(value)
    ? value
    : String(value || '').split(/[\s,，;；]+/);
  const seen = new Set();
  const ids = [];

  rawValues.forEach((rawValue) => {
    const id = String(rawValue || '').trim();
    if (!id || seen.has(id)) {
      return;
    }
    seen.add(id);
    ids.push(id);
  });

  return ids;
}

export function formatLibraryIdsForInput(value) {
  return normalizeLibraryIds(value).join('\n');
}

export function cloneObject(value) {
  return JSON.parse(JSON.stringify(value));
}

export function mergeSavedSettings(savedSettings, defaultSettings) {
  if (!savedSettings || typeof savedSettings !== 'object' || Array.isArray(savedSettings)) {
    return cloneObject(defaultSettings);
  }

  return mergeSettings(defaultSettings, savedSettings, {
    cacheDuration: Number(savedSettings.cacheDuration) || defaultSettings.cacheDuration,
    failureCooldown: Number(savedSettings.failureCooldown) || defaultSettings.failureCooldown,
    debug: Boolean(savedSettings.debug)
  });
}

export function normalizeImportedSettings(payload, currentSettings) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('配置格式无效');
  }

  const rawSettings = payload.settings && typeof payload.settings === 'object'
    ? payload.settings
    : payload;

  return mergeSettings(currentSettings, rawSettings, {
    cacheDuration: resolveImportedCacheDuration(rawSettings, currentSettings.cacheDuration),
    failureCooldown: resolveImportedFailureCooldown(rawSettings, currentSettings.failureCooldown),
    debug: typeof rawSettings.debug === 'boolean' ? rawSettings.debug : currentSettings.debug
  });
}

export function buildUpdatedSettingsFromValues(values, currentSettings) {
  const updatedSettings = cloneObject(currentSettings);
  updatedSettings.emby.serverUrl = values.serverUrl.trim();
  updatedSettings.emby.apiKey = values.apiKey.trim();
  updatedSettings.emby.userId = values.userId.trim();
  updatedSettings.emby.libraryIds = normalizeLibraryIds(values.libraryIds);
  updatedSettings.cacheDuration = Math.max(1, Number(values.cacheMinutes) || 20) * 60 * 1000;
  updatedSettings.failureCooldown = Math.max(10, Number(values.cooldownSeconds) || 60) * 1000;
  return updatedSettings;
}

export function hasValidEmbyConfig(candidateSettings) {
  const { serverUrl, apiKey, userId } = candidateSettings?.emby || {};
  const invalidValues = ['YOUR_EMBY_API_KEY', 'YOUR_EMBY_USER_ID'];

  return Boolean(
    serverUrl &&
    apiKey &&
    userId &&
    !invalidValues.includes(apiKey) &&
    !invalidValues.includes(userId)
  );
}

function mergeSettings(baseSettings, rawSettings, resolvedValues) {
  const mergedSettings = cloneObject(baseSettings);

  mergedSettings.emby = {
    ...mergedSettings.emby,
    ...(rawSettings.emby || {}),
    libraryIds: normalizeLibraryIds(rawSettings.emby?.libraryIds)
  };
  mergedSettings.cacheDuration = resolvedValues.cacheDuration;
  mergedSettings.failureCooldown = resolvedValues.failureCooldown;
  mergedSettings.debug = resolvedValues.debug;
  mergedSettings.selectors = {
    javbus: {
      ...mergedSettings.selectors.javbus,
      ...(rawSettings.selectors?.javbus || {})
    },
    javdb: {
      ...mergedSettings.selectors.javdb,
      candidates: Array.isArray(rawSettings.selectors?.javdb?.candidates)
        ? rawSettings.selectors.javdb.candidates
        : mergedSettings.selectors.javdb.candidates
    },
    sehuatang: {
      ...mergedSettings.selectors.sehuatang,
      ...(rawSettings.selectors?.sehuatang || {})
    }
  };

  return mergedSettings;
}

export function buildCurrentEmbySourceKey(settings) {
  const serverUrl = settings?.emby?.serverUrl ? normalizeServerUrl(settings.emby.serverUrl).toLowerCase() : '';
  const userId = settings?.emby?.userId ? settings.emby.userId.trim() : '';
  const libraryIds = normalizeLibraryIds(settings?.emby?.libraryIds).slice().sort().join(',');
  return `${serverUrl}::${userId}::${libraryIds}`;
}

export function resolveImportedCacheDuration(rawSettings, fallbackDuration) {
  const cacheDuration = Number(rawSettings.cacheDuration);
  if (Number.isFinite(cacheDuration) && cacheDuration > 0) {
    return cacheDuration >= 1000 ? cacheDuration : cacheDuration * 60 * 1000;
  }

  const cacheMinutes = Number(rawSettings.cacheMinutes);
  if (Number.isFinite(cacheMinutes) && cacheMinutes > 0) {
    return cacheMinutes * 60 * 1000;
  }

  return fallbackDuration;
}

export function resolveImportedFailureCooldown(rawSettings, fallbackCooldown) {
  const failureCooldown = Number(rawSettings.failureCooldown);
  if (Number.isFinite(failureCooldown) && failureCooldown > 0) {
    return failureCooldown >= 1000 ? failureCooldown : failureCooldown * 1000;
  }

  const cooldownSeconds = Number(rawSettings.cooldownSeconds);
  if (Number.isFinite(cooldownSeconds) && cooldownSeconds > 0) {
    return cooldownSeconds * 1000;
  }

  return fallbackCooldown;
}
