import { normalizeLibraryIds } from '../core/settings.js';

export function formatLibraryScopeStatus(libraryIds) {
  const normalizedLibraryIds = normalizeLibraryIds(libraryIds);
  if (!normalizedLibraryIds.length) {
    return '全库';
  }
  if (normalizedLibraryIds.length === 1) {
    return normalizedLibraryIds[0];
  }
  return `${normalizedLibraryIds.length} 个库`;
}

export function formatRefreshProgress(progress, itemTypeLabels = {}) {
  if (!progress) {
    return '刷新中';
  }

  const itemTypeLabel = itemTypeLabels[progress.itemType] || progress.itemType || '媒体';
  const scopeLabel = progress.libraryId ? ` [${String(progress.libraryId).slice(0, 8)}]` : '';
  if (progress.phase === 'system') {
    return '读取服务器信息';
  }
  if (progress.phase === 'start') {
    return `${itemTypeLabel}${scopeLabel} 准备中`;
  }
  if (progress.phase === 'page') {
    const total = Number(progress.total);
    return Number.isFinite(total) && total > 0
      ? `${itemTypeLabel}${scopeLabel} ${progress.loaded}/${total}`
      : `${itemTypeLabel}${scopeLabel} ${progress.loaded}`;
  }
  if (progress.phase === 'done') {
    return `${itemTypeLabel}${scopeLabel} 完成 ${progress.loaded}`;
  }

  return '刷新中';
}

export function formatFailureMessage(cacheResult, now = Date.now()) {
  if (!cacheResult) {
    return '检测失败';
  }

  if (cacheResult.retryAt) {
    const seconds = Math.max(1, Math.ceil((cacheResult.retryAt - now) / 1000));
    return `${cacheResult.error}，${seconds} 秒后可自动重试`;
  }

  return cacheResult.error || '检测失败';
}

export function formatIndexStatus({ lastUpdate, itemCount, expired }) {
  return lastUpdate
    ? `${itemCount} 条${expired ? ' / 已过期' : ' / 有效'}`
    : '未加载';
}

export function formatCooldownStatus(cooldownRemainingMs) {
  return cooldownRemainingMs > 0 ? `${Math.ceil(cooldownRemainingMs / 1000)} 秒` : '无';
}

export function getCooldownTone(value) {
  return value === '无' ? 'success' : 'warn';
}

export function formatLookupCacheStatus(lookupCache) {
  return `${Object.keys(lookupCache || {}).length} 条`;
}

export function formatStatusDateTime(timestamp) {
  const date = new Date(timestamp);
  return date.toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

export function buildPanelStateDecision({
  isProcessing = false,
  refreshInProgress = false,
  refreshProgress = null,
  cooldownRemainingMs = 0,
  hasUsableIndex = false,
  lastRefreshError = '',
  staleRefreshError = '',
  lastUpdate = 0,
  itemTypeLabels = {}
} = {}) {
  if (isProcessing) {
    return {
      state: '页面检测中',
      stateTone: 'info'
    };
  }

  if (refreshInProgress) {
    return {
      state: formatRefreshProgress(refreshProgress, itemTypeLabels),
      stateTone: 'info'
    };
  }

  if (cooldownRemainingMs > 0) {
    if (hasUsableIndex) {
      return {
        state: `旧缓存可用: ${trimStatusText(lastRefreshError || staleRefreshError)}`,
        stateTone: 'warn'
      };
    }

    return {
      state: lastRefreshError ? `失败: ${trimStatusText(lastRefreshError)}` : '冷却中',
      stateTone: 'error'
    };
  }

  if (lastRefreshError) {
    if (hasUsableIndex) {
      return {
        state: `旧缓存可用: ${trimStatusText(lastRefreshError)}`,
        stateTone: 'warn'
      };
    }

    return {
      state: `上次失败: ${trimStatusText(lastRefreshError)}`,
      stateTone: 'error'
    };
  }

  if (lastUpdate) {
    return {
      state: '可用',
      stateTone: 'success'
    };
  }

  return {
    state: '空闲',
    stateTone: 'neutral'
  };
}

export function formatPanelStateStatus(options = {}) {
  return buildPanelStateDecision(options);
}

export function buildStatusSnapshotModel({
  site,
  hasValidConfig = false,
  libraryIds = [],
  isProcessing = false,
  refreshInProgress = false,
  refreshProgress = null,
  cooldownRemainingMs = 0,
  hasUsableIndex = false,
  lastRefreshError = '',
  staleRefreshError = '',
  lastUpdate = 0,
  itemCount = 0,
  expired = false,
  updatedAt = '从未',
  lookupCache = {},
  itemTypeLabels = {}
} = {}) {
  const panelStateStatus = formatPanelStateStatus({
    isProcessing,
    refreshInProgress,
    refreshProgress,
    cooldownRemainingMs,
    hasUsableIndex,
    lastRefreshError,
    staleRefreshError,
    lastUpdate,
    itemTypeLabels
  });

  return {
    site,
    config: hasValidConfig ? '已配置' : '未完成',
    libraryScope: formatLibraryScopeStatus(libraryIds),
    state: panelStateStatus.state,
    stateTone: panelStateStatus.stateTone,
    index: formatIndexStatus({ lastUpdate, itemCount, expired }),
    updatedAt: updatedAt || '从未',
    cooldown: formatCooldownStatus(cooldownRemainingMs),
    lookupCache: formatLookupCacheStatus(lookupCache)
  };
}

export function buildStatusRows(snapshot = {}) {
  return [
    { label: '站点', value: snapshot.site, tone: 'neutral' },
    { label: '配置', value: snapshot.config, tone: snapshot.config === '已配置' ? 'success' : 'warn' },
    { label: '媒体库', value: snapshot.libraryScope, tone: 'neutral' },
    { label: '状态', value: snapshot.state, tone: snapshot.stateTone || 'neutral' },
    { label: '索引', value: snapshot.index, tone: 'neutral' },
    { label: '最近更新', value: snapshot.updatedAt, tone: 'neutral' },
    { label: '冷却', value: snapshot.cooldown, tone: getCooldownTone(snapshot.cooldown) },
    { label: '页面缓存', value: snapshot.lookupCache, tone: 'neutral' }
  ];
}

export function trimStatusText(text) {
  if (!text) {
    return '';
  }
  return text.length > 18 ? `${text.slice(0, 18)}...` : text;
}
