import { describe, expect, it } from 'vitest';

import {
  buildUpdatedSettingsFromValues,
  buildCurrentEmbySourceKey,
  formatLibraryIdsForInput,
  hasValidEmbyConfig,
  mergeSavedSettings,
  normalizeLibraryIds,
  normalizeImportedSettings,
  resolveImportedCacheDuration,
  resolveImportedFailureCooldown
} from '../src/core/settings.js';

function createDefaultSettings() {
  return {
    emby: {
      serverUrl: 'http://127.0.0.1:8096',
      apiKey: 'YOUR_EMBY_API_KEY',
      userId: 'YOUR_EMBY_USER_ID',
      libraryIds: []
    },
    cacheDuration: 20 * 60 * 1000,
    failureCooldown: 60 * 1000,
    debug: false,
    selectors: {
      javbus: {
        photoInfoDate: '.photo-info date:first-of-type',
        allPhotoInfoDates: '.photo-info date',
        xpathSpan: '/html/body/div[5]/div[1]/div[2]/p[1]/span[2]'
      },
      javdb: {
        preferredCandidates: ['.video-meta-panel .value'],
        candidates: ['.movie-panel .first-block .value']
      },
      sehuatang: {
        threadSubject: '#thread_subject'
      }
    }
  };
}

describe('core settings module', () => {
  it('normalizes empty, string, and array library id inputs', () => {
    expect(normalizeLibraryIds('')).toEqual([]);
    expect(normalizeLibraryIds(null)).toEqual([]);
    expect(normalizeLibraryIds(' lib-a,lib-b\n lib-c  ')).toEqual(['lib-a', 'lib-b', 'lib-c']);
    expect(normalizeLibraryIds(['lib-a', ' lib-b ', 'lib-a', '', null])).toEqual(['lib-a', 'lib-b']);
  });

  it('formats library ids for the settings textarea', () => {
    expect(formatLibraryIdsForInput(['lib-a', 'lib-b'])).toBe('lib-a\nlib-b');
  });

  it('builds stable source keys from normalized server, user, and sorted library ids', () => {
    const settings = {
      emby: {
        serverUrl: 'http://emby.local:8096/',
        userId: 'user-a',
        libraryIds: ['lib-b', 'lib-a']
      }
    };

    expect(buildCurrentEmbySourceKey(settings)).toBe('http://emby.local:8096::user-a::lib-a,lib-b');
  });

  it('resolves imported cache duration from milliseconds or minutes', () => {
    expect(resolveImportedCacheDuration({ cacheDuration: 90000 }, 300000)).toBe(90000);
    expect(resolveImportedCacheDuration({ cacheDuration: 30 }, 300000)).toBe(1800000);
    expect(resolveImportedCacheDuration({ cacheMinutes: 45 }, 300000)).toBe(2700000);
    expect(resolveImportedCacheDuration({}, 300000)).toBe(300000);
  });

  it('resolves imported failure cooldown from milliseconds or seconds', () => {
    expect(resolveImportedFailureCooldown({ failureCooldown: 120000 }, 60000)).toBe(120000);
    expect(resolveImportedFailureCooldown({ failureCooldown: 20 }, 60000)).toBe(20000);
    expect(resolveImportedFailureCooldown({ cooldownSeconds: 45 }, 60000)).toBe(45000);
    expect(resolveImportedFailureCooldown({}, 60000)).toBe(60000);
  });

  it('merges saved settings with defaults and normalizes library ids', () => {
    const merged = mergeSavedSettings({
      emby: {
        apiKey: 'real-key',
        libraryIds: 'lib-a, lib-b\nlib-a'
      },
      cacheDuration: 120000,
      failureCooldown: 30000,
      debug: true,
      selectors: {
        javbus: {
          photoInfoDate: '.custom-date'
        },
        javdb: {
          candidates: ['.custom-javdb']
        },
        sehuatang: {
          threadSubject: '#custom-subject'
        }
      }
    }, createDefaultSettings());

    expect(merged.emby).toEqual({
      serverUrl: 'http://127.0.0.1:8096',
      apiKey: 'real-key',
      userId: 'YOUR_EMBY_USER_ID',
      libraryIds: ['lib-a', 'lib-b']
    });
    expect(merged.cacheDuration).toBe(120000);
    expect(merged.failureCooldown).toBe(30000);
    expect(merged.debug).toBe(true);
    expect(merged.selectors.javbus).toMatchObject({
      photoInfoDate: '.custom-date',
      allPhotoInfoDates: '.photo-info date'
    });
    expect(merged.selectors.javdb.candidates).toEqual(['.custom-javdb']);
    expect(merged.selectors.sehuatang.threadSubject).toBe('#custom-subject');
  });

  it('returns cloned defaults when saved settings are missing or invalid', () => {
    const defaults = createDefaultSettings();
    const merged = mergeSavedSettings(null, defaults);

    expect(merged).toEqual(defaults);
    expect(merged).not.toBe(defaults);
    expect(merged.emby).not.toBe(defaults.emby);
  });

  it('normalizes imported settings from wrapped or raw payloads', () => {
    const currentSettings = createDefaultSettings();
    currentSettings.emby.serverUrl = 'http://current';
    currentSettings.cacheDuration = 300000;

    const imported = normalizeImportedSettings({
      settings: {
        emby: {
          userId: 'imported-user',
          libraryIds: ['lib-a', ' lib-b ']
        },
        cacheDuration: 30,
        cooldownSeconds: 45,
        debug: true
      }
    }, currentSettings);

    expect(imported.emby.serverUrl).toBe('http://current');
    expect(imported.emby.userId).toBe('imported-user');
    expect(imported.emby.libraryIds).toEqual(['lib-a', 'lib-b']);
    expect(imported.cacheDuration).toBe(30 * 60 * 1000);
    expect(imported.failureCooldown).toBe(45 * 1000);
    expect(imported.debug).toBe(true);
  });

  it('rejects invalid imported settings payloads', () => {
    expect(() => normalizeImportedSettings(null, createDefaultSettings())).toThrow('配置格式无效');
    expect(() => normalizeImportedSettings([], createDefaultSettings())).toThrow('配置格式无效');
  });

  it('builds updated settings from form values without mutating current settings', () => {
    const currentSettings = createDefaultSettings();
    const updated = buildUpdatedSettingsFromValues({
      serverUrl: ' http://emby.local:8096/ ',
      apiKey: ' key ',
      userId: ' user-a ',
      libraryIds: 'lib-a lib-b',
      cacheMinutes: '15',
      cooldownSeconds: '20'
    }, currentSettings);

    expect(updated.emby).toEqual({
      serverUrl: 'http://emby.local:8096/',
      apiKey: 'key',
      userId: 'user-a',
      libraryIds: ['lib-a', 'lib-b']
    });
    expect(updated.cacheDuration).toBe(15 * 60 * 1000);
    expect(updated.failureCooldown).toBe(20 * 1000);
    expect(currentSettings.emby.serverUrl).toBe('http://127.0.0.1:8096');
  });

  it('validates Emby config completeness and default placeholders', () => {
    expect(hasValidEmbyConfig({
      emby: {
        serverUrl: 'http://emby.local:8096',
        apiKey: 'real-key',
        userId: 'real-user'
      }
    })).toBe(true);

    expect(hasValidEmbyConfig({
      emby: {
        serverUrl: '',
        apiKey: 'real-key',
        userId: 'real-user'
      }
    })).toBe(false);
    expect(hasValidEmbyConfig({
      emby: {
        serverUrl: 'http://emby.local:8096',
        apiKey: 'YOUR_EMBY_API_KEY',
        userId: 'real-user'
      }
    })).toBe(false);
    expect(hasValidEmbyConfig({
      emby: {
        serverUrl: 'http://emby.local:8096',
        apiKey: 'real-key',
        userId: 'YOUR_EMBY_USER_ID'
      }
    })).toBe(false);
    expect(hasValidEmbyConfig({})).toBe(false);
  });
});
