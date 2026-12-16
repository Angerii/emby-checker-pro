import { describe, expect, it } from 'vitest';

import {
  buildPanelStateDecision,
  buildStatusRows,
  buildStatusSnapshotModel,
  formatStatusDateTime,
  formatFailureMessage,
  formatCooldownStatus,
  formatIndexStatus,
  formatLibraryScopeStatus,
  formatLookupCacheStatus,
  formatPanelStateStatus,
  formatRefreshProgress,
  getCooldownTone,
  trimStatusText
} from '../src/ui/status.js';

describe('UI status helpers', () => {
  it('formats library scope labels from configured library ids', () => {
    expect(formatLibraryScopeStatus([])).toBe('全库');
    expect(formatLibraryScopeStatus('')).toBe('全库');
    expect(formatLibraryScopeStatus(' lib-a ')).toBe('lib-a');
    expect(formatLibraryScopeStatus('lib-a, lib-b\nlib-a')).toBe('2 个库');
  });

  it('formats refresh progress fallbacks and system phase', () => {
    expect(formatRefreshProgress(null)).toBe('刷新中');
    expect(formatRefreshProgress({ phase: 'system' })).toBe('读取服务器信息');
    expect(formatRefreshProgress({ phase: 'unknown' })).toBe('刷新中');
  });

  it('formats item refresh progress with item type labels and short library scope', () => {
    const labels = {
      Movie: '电影',
      Series: '剧集'
    };

    expect(formatRefreshProgress({
      phase: 'start',
      itemType: 'Movie',
      libraryId: '1234567890abcdef',
      loaded: 0,
      total: null
    }, labels)).toBe('电影 [12345678] 准备中');

    expect(formatRefreshProgress({
      phase: 'page',
      itemType: 'Series',
      libraryId: 'lib-a',
      loaded: 7,
      total: 20
    }, labels)).toBe('剧集 [lib-a] 7/20');

    expect(formatRefreshProgress({
      phase: 'page',
      itemType: 'Audio',
      loaded: 7,
      total: null
    }, labels)).toBe('Audio 7');

    expect(formatRefreshProgress({
      phase: 'done',
      itemType: 'Movie',
      loaded: 12
    }, labels)).toBe('电影 完成 12');
  });

  it('formats detection failure messages with optional retry countdown', () => {
    expect(formatFailureMessage(null, 1000)).toBe('检测失败');
    expect(formatFailureMessage({ error: '' }, 1000)).toBe('检测失败');
    expect(formatFailureMessage({ error: 'Emby 不可用' }, 1000)).toBe('Emby 不可用');
    expect(formatFailureMessage({
      error: 'Emby 不可用',
      retryAt: 2600
    }, 1000)).toBe('Emby 不可用，2 秒后可自动重试');
    expect(formatFailureMessage({
      error: 'Emby 不可用',
      retryAt: 900
    }, 1000)).toBe('Emby 不可用，1 秒后可自动重试');
  });

  it('formats index, cooldown, lookup cache, and trimmed status text', () => {
    expect(formatIndexStatus({
      lastUpdate: 0,
      itemCount: 12,
      expired: false
    })).toBe('未加载');
    expect(formatIndexStatus({
      lastUpdate: 1000,
      itemCount: 12,
      expired: false
    })).toBe('12 条 / 有效');
    expect(formatIndexStatus({
      lastUpdate: 1000,
      itemCount: 12,
      expired: true
    })).toBe('12 条 / 已过期');

    expect(formatCooldownStatus(0)).toBe('无');
    expect(formatCooldownStatus(1)).toBe('1 秒');
    expect(formatCooldownStatus(1001)).toBe('2 秒');
    expect(getCooldownTone('无')).toBe('success');
    expect(getCooldownTone('2 秒')).toBe('warn');
    expect(formatLookupCacheStatus({ a: {}, b: {} })).toBe('2 条');
    expect(formatLookupCacheStatus(null)).toBe('0 条');
    expect(trimStatusText('')).toBe('');
    expect(trimStatusText('123456789012345678')).toBe('123456789012345678');
    expect(trimStatusText('1234567890123456789')).toBe('123456789012345678...');
  });

  it('formats status timestamps with zh-CN 24-hour local date time output', () => {
    // 使用本地时区构造 Date，保证断言不受运行环境时区影响
    expect(formatStatusDateTime(new Date(2026, 5, 18, 7, 8, 9))).toBe('06/18 07:08:09');
    expect(formatStatusDateTime(new Date(2026, 11, 3, 15, 16, 17))).toBe('12/03 15:16:17');
  });

  it('formats panel state and tone by runtime priority', () => {
    const labels = {
      Movie: '电影'
    };

    expect(formatPanelStateStatus({
      isProcessing: true,
      refreshInProgress: true,
      refreshProgress: { phase: 'system' },
      itemTypeLabels: labels
    })).toEqual({
      state: '页面检测中',
      stateTone: 'info'
    });

    expect(formatPanelStateStatus({
      refreshInProgress: true,
      refreshProgress: {
        phase: 'page',
        itemType: 'Movie',
        libraryId: '1234567890abcdef',
        loaded: 9,
        total: 12
      },
      itemTypeLabels: labels
    })).toEqual({
      state: '电影 [12345678] 9/12',
      stateTone: 'info'
    });

    expect(formatPanelStateStatus({
      cooldownRemainingMs: 3000,
      hasUsableIndex: true,
      lastRefreshError: '网络错误导致刷新失败，需要稍后重新连接服务器',
      staleRefreshError: '旧错误'
    })).toEqual({
      state: '旧缓存可用: 网络错误导致刷新失败，需要稍后重新连...',
      stateTone: 'warn'
    });

    expect(formatPanelStateStatus({
      cooldownRemainingMs: 3000,
      hasUsableIndex: false,
      lastRefreshError: 'Emby 不可用'
    })).toEqual({
      state: '失败: Emby 不可用',
      stateTone: 'error'
    });

    expect(formatPanelStateStatus({
      cooldownRemainingMs: 3000,
      hasUsableIndex: false,
      lastRefreshError: ''
    })).toEqual({
      state: '冷却中',
      stateTone: 'error'
    });

    expect(formatPanelStateStatus({
      hasUsableIndex: true,
      lastRefreshError: '索引刷新失败'
    })).toEqual({
      state: '旧缓存可用: 索引刷新失败',
      stateTone: 'warn'
    });

    expect(formatPanelStateStatus({
      hasUsableIndex: false,
      lastRefreshError: '索引刷新失败'
    })).toEqual({
      state: '上次失败: 索引刷新失败',
      stateTone: 'error'
    });

    expect(formatPanelStateStatus({
      lastUpdate: 1000
    })).toEqual({
      state: '可用',
      stateTone: 'success'
    });

    expect(formatPanelStateStatus({})).toEqual({
      state: '空闲',
      stateTone: 'neutral'
    });
  });

  it('builds the full status snapshot model from runtime values', () => {
    expect(buildStatusSnapshotModel({
      site: 'JavBus',
      hasValidConfig: true,
      libraryIds: 'lib-a, lib-b',
      isProcessing: false,
      refreshInProgress: false,
      refreshProgress: null,
      cooldownRemainingMs: 1201,
      hasUsableIndex: true,
      lastRefreshError: '刷新失败但旧缓存仍可使用',
      staleRefreshError: '',
      lastUpdate: 1000,
      itemCount: 42,
      expired: true,
      updatedAt: '2026-06-18 15:00:00',
      lookupCache: { a: {}, b: {}, c: {} },
      itemTypeLabels: { Movie: '电影' }
    })).toEqual({
      site: 'JavBus',
      config: '已配置',
      libraryScope: '2 个库',
      state: '旧缓存可用: 刷新失败但旧缓存仍可使用',
      stateTone: 'warn',
      index: '42 条 / 已过期',
      updatedAt: '2026-06-18 15:00:00',
      cooldown: '2 秒',
      lookupCache: '3 条'
    });

    expect(buildStatusSnapshotModel({
      site: '未知',
      hasValidConfig: false,
      libraryIds: [],
      lastUpdate: 0,
      itemCount: 0,
      expired: false,
      updatedAt: '从未',
      lookupCache: null
    })).toEqual({
      site: '未知',
      config: '未完成',
      libraryScope: '全库',
      state: '空闲',
      stateTone: 'neutral',
      index: '未加载',
      updatedAt: '从未',
      cooldown: '无',
      lookupCache: '0 条'
    });

    expect(buildStatusSnapshotModel({
      site: '未知',
      updatedAt: '',
      lookupCache: {}
    }).updatedAt).toBe('从未');
  });

  it('builds panel state decision objects with the same priority branches', () => {
    const labels = {
      Movie: '电影'
    };

    expect(buildPanelStateDecision({
      isProcessing: true,
      refreshInProgress: true,
      refreshProgress: { phase: 'system' },
      itemTypeLabels: labels
    })).toEqual({
      state: '页面检测中',
      stateTone: 'info'
    });

    expect(buildPanelStateDecision({
      refreshInProgress: true,
      refreshProgress: {
        phase: 'page',
        itemType: 'Movie',
        libraryId: '1234567890abcdef',
        loaded: 9,
        total: 12
      },
      itemTypeLabels: labels
    })).toEqual({
      state: '电影 [12345678] 9/12',
      stateTone: 'info'
    });

    expect(buildPanelStateDecision({
      cooldownRemainingMs: 3000,
      hasUsableIndex: false,
      lastRefreshError: ''
    })).toEqual({
      state: '冷却中',
      stateTone: 'error'
    });
  });

  it('builds status rows from a snapshot with stable labels and tones', () => {
    expect(buildStatusRows({
      site: 'JavBus',
      config: '已配置',
      libraryScope: '2 个库',
      state: '可用',
      stateTone: 'success',
      index: '42 条 / 有效',
      updatedAt: '2026-06-18 15:00:00',
      cooldown: '2 秒',
      lookupCache: '3 条'
    })).toEqual([
      { label: '站点', value: 'JavBus', tone: 'neutral' },
      { label: '配置', value: '已配置', tone: 'success' },
      { label: '媒体库', value: '2 个库', tone: 'neutral' },
      { label: '状态', value: '可用', tone: 'success' },
      { label: '索引', value: '42 条 / 有效', tone: 'neutral' },
      { label: '最近更新', value: '2026-06-18 15:00:00', tone: 'neutral' },
      { label: '冷却', value: '2 秒', tone: 'warn' },
      { label: '页面缓存', value: '3 条', tone: 'neutral' }
    ]);

    expect(buildStatusRows({
      site: '未知',
      config: '未完成',
      libraryScope: '全库',
      state: '空闲',
      stateTone: 'neutral',
      index: '未加载',
      updatedAt: '从未',
      cooldown: '无',
      lookupCache: '0 条'
    })[1]).toEqual({
      label: '配置',
      value: '未完成',
      tone: 'warn'
    });
  });
});
