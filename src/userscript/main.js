import { detailQueue, duplicateGroups, matchesView, needsMedia, normalizeView, summarize } from '../core/library.js';
import { duplicateCenter, mediaLine, viewControls } from '../ui/library-view.js';
import { el, icon } from '../ui/elements.js';
import panelStyle from '../ui/panel.css';
import badgeStyle from '../ui/badge.css';
import { buildEmbyDirectLink, buildEmbySearchLink } from '../core/emby-links.js';
import { normalizeServerUrl, normalizeLibraryIds, formatLibraryIdsForInput } from '../core/settings.js';
import { extractCode, extractAllCodes, extractLeadingCode, normalizeText, normalizeLookupKey, checkMovieExists } from '../core/matcher.js';
import { indexEmbyItems, indexEmbyItemsChunked } from '../core/indexer.js';
import { createEmbyClientCore } from '../core/emby-client.js';
import { createUserscriptHttp } from './http.js';
import { buildExistsBadgeModel, buildMissingBadgeModel, buildFailedBadgeModel, buildPendingBadgeModel, buildMissingBadgeCopyFeedback } from '../ui/badge-model.js';
import { describeSources, qualityHint, deleteLibraryItem } from '../core/media.js';

(function() {
  'use strict';

  // 检测运行环境：油猴 (Tampermonkey/Violentmonkey) vs Chrome 扩展 content script
  if (typeof GM_setValue === 'undefined' || typeof GM_getValue === 'undefined') {
    console.warn('[EmbyChecker] 检测到非油猴环境，GM_* API 不可用。');
    console.warn('[EmbyChecker] 本项目仅支持 Tampermonkey/Violentmonkey；Chrome 扩展线已冻结。');
    return;
  }

  const SCRIPT_VERSION = __SCRIPT_VERSION__;
  const EMBY_INDEX_CACHE_SCHEMA_VERSION = 6;
  const SETTINGS_EXPORT_SCHEMA_VERSION = 1;

  const STORAGE_KEYS = {
    settings: 'emby_checker_enhanced_settings',
    indexCache: 'emby_checker_enhanced_index_cache',
    lookupCache: 'emby_checker_enhanced_lookup_cache',
    lastRefreshFailure: 'emby_checker_enhanced_last_refresh_failure',
    debugEnabled: 'emby_checker_enhanced_debug_enabled',
    panelState: 'emby_checker_enhanced_panel_state'
  };

  const DEFAULT_SETTINGS = {
    emby: {
      serverUrl: 'http://127.0.0.1:8096',
      apiKey: '',
      userId: '',
      libraryIds: []
    },
    cacheDuration: 20 * 60 * 1000,
    failureCooldown: 60 * 1000,
    debug: false,
    selectors: {
      javbus: {
        photoInfoDate: '.photo-info date:first-of-type',
        allPhotoInfoDates: '.photo-info date',
        // JavBus 改版后的番号元素（如 <savdiv class="sav-id" data-av="VENX-377">VENX-377</savdiv>）
        avId: 'savdiv.sav-id',
        xpathSpan: '/html/body/div[5]/div[1]/div[2]/p[1]/span[2]'
      },
      javdb: {
        preferredCandidates: [
          '[data-clipboard-text]',
          '.video-meta-panel .first-block .value',
          '.video-meta-panel .panel-block .value',
          '.movie-panel-info .panel-block .value',
          '.panel-block .value',
          '.uid'
        ],
        candidates: [
          'h2.title strong',
          'h2.title',
          'strong.current-title',
          '.current-title',
          '.video-title strong',
          '.video-title',
          '.uid',
          '.first-block .value',
          '.panel-block .value',
          '[data-clipboard-text]'
        ]
      },
      sehuatang: {
        titleLinks: 'a.s.xst, a.xst, li.pbw h3 a[href*="viewthread"]',
        threadSubject: 'span#thread_subject'
      }
    }
  };

  const EMBY_SYSTEM_INFO_TIMEOUT_MS = 15000;
  const EMBY_STALE_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  const EMBY_ITEM_TYPE_LABELS = {
    Movie: '电影',
    Series: '剧集'
  };
  const INTERNAL_ELEMENT_SELECTOR = '.ec-panel, .ec-badge, .ec-toast, .ec-toast-container, .ec-reopen-btn, .ec-confirm';

  const settings = (() => { try { return loadSettings(); } catch(e) { console.error('[EmbyChecker] loadSettings failed:', e.message); return cloneObject(DEFAULT_SETTINGS); } })();
  const debugEnabled = (() => { try { return settings.debug || Boolean(GM_getValue(STORAGE_KEYS.debugEnabled, false)); } catch(e) { return false; } })();

  const embyCache = {
    entries: new Map(),
    itemCount: 0,
    serverId: null,
    exactIndex: new Map(),
    cleanIndex: new Map(),
    codeIndex: new Map(),
    lastUpdate: 0,
    cacheDuration: settings.cacheDuration,
    refreshInProgress: false,
    activeRefreshId: 0,
    activeRefreshSourceKey: '',
    lastRefreshFailedAt: 0,
    lastRefreshError: '',
    failureCooldown: settings.failureCooldown,
    sourceKey: getCurrentEmbySourceKey(),
    staleRefreshError: '',
    refreshProgress: null
  };


  const http = createUserscriptHttp({ GM_xmlhttpRequest });
  const lookupCache = new Map();
  let revision = 0;
  let scanTimer = null;
  let viewKey, view, toolsUI, visibility, filterTimer;
  let privateRoot;
  let filterButton;
  let moreInfo;
  let refreshButton;
  let submitting = false;
  let refreshRequestSequence = 0;
  let isProcessing = false;
  const details = detailQueue(id => {
    const config = settings.emby;
    return http.requestJsonOnce(itemUrl(config,id),12000,config.apiKey);
  });
  const hiddenCards = new Set();
  const badgeActions = new WeakMap();
  const deletingItemIds = new Set();
  let deleteConfirmElement = null;
  let deleteConfirmCleanup = null;
  let tabSyncChannel = null;
  let statusPanel = null;
  let statusPanelBody = null;
  let statusPanelFooter = null;
  let statusPanelTimer = null;
  let statusPanelCollapsed = false;
  let statusPanelDocked = false;
  let statusPanelPreviewActive = false;
  let statusPanelPreviewTimer = null;
  let foldButton;
  let statusPanelHeaderTitle = null;
  let statusPanelHeaderTools = null;
  let statusPanelBranding = null;
  let statusPanelSettings = null;
  let statusPanelSettingsVisible = false;
  let statusPanelSettingsInputs = null;
  let statusPanelImportBox = null;
  let statusPanelImportTextarea = null;
  let reopenButton = null;
  let toastContainer = null;

  const panelState = (() => { try { return loadPanelState(); } catch(e) {
    console.error('[EmbyChecker] loadPanelState failed:', e.message);
    return { top: 16, right: 16, left: null, docked: false, side: 'right', hidden: false };
  } })();

// ===================================================================
// [SECTION: Init] — 初始化入口
// ===================================================================

  function init() {
    if (!isSupportedHost()) return;
    window.addEventListener('pagehide', closeDeleteConfirmPopover);
    const host = document.createElement('div');
    host.className = 'ec-private';
    privateRoot = host.attachShadow({ mode: 'closed' });
    document.body.appendChild(host);
    injectStyles();
    hydratePersistentIndexCache();
    hydrateFailureState();
    registerMenuCommands();
    mountToastContainer();
    viewKey = 'emby_checker_library_view_' + detectSiteLabel();
    try { view = normalizeView(GM_getValue(viewKey, {})); } catch { view = normalizeView(); }
    installBadgeDelegation();
    installHover();
    if (typeof IntersectionObserver === 'function') {
      visibility = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const action = bindings.get(entry.target);
          if (entry.isIntersecting && action) loadSummary(action);
        }
      }, { rootMargin:'180px' });
    }
    mountStatusPanel();
    initTabSyncChannel();
    startDetection();
  }
// ===================================================================
// [SECTION: Styles] — 注入样式表（后续可逐步迁移 inline CSS 到此处）
// ===================================================================

  function injectStyles() {
    const local = el('style', '', panelStyle);
    privateRoot.append(local);
    const style = el('style', '', badgeStyle);
    style.id = 'ec-injected-styles';
    (document.head || document.documentElement).append(style);
  }

// [SECTION: Config] — 默认配置、设置加载/合并/导入导出
// ===================================================================

  function loadSettings() {
    const savedSettings = GM_getValue(STORAGE_KEYS.settings, null);
    if (!savedSettings || typeof savedSettings !== 'object') {
      return cloneObject(DEFAULT_SETTINGS);
    }

    if (savedSettings.emby?.serverUrl) {
      try { savedSettings.emby.serverUrl = validBase(savedSettings.emby.serverUrl); }
      catch { return cloneObject(DEFAULT_SETTINGS); }
    }
    const mergedSettings = cloneObject(DEFAULT_SETTINGS);
    mergedSettings.emby = {
      ...mergedSettings.emby,
      ...(savedSettings.emby || {}),
      libraryIds: normalizeLibraryIds(savedSettings.emby?.libraryIds)
    };
    mergedSettings.cacheDuration = Number(savedSettings.cacheDuration) || mergedSettings.cacheDuration;
    mergedSettings.failureCooldown = Number(savedSettings.failureCooldown) || mergedSettings.failureCooldown;
    mergedSettings.debug = Boolean(savedSettings.debug);
    mergedSettings.selectors = {
      javbus: {
        ...mergedSettings.selectors.javbus,
        ...(savedSettings.selectors?.javbus || {})
      },
      javdb: {
        ...mergedSettings.selectors.javdb,
        candidates: Array.isArray(savedSettings.selectors?.javdb?.candidates)
          ? savedSettings.selectors.javdb.candidates
          : mergedSettings.selectors.javdb.candidates
      },
      sehuatang: {
        ...mergedSettings.selectors.sehuatang,
        ...(savedSettings.selectors?.sehuatang || {})
      }
    };

    return mergedSettings;
  }
  function cloneObject(value) {
    return JSON.parse(JSON.stringify(value));
  }
  function applySettingsToRuntime(nextSettings) {
    const previousSourceKey = getCurrentEmbySourceKey();
    const keyChanged = settings.emby.apiKey !== nextSettings.emby.apiKey;
    closeDeleteConfirmPopover();
    resetPageDetectionState();

    settings.emby.serverUrl = nextSettings.emby.serverUrl;
    settings.emby.apiKey = nextSettings.emby.apiKey;
    settings.emby.userId = nextSettings.emby.userId;
    settings.emby.libraryIds = normalizeLibraryIds(nextSettings.emby.libraryIds);
    settings.cacheDuration = nextSettings.cacheDuration;
    settings.failureCooldown = nextSettings.failureCooldown;
    settings.debug = nextSettings.debug;
    settings.selectors = cloneObject(nextSettings.selectors);

    embyCache.cacheDuration = settings.cacheDuration;
    embyCache.failureCooldown = settings.failureCooldown;
    embyCache.sourceKey = getCurrentEmbySourceKey();
    invalidateRefreshContext();

    if (embyCache.sourceKey !== previousSourceKey || keyChanged) {
      // 服务器/用户/媒体库变更：清空旧索引，防止用旧服务器的索引匹配新库导致误判
      resetEmbyIndexData();
      GM_setValue(STORAGE_KEYS.indexCache, null);
      embyCache.lastRefreshFailedAt = 0;
      embyCache.lastRefreshError = '';
      embyCache.staleRefreshError = '';
    }
  }
  function buildUpdatedSettingsFromValues(values) {
    const updatedSettings = cloneObject(settings);
    updatedSettings.emby.serverUrl = values.serverUrl.trim();
    updatedSettings.emby.apiKey = resolveKey(values);
    updatedSettings.emby.userId = values.userId.trim();
    updatedSettings.emby.libraryIds = normalizeLibraryIds(values.libraryIds);
    updatedSettings.cacheDuration = Math.max(1, Number(values.cacheMinutes) || 20) * 60 * 1000;
    updatedSettings.failureCooldown = Math.max(10, Number(values.cooldownSeconds) || 60) * 1000;
    return updatedSettings;
  }
  function getSettingsFormValues() {
    if (!statusPanelSettingsInputs) {
      return null;
    }

    return {
      serverUrl: statusPanelSettingsInputs.serverUrl.value,
      apiKey: statusPanelSettingsInputs.apiKey.value,
      userId: statusPanelSettingsInputs.userId.value,
      libraryIds: statusPanelSettingsInputs.libraryIds.value,
      cacheMinutes: statusPanelSettingsInputs.cacheMinutes.value,
      cooldownSeconds: statusPanelSettingsInputs.cooldownSeconds.value
    };
  }
  function validBase(value) {
    if (!value?.trim() || (/^[a-z]+:\/\//i.test(value.trim()) && !/^https?:/i.test(value.trim()))) {
      throw new Error('请检查服务器地址');
    }
    const url = new URL(normalizeServerUrl(value));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('请使用不含凭据、参数或锚点的 Emby 地址');
    }
    return url.href.replace(/\/+$/, '');
  }
  function resolveKey(values) {
    if (!values.serverUrl.trim()) return '';
    const url = validBase(values.serverUrl);
    if (values.apiKey.trim()) return values.apiKey.trim();
    if (settings.emby.serverUrl && url === validBase(settings.emby.serverUrl)) return settings.emby.apiKey;
    return '';
  }
  function buildSettingsExportPayload(candidateSettings) {
    return {
      app: 'javbus-emby-checker-ultra',
      schemaVersion: SETTINGS_EXPORT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      settings: { ...candidateSettings, emby: {
        serverUrl: validBase(candidateSettings.emby.serverUrl),
        userId: candidateSettings.emby.userId, libraryIds: candidateSettings.emby.libraryIds
      } }
    };
  }
  function normalizeImportedSettings(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('配置格式无效');
    }

    const rawSettings = payload.settings && typeof payload.settings === 'object'
      ? payload.settings
      : payload;
    const mergedSettings = cloneObject(settings);

    mergedSettings.emby = {
      ...mergedSettings.emby,
      ...(rawSettings.emby || {}),
      libraryIds: normalizeLibraryIds(rawSettings.emby?.libraryIds)
    };
    mergedSettings.cacheDuration = resolveImportedCacheDuration(rawSettings, mergedSettings.cacheDuration);
    mergedSettings.failureCooldown = resolveImportedFailureCooldown(rawSettings, mergedSettings.failureCooldown);
    mergedSettings.debug = typeof rawSettings.debug === 'boolean' ? rawSettings.debug : mergedSettings.debug;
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
  function resolveImportedCacheDuration(rawSettings, fallbackDuration) {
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
  function resolveImportedFailureCooldown(rawSettings, fallbackCooldown) {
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
  function handleClearCache(showAlert) {
    clearPersistentCaches();

    showToast('本地缓存已清空。', 'info');
  }
  function configureEmbySettings() {
    closeDeleteConfirmPopover();
    const shouldOpen = panelState.hidden || statusPanelDocked || statusPanelCollapsed || !statusPanelSettingsVisible;

    panelState.hidden = false;
    statusPanelPreviewActive = false;
    statusPanelCollapsed = false;
    statusPanelDocked = false;
    panelState.docked = false;
    statusPanelSettingsVisible = shouldOpen;

    syncSettingsFormValues();

    persistPanelState();
    applyPanelMode();
    showToast(statusPanelSettingsVisible ? '已展开面板设置。' : '已收起面板设置。', 'info');
  }
  function clearPersistentCaches() {
    closeDeleteConfirmPopover();
    invalidateRefreshContext();
    resetEmbyIndexData();
    embyCache.lastRefreshFailedAt = 0;
    embyCache.lastRefreshError = '';
    embyCache.sourceKey = getCurrentEmbySourceKey();
    embyCache.staleRefreshError = '';
    embyCache.refreshProgress = null;

    lookupCache.clear();

    GM_setValue(STORAGE_KEYS.indexCache, null);
    GM_setValue(STORAGE_KEYS.lookupCache, {});
    GM_setValue(STORAGE_KEYS.lastRefreshFailure, null);
    persistFailureState();
    resetPageDetectionState();
    updateStatusPanel();
  }
  function resetEmbyIndexData() {
    embyCache.entries = new Map();
    embyCache.itemCount = 0;
    embyCache.serverId = null;
    embyCache.exactIndex = new Map();
    embyCache.cleanIndex = new Map();
    embyCache.codeIndex = new Map();
    embyCache.lastUpdate = 0;
  }
  function hasValidEmbyConfig(candidateSettings = settings) {
    const { serverUrl, apiKey, userId } = candidateSettings.emby;
    const invalidValues = ['YOUR_EMBY_API_KEY', 'YOUR_EMBY_USER_ID'];

    return Boolean(
      serverUrl &&
      apiKey &&
      userId &&
      !invalidValues.includes(apiKey) &&
      !invalidValues.includes(userId)
    );
  }

// ===================================================================
// [SECTION: Cache] — 索引缓存、查询缓存、失败状态持久化
// ===================================================================

  function hydratePersistentIndexCache() {
    let saved;
    try { saved = GM_getValue(STORAGE_KEYS.indexCache, null); } catch(e) { return; }
    if (!saved || typeof saved !== 'object') {
      return;
    }

    const now = Date.now();
    const sourceKey = getCurrentEmbySourceKey();
    const cacheMatchesRuntime = saved.schemaVersion === EMBY_INDEX_CACHE_SCHEMA_VERSION &&
      saved.sourceKey === sourceKey;

    if (!cacheMatchesRuntime || !saved.lastUpdate || now - saved.lastUpdate > EMBY_STALE_CACHE_MAX_AGE_MS) {
      return;
    }

    if (!saved.serverId || !Array.isArray(saved.entries) || saved.entries.length !== saved.itemCount ||
        saved.entries.some(item => !item?.Id || !item.Name?.trim?.())) return;
    try {
      const entries = new Map(saved.entries.map(item => [item.Id, item]));
      if (entries.size !== saved.itemCount) return;
      const restored = { entries, exactIndex: new Map(), cleanIndex: new Map(), codeIndex: new Map() };
      indexEmbyItems(saved.entries, restored.exactIndex, restored.cleanIndex, restored.codeIndex);
      Object.assign(embyCache, restored, { serverId: saved.serverId, lastUpdate: saved.lastUpdate });
    } catch { return; }
    embyCache.itemCount = Number(saved.itemCount) || 0;
    embyCache.sourceKey = sourceKey;

    logDebug('Loaded persistent Emby index cache.', {
      itemCount: embyCache.itemCount,
      updatedAt: embyCache.lastUpdate
    });
    updateStatusPanel();
  }
  function hydrateFailureState() {
    let saved;
    try { saved = GM_getValue(STORAGE_KEYS.lastRefreshFailure, null); } catch(e) { return; }
    if (!saved || typeof saved !== 'object') {
      return;
    }

    if (saved.schemaVersion !== EMBY_INDEX_CACHE_SCHEMA_VERSION || saved.sourceKey !== getCurrentEmbySourceKey()) {
      return;
    }

    embyCache.lastRefreshFailedAt = Number(saved.at) || 0;
    embyCache.lastRefreshError = saved.error || '';
    updateStatusPanel();
  }
  function persistFailureState() {
    try {
      GM_setValue(STORAGE_KEYS.lastRefreshFailure, {
        schemaVersion: EMBY_INDEX_CACHE_SCHEMA_VERSION,
        sourceKey: getCurrentEmbySourceKey(),
        at: embyCache.lastRefreshFailedAt,
        error: embyCache.lastRefreshError
      });
    } catch (error) {
      console.warn('[EmbyChecker] 失败状态写入失败:', error.message);
    }
    updateStatusPanel();
  }
  function persistIndexCache() {
    try {
      GM_setValue(STORAGE_KEYS.indexCache, {
        schemaVersion: EMBY_INDEX_CACHE_SCHEMA_VERSION,
        sourceKey: getCurrentEmbySourceKey(),
        itemCount: embyCache.itemCount,
        serverId: embyCache.serverId,
        lastUpdate: embyCache.lastUpdate,
        entries: Array.from(embyCache.entries.values())
      });
    } catch (error) {
      console.warn('[EmbyChecker] 索引缓存写入失败:', error.message);
    }
  }
  function isCacheExpired() {
    return !embyCache.lastUpdate || Date.now() - embyCache.lastUpdate > embyCache.cacheDuration;
  }
  function hasUsableEmbyIndex() {
    return Boolean(embyCache.lastUpdate && embyCache.serverId && embyCache.sourceKey === getCurrentEmbySourceKey());
  }
  function getCurrentEmbySourceKey() {
    const serverUrl = settings?.emby?.serverUrl ? validBase(settings.emby.serverUrl) : '';
    const userId = settings?.emby?.userId ? settings.emby.userId.trim() : '';
    const libraryIds = normalizeLibraryIds(settings?.emby?.libraryIds).slice().sort().join(',');
    return `${serverUrl}::${userId}::${libraryIds}`;
  }

// ===================================================================
// [SECTION: EmbyClient] — Emby API 客户端
// ===================================================================

  function createRefreshContext() {
    return {
      id: ++refreshRequestSequence,
      sourceKey: getCurrentEmbySourceKey()
    };
  }
  function activateRefreshContext(context) {
    embyCache.activeRefreshId = context.id;
    embyCache.activeRefreshSourceKey = context.sourceKey;
  }
  function isRefreshContextCurrent(context) {
    return Boolean(
      context &&
      embyCache.activeRefreshId === context.id &&
      embyCache.activeRefreshSourceKey === context.sourceKey
    );
  }
  function invalidateRefreshContext() {
    embyCache.activeRefreshId = 0;
    embyCache.activeRefreshSourceKey = '';
    embyCache.refreshInProgress = false;
    embyCache.refreshProgress = null;
    updateStatusPanel();
  }
  function createRefreshProgressUpdater(context) {
    return (progress) => {
      if (!isRefreshContextCurrent(context)) {
        return;
      }
      embyCache.refreshProgress = progress ? { ...progress } : null;
      updateStatusPanel();
    };
  }
  function commitRefreshSuccess(serverId, count, sourceKey) {
    embyCache.serverId = serverId;
    embyCache.itemCount = count;
    embyCache.lastUpdate = Date.now();
    embyCache.sourceKey = sourceKey;
    embyCache.lastRefreshFailedAt = 0;
    embyCache.lastRefreshError = '';
    embyCache.staleRefreshError = '';
    embyCache.refreshInProgress = false;
    embyCache.refreshProgress = null;
    persistIndexCache();
    persistFailureState();
  }
  function commitRefreshFailure(errorMessage) {
    embyCache.lastRefreshFailedAt = Date.now();
    embyCache.lastRefreshError = errorMessage;
    embyCache.refreshInProgress = false;
    embyCache.refreshProgress = null;
    persistFailureState();
  }


  // Only the current job may publish its complete snapshot. Never merge partial pages.
  async function refresh(force = false) {
    if (!hasValidEmbyConfig()) return;
    if (!force && (embyCache.refreshInProgress || !isCacheExpired() ||
        Date.now() - embyCache.lastRefreshFailedAt < embyCache.failureCooldown)) return;
    if (deletingItemIds.size) return showToast('正在处理删除，请稍后刷新。', 'warn');
    const context = createRefreshContext();
    const config = { ...settings.emby, serverUrl: validBase(settings.emby.serverUrl) };
    const guard = () => {
      if (!isRefreshContextCurrent(context)) throw new Error('已取消');
    };
    const client = createEmbyClientCore({ requestJson: (url, options) => {
      guard();
      return http.requestJson(url, options);
    } });
    activateRefreshContext(context);
    embyCache.refreshInProgress = true;
    closeDeleteConfirmPopover();
    updateStatusPanel();
    const next = { exactIndex: new Map(), cleanIndex: new Map(), codeIndex: new Map() };
    updateFilters();
    next.entries = new Map();
    try {
      const result = await client.fetchLibraryItems({
        ...config, onProgress: createRefreshProgressUpdater(context),
        onItems: async (items) => {
          guard();
          const unique = items.filter(item => {
            if (!item.Name?.trim?.()) throw new Error('条目缺少名称，无法构建完整索引');
            if (next.entries.has(item.Id)) return false;
            const { Id, Name, OriginalTitle, ProductionYear, Type } = item;
            next.entries.set(Id, { Id, Name, OriginalTitle, ProductionYear, Type });
            return true;
          });
          await indexEmbyItemsChunked(unique, next.exactIndex, next.cleanIndex, next.codeIndex, {
            yieldControl: async () => {
              await new Promise(resolve => window.setTimeout(resolve, 0));
              guard();
            }
          });
        }
      });
      guard();
      if (embyCache.serverId && embyCache.serverId !== result.serverId) closeDeleteConfirmPopover();
      Object.assign(embyCache, next);
      commitRefreshSuccess(result.serverId, next.entries.size, context.sourceKey);
      if (force) showToast('索引已更新，共 ' + next.entries.size + ' 条。', 'success');
    } catch (error) {
      if (!isRefreshContextCurrent(context)) return;
      commitRefreshFailure(error.message);
      closeDeleteConfirmPopover();
      if (force) showToast(error.message + (hasUsableEmbyIndex() ? '，仍在使用上次完整索引。' : ''), 'warn');
    }
    resetPageDetectionState();
    scanCurrentPage();
  }

  function getEmbyDirectLink(itemId) {
    return buildEmbyDirectLink({ serverUrl: settings.emby.serverUrl, itemId, serverId: embyCache.serverId });
  }
  function getEmbySearchLink(query) {
    return buildEmbySearchLink({ serverUrl: settings.emby.serverUrl, query });
  }
// ===================================================================
// [SECTION: Sites] — 各站点适配器
// ===================================================================

  function isSupportedHost() {
    return [
      'javbus.com',
      'www.javbus.com',
      'javdb.com',
      'www.javdb.com',
      'www.sehuatang.net'
    ].includes(window.location.hostname);
  }
  function detectSiteLabel() {
    if (isJavBusPage()) {
      return 'JavBus';
    }
    if (isJavDbPage()) {
      return 'JavDB';
    }
    if (isSehuatangPage()) {
      return 'Sehuatang';
    }
    return window.location.hostname;
  }
  let siteScannersCache = null;
  function getActiveSiteScanner() {
    if (!siteScannersCache) {
      siteScannersCache = buildSiteScanners();
    }
    const siteScanners = siteScannersCache;
    if (isJavBusPage()) {
      return siteScanners.javbus;
    }
    if (isJavDbPage()) {
      return siteScanners.javdb;
    }
    if (isSehuatangPage()) {
      return siteScanners.sehuatang;
    }
    return null;
  }
  function createJavBusScanner() {
    return {
      collectCandidates(root, pushCandidate) {
        const localCandidates = [];
        const pushLocal = (element, type) => {
          if (element) {
            localCandidates.push({ element, type });
          }
        };

        // JavBus 新版：番号位于 savdiv.sav-id（data-av 属性/文本为番号）
        collectMatchingElements(root, settings.selectors.javbus.avId, (element) => {
          pushLocal(element, 'javbus-av-id');
        });

        // 页面存在新版 sav-id 结构时，跳过旧版 date/xpath 候选，
        // 避免同一影片（date 徽章进 .item-tag + sav-id 徽章进 afterend）出现两个徽章；
        // 旧版页面（无 sav-id）则回退到 date/xpath 收集
        const hasAvId = localCandidates.some((candidate) => candidate.type === 'javbus-av-id');
        if (!hasAvId) {
          collectMatchingElements(root, settings.selectors.javbus.allPhotoInfoDates, (element) => {
            pushLocal(element, 'javbus-date');
          });

          if (root === document) {
            const xpathNode = document.evaluate(
              settings.selectors.javbus.xpathSpan,
              document,
              null,
              XPathResult.FIRST_ORDERED_NODE_TYPE,
              null
            ).singleNodeValue;
            pushLocal(xpathNode, 'javbus-xpath');
          }
        }

        // Each card gets its own badge, even when the same code appears twice.
        for (const { element, type } of localCandidates) pushCandidate(element, type);
      },
      inferElementType(element) {
        return getJavBusElementType(element);
      },
      getLookupTitle(element) {
        return getJavBusLookupTitle(element);
      }
    };
  }

  function createJavDbScanner() {
    return {
      collectCandidates(root, pushCandidate) {
        const javdbRoots = collectJavDbRoots(root);
        javdbRoots.forEach((element) => {
          pushCandidate(element, 'javdb-candidate');
        });

        // 同一影片的重叠候选（如 h2.title strong 与 h2.title）只保留最具体的一个：
        // 若候选本身就是另一个候选的徽章落点（插入目标），跳过它避免重复插入徽章
        const candidateElements = [];
        settings.selectors.javdb.candidates.forEach((selector) => {
          collectMatchingElements(root, selector, (element) => {
            candidateElements.push(element);
          });
        });

        const usedInsertTargets = new Set();
        candidateElements.forEach((element) => {
          if (!element || isInternalElement(element)) {
            return;
          }
          if (usedInsertTargets.has(element)) {
            return;
          }
          const insertTarget = getInsertTarget(element);
          if (insertTarget) {
            usedInsertTargets.add(insertTarget);
          }
          pushCandidate(element, 'javdb-candidate');
        });
      },
      inferElementType() {
        return 'javdb-candidate';
      },
      getLookupTitle(element) {
        return getJavDbLookupTitle(element);
      }
    };
  }

  function createSehuatangScanner() {
    return {
      collectCandidates(root, pushCandidate) {
        const titleLinkSelectors = Array.from(new Set([
          settings.selectors.sehuatang.titleLinks,
          'a.xst',
          'li.pbw h3 a[href*="viewthread"]'
        ].filter(Boolean)));

        titleLinkSelectors.forEach((selector) => {
          collectMatchingElements(root, selector, (element) => {
            pushCandidate(element, 'sehuatang-title-link');
          });
        });

        if (root === document) {
          pushCandidate(
            document.querySelector(settings.selectors.sehuatang.threadSubject),
            'sehuatang-thread-subject'
          );
        } else {
          collectMatchingElements(root, settings.selectors.sehuatang.threadSubject, (element) => {
            pushCandidate(element, 'sehuatang-thread-subject');
          });
        }

        // 帖子正文：色花堂详情页的番号经常写在正文里（如「【ALDN-043】」），
        // 标题没有番号时也要能显示徽章。
        collectMatchingElements(root, 'td.t_f, div.t_f', (element) => {
          if (extractCode(element.textContent || '')) {
            pushCandidate(element, 'sehuatang-post');
          }
        });
      },
      inferElementType(element) {
        return getSehuatangElementType(element, settings.selectors.sehuatang.threadSubject);
      },
      getLookupTitle(element) {
        return getSehuatangLookupTitle(element);
      }
    };
  }

  function buildSiteScanners() {
    return {
      javbus: createJavBusScanner(),
      javdb: createJavDbScanner(),
      sehuatang: createSehuatangScanner()
    };
  }

  function collectJavDbRoots(root = document) {
    const roots = [];
    const seen = new Set();

    settings.selectors.javdb.preferredCandidates.forEach((selector) => {
      collectMatchingElements(root, selector, (element) => {
        if (shouldKeepJavDbRootElement(element)) {
          addJavDbRootIfEligible({
            element,
            seen,
            roots,
            isInternal: isInternalElement(element)
          });
        }
      });
    });

    return roots;
  }
  function shouldKeepJavDbRootCandidate({ textContent = '', clipboardText = '' } = {}) {
    return Boolean(extractCode(clipboardText || textContent));
  }
  function shouldKeepJavDbRootElement(element) {
    const { textContent, clipboardText } = getCandidateTextSources(element);
    return shouldKeepJavDbRootCandidate({ textContent, clipboardText });
  }
  function shouldPushJavDbRoot({ element, seen, isInternal = false } = {}) {
    return Boolean(element && !seen?.has(element) && !isInternal);
  }
  function addJavDbRootIfEligible({ element, seen, roots, isInternal = false } = {}) {
    if (!shouldPushJavDbRoot({ element, seen, isInternal })) {
      return false;
    }

    seen.add(element);
    roots.push(element);
    return true;
  }
  function isJavBusPage() {
    return ['javbus.com', 'www.javbus.com'].includes(window.location.hostname);
  }
  function isJavDbPage() {
    return ['javdb.com', 'www.javdb.com'].includes(window.location.hostname);
  }
  function isSehuatangPage() {
    return window.location.hostname === 'www.sehuatang.net';
  }

// ===================================================================
// [SECTION: Detection] — DOM 扫描、番号提取、MutationObserver
// ===================================================================


  const cards = '.movie-box, .movie-list .item, .movie-list .box, .movie-list .movie-item, li.pbw, tbody[id^="normalthread_"], tr[id^="normalthread_"]';
  const bindings = new Map();
  let observer;
  const dirtyRoots = new Set();
  function resetPageDetectionState() {
    revision++;
    closeDeleteConfirmPopover();
    details.clear();
    visibility?.disconnect();
    closeHover();
    window.clearTimeout(filterTimer);
    filterTimer = null;
    dirtyRoots.clear();
    window.clearTimeout(scanTimer);
    lookupCache.clear();
    for (const badge of bindings.keys()) badge.remove();
    bindings.clear();
    restoreHiddenCards();
  }
  function startDetection() {
    observer = new MutationObserver(records => {
      if (!window.document?.body) return;
      for (const record of records) {
        const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        if (!target || isInternalElement(target)) continue;
        const nodes = [...record.addedNodes, ...record.removedNodes];
        if (nodes.length && nodes.every(n => badgeActions.has(n) || isInternalElement(n))) continue;
        if (target === document.body && nodes.length) {
          for (const node of record.addedNodes) if (node.nodeType === 1) dirtyRoots.add(node);
        } else dirtyRoots.add(target.closest(cards + ', td.t_f, div.t_f, h2.title, .video-title, .panel-block') || target);
      }
      if (!dirtyRoots.size && ![...bindings.keys()].some(b => !b.isConnected)) return;
      window.clearTimeout(scanTimer);
      scanTimer = window.setTimeout(() => {
        const roots = [...dirtyRoots].filter(root => root.isConnected);
        dirtyRoots.clear();
        for (const [badge, action] of bindings) {
          if (!badge.isConnected || !action.anchor.isConnected || roots.some(root => root.contains(action.anchor))) {
            badge.remove();
            visibility?.unobserve(badge);
            if (hovering === action) closeHover();
            bindings.delete(badge);
          }
        }
        for (const root of roots) if (!roots.some(other => other !== root && other.contains(root))) scanCurrentPage(root, false);
        updateFilters();
        updateStatusPanel();
        void refresh();
      }, 180);
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true,
      attributes: true, attributeFilter: ['data-clipboard-text', 'data-av'] });
    void refresh();
    scanCurrentPage();
  }
  function reliable() {
    return hasUsableEmbyIndex() && !embyCache.lastRefreshFailedAt && !embyCache.refreshInProgress && !isCacheExpired();
  }
  function lookup(title) {
    if (!hasValidEmbyConfig()) return { error: '请先配置 Emby' };
    if (!hasUsableEmbyIndex()) return { pending: embyCache.refreshInProgress, error: embyCache.lastRefreshError || '请刷新索引' };
    const key = normalizeLookupKey(title);
    if (!lookupCache.has(key)) {
      if (lookupCache.size >= 800) lookupCache.delete(lookupCache.keys().next().value);
      lookupCache.set(key, embyCache.itemCount === 0 ? { exists: false } : checkMovieExists(embyCache, title, { allowStale: true }));
    }
    const result = lookupCache.get(key);
    if (!result.exists && !reliable()) return { pending: embyCache.refreshInProgress, error: '旧索引未命中，请刷新' };
    return result;
  }
  function scanCurrentPage(root = document, updateUi = true) {
    isProcessing = true;
    try {
      for (const { element, type } of collectCandidates(root)) {
        const title = getLookupTitle(element, type);
        if (title && extractCode(title)) renderBadge(element, title, false);
      }
      if (root !== document && root.closest('script,style,textarea,select,option,noscript')) return;
      for (const { anchor, code } of collectGenericCodeOccurrences(root)) renderBadge(anchor, code.full, true);
    } finally {
      isProcessing = false;
      if (updateUi) {
        updateFilters();
        updateStatusPanel();
      }
    }
  }
  function renderBadge(anchor, title, generic) {
    const query = normalizeLookupKey(title);
    const result = lookup(title);
    const strong = result.code === query && !!result.versions;
    let model;
    if (result.exists) {
      model = buildExistsBadgeModel(result.item, result.matchType);
      if (!strong) model.text = '疑似入库';
      if (result.versions?.length > 1) model.text += ' ×' + result.versions.length;
      if (!reliable()) model.text += ' · 旧';
    } else if (result.pending) model = buildPendingBadgeModel();
    else if (result.error) model = buildFailedBadgeModel(result.error);
    else model = buildMissingBadgeModel(query);
    const badge = createBadge(model);
    if (generic) {
      badge.title = query + '\n' + badge.title;
      if (extractAllCodes(anchor.textContent).length > 1) badge.querySelector('.ec-label').textContent = query + ' · ' + model.text;
    }
    badge.dataset.code = query;
    const action = { anchor, badge, query, generic, strong, result, revision,
      source: getCurrentEmbySourceKey(), serverId: embyCache.serverId, kind: model.variant };
    if (strong) action.pageText = pageDescription(anchor);
    badgeActions.set(badge, action);
    if (result.exists) {
      const versions = document.createElement('button');
      versions.className = 'ec-versions';
      versions.type = 'button';
      versions.textContent = '版本';
      versions.title = '查看 LTX 标记、画质、字幕与版本管理';
      versions.prepend(icon('layers'));
      badge.appendChild(versions);
      if (strong) {
        const remove = el('button', 'ec-delete', '删除');
        remove.type = 'button';
        remove.prepend(icon('trash'));
        remove.disabled = !reliable();
        remove.title = remove.disabled ? '请先刷新索引' : '核对并删除 ' + query;
        action.removeButton = remove;
        badge.append(remove);
      }
    }
    if (generic) {
      badge.dataset.ecGeneric = 'true';
      badge.dataset.ecGenericCode = query;
      anchor.appendChild(badge);
    } else insertBadge(anchor, badge);
    if (badge.isConnected) {
      bindings.set(badge, action);
      if (strong && reliable()) {
        badge.removeAttribute('title');
        if (visibility) visibility.observe(badge);
        else if (badge.getClientRects().length) loadSummary(action);
      }
    }
  }
  function restoreHiddenCards() {
    for (const node of hiddenCards) node.classList.remove('ec-filtered');
    hiddenCards.clear();
  }
  function pageDescription(anchor) {
    const area = anchor.closest(cards + ', .video-meta-panel, .photo-info, .video-title, h2.title, h3') || anchor;
    const words = [];
    const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement.closest('.ec-badge,script,style')) words.push(node.nodeValue);
    }
    return words.join(' ');
  }
  function changeView(next) {
    Object.assign(view, normalizeView(next));
    try { GM_setValue(viewKey, view); } catch { showToast('筛选设置未能保存', 'warn'); }
    syncControls();
    for (const action of bindings.values()) if (action.media) paintSummary(action);
    updateFilters();
    applyPanelMode();
  }
  function syncControls() {
    toolsUI.sync();
    const active = view.mode !== 'all' || needsMedia(view);
    filterButton.replaceChildren(icon(active ? 'eye' : 'hide'), active ? '显示全部' : '隐藏已入库');
    filterButton.setAttribute('aria-pressed',String(active));
  }
  function paintSummary(action) {
    const line = mediaLine(action.media, view.fields);
    action.badge.querySelector('.ec-summary')?.remove();
    if (line.childElementCount) action.badge.append(line);
  }
  function loadSummary(action, priority = false) {
    if (!action.strong || !current(action) || !reliable()) return;
    if (action.loading && !(priority && action.media?.incomplete)) return action.loading;
    visibility?.unobserve(action.badge);
    action.loading = Promise.allSettled(action.result.versions.map(item => details.get(item.id, priority))).then(results => {
      if (!current(action) || !reliable()) return;
      const items = results.map(r => r.value).filter(Boolean);
      action.media = summarize(items,action.pageText,items.length !== results.length);
      paintSummary(action);
      if (needsMedia(view) && !filterTimer) filterTimer = window.setTimeout(() => {
        filterTimer = null;
        updateFilters();
      },40);
    });
    return action.loading;
  }
  function updateFilters() {
    if (!toolsUI) return;
    const ready = reliable();
    const groups = new Map();
    let pending = 0, failed = 0;
    for (const [badge, action] of bindings) {
      if (!badge.isConnected) continue;
      const card = action.anchor.closest(cards);
      if (!card) continue;
      if (ready && action.strong && needsMedia(view)) {
        if (!action.media) { pending++; loadSummary(action); }
        else if (action.media.incomplete) failed++;
      }
      groups.set(card, !ready || groups.get(card) || matchesView(action,view));
    }
    for (const node of hiddenCards) if (groups.get(node) !== false) {
      node.classList.remove('ec-filtered');
      hiddenCards.delete(node);
    }
    for (const [node, visible] of groups) if (!visible && !hiddenCards.has(node)) {
      node.classList.add('ec-filtered');
      hiddenCards.add(node);
    }
    toolsUI.note.textContent = !ready ? '索引就绪后自动应用' : !groups.size ? '仅筛选列表卡片' :
      ['显示 ' + (groups.size-hiddenCards.size) + ' / ' + groups.size + ' 张卡片',
        pending && '读取中 ' + pending, failed && '详情不全保留 ' + failed].filter(Boolean).join(' · ');
  }
  function openDuplicates() {
    if (!reliable()) return showToast('请先刷新索引。','warn');
    const box = openBox('重复影片管理');
    const groups = duplicateGroups(embyCache.codeIndex);
    const active = () => box === deleteConfirmElement && reliable();
    duplicateCenter({ box, groups, active, load: id => details.get(id), button:createStatusActionButton,
      show: group => {
        if (!active()) return;
        showVersions({ library:true, strong:true, revision, serverId:embyCache.serverId, source:getCurrentEmbySourceKey(),
          query:group.code, result:{ versions:group.versions, item:group.versions[0] } });
      }
    });
  }
  let hoverTimer, hoverCard, hovering;
  function closeHover() {
    window.clearTimeout(hoverTimer);
    hoverCard?.remove();
    hovering = hoverCard = null;
  }
  function placeHover(action) {
    const rect = action.badge.getBoundingClientRect();
    const top = rect.bottom + 6;
    const { offsetWidth:w, offsetHeight:h } = hoverCard;
    hoverCard.style.left = clamp(rect.left,8,window.innerWidth-w-8) + 'px';
    hoverCard.style.top = clamp(top+h < window.innerHeight ? top : rect.top-h-6,8,window.innerHeight-h-8) + 'px';
  }
  async function previewHover(action) {
    if (deleteConfirmElement || !current(action) || !reliable()) return;
    hovering = action;
    const pop = el('div','ec-hover');
    hoverCard = pop;
    pop.setAttribute('role','region');
    pop.setAttribute('aria-label',action.query + ' 媒体详情');
    const title = el('strong','',action.query);
    const body = el('div','ec-muted','正在读取媒体信息…');
    pop.append(title, body);
    pop.onmouseenter = () => window.clearTimeout(hoverTimer);
    pop.onmouseleave = deferClose;
    pop.onfocusin = () => window.clearTimeout(hoverTimer);
    pop.onfocusout = deferClose;
    privateRoot.append(pop);
    placeHover(action);
    await loadSummary(action,true);
    if (hoverCard !== pop) return;
    if (!current(action) || !action.media) return closeHover();
    body.replaceChildren();
    for (const source of action.media.sources.slice(0,3)) body.append(el('p','',source.info));
    if (action.media.date) body.append(el('p','','入库时间 ' + action.media.date));
    if (action.media.incomplete) body.append(el('p','','部分详情不可用'));
    if (action.media.sources.length > 3) body.append(el('p','','共 ' + action.media.sources.length + ' 个媒体源'));
    const hint = qualityHint(action.pageText,action.media.incomplete ? [] : action.media.sources);
    if (hint) body.append(el('div','ec-hint',hint));
    const controls = el('div','ec-dialog-actions');
    controls.append(createStatusActionButton('打开 Emby', () => {
      if (current(action)) window.open(getEmbyDirectLink(action.result.item.id),'_blank','noopener');
    },'','open'), createStatusActionButton('版本详情',()=>showVersions(action),'','layers'),
      createStatusActionButton('删除',()=>requestRemoval(action),'danger-soft','trash'));
    pop.append(controls);
    placeHover(action);
  }
  function deferClose() {
    window.clearTimeout(hoverTimer);
    hoverTimer = window.setTimeout(closeHover,180);
  }
  function installHover() {
    function enter(event) {
      if (event.pointerType === 'touch') return;
      const action = badgeActions.get(event.target.closest?.('.ec-badge'));
      if (!action?.strong) return;
      window.clearTimeout(hoverTimer);
      if (hovering === action) return;
      closeHover();
      hoverTimer = window.setTimeout(()=>void previewHover(action),320);
    }
    function leave(event) {
      const badge = event.target.closest?.('.ec-badge');
      if (badge && !badge.contains(event.relatedTarget)) deferClose();
    }
    for (const type of ['pointerover','focusin']) document.addEventListener(type,enter,true);
    for (const type of ['pointerout','focusout']) document.addEventListener(type,leave,true);
    document.addEventListener('keydown',event=>{ if (event.key === 'Escape') closeHover(); });
    window.addEventListener('scroll',closeHover,{ passive:true });
    window.addEventListener('resize',closeHover);
  }
  function requestRemoval(action) {
    if (!reliable()) return showToast('请刷新索引后再删除。', 'warn');
    if (action.result.versions.length > 1) return showVersions(action,true);
    return confirmRemoval(action,action.result.item);
  }
  async function copyMissing() {
    if (!reliable()) return showToast('请先完成索引刷新。', 'warn');
    const codes = new Set();
    for (const badge of document.querySelectorAll('.ec-badge')) {
      const action = bindings.get(badge);
      if (action?.kind === 'missing' && current(action) && extractCode(action.query)) codes.add(action.query);
    }
    if (!codes.size) return showToast('本页没有未入库番号。');
    const ok = await copyToClipboard([...codes].join('\n'));
    showToast(ok ? '已复制 ' + codes.size + ' 个未入库番号。' : '复制失败', ok ? 'success' : 'error');
  }
  function findGenericCodeAnchor(textNode, code) {
    let anchor = textNode?.parentElement;
    if (!anchor || anchor === document.body || anchor === document.documentElement) {
      return null;
    }

    // 番号被拆成「【ALDN-043」+「】」两个节点时，上浮一层拿到完整番号
    const nextText = (textNode.nextSibling?.nodeValue || '').trim();
    if (/^[】\]）)]/.test(nextText) && anchor.parentElement && anchor.parentElement !== document.body) {
      if (normalizeText(anchor.parentElement.textContent || '').includes(code.full)) {
        anchor = anchor.parentElement;
      }
    }

    return anchor;
  }
  function canUseGenericCodeAnchor(anchor, code) {
    if (!anchor || isInternalElement(anchor)) return false;
    const scope = anchor.closest(cards + ', td.t_f, div.t_f, h2.title, li.pbw, h3, th.common, td.common, .photo-info, .video-title') || anchor;
    if (anchor.nextElementSibling?.dataset.code === code.full && badgeActions.has(anchor.nextElementSibling)) return false;
    return ![...scope.querySelectorAll('.ec-badge')].some(b => badgeActions.get(b)?.query === code.full);
  }
  function collectGenericCodeOccurrences(root = document) {
    const occurrences = [];
    const seen = new Map();
    const body = root === document ? document.body : root;
    if (!body) {
      return occurrences;
    }

    const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.matches('script, style, noscript, textarea, select, option') || isInternalElement(node)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_SKIP;
        }

        const parent = node.parentElement;
        if (!parent || !node.nodeValue || !node.nodeValue.trim()) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    while (walker.nextNode()) {
      const node = walker.currentNode;

      extractAllCodes(node.nodeValue).forEach((code) => {
        const anchor = findGenericCodeAnchor(node, code);
        if (!canUseGenericCodeAnchor(anchor, code)) {
          return;
        }
        if (!seen.has(anchor)) {
          seen.set(anchor, new Set());
        }
        if (seen.get(anchor).has(code.full)) {
          return;
        }
        seen.get(anchor).add(code.full);
        occurrences.push({ anchor, code });
      });
    }

    return occurrences;
  }
  function collectCandidates(root = document) {
    const candidates = [];
    const seen = new Set();
    const activeScanner = getActiveSiteScanner();

    function pushCandidate(element, type) {
      if (!element || seen.has(element) || isInternalElement(element)) {
        return;
      }
      seen.add(element);
      candidates.push({ element, type });
    }

    if (activeScanner) {
      activeScanner.collectCandidates(root, pushCandidate);
    }

    return candidates;
  }
  function collectMatchingElements(root, selector, callback) {
    if (!root || !selector) {
      return;
    }

    if (root.nodeType === Node.ELEMENT_NODE && root.matches(selector)) {
      callback(root);
    }

    if (typeof root.querySelectorAll === 'function') {
      root.querySelectorAll(selector).forEach(callback);
    }
  }
  function isInternalElement(element, elementNodeType = Node.ELEMENT_NODE) {
    if (!element || element.nodeType !== elementNodeType) {
      return false;
    }

    return Boolean(element.closest(INTERNAL_ELEMENT_SELECTOR));
  }
  function getLookupTitle(element, type) {
    const activeScanner = getActiveSiteScanner();
    if (!activeScanner) {
      return null;
    }

    return activeScanner.getLookupTitle(element, type);
  }
  function getCandidateTextSources(element) {
    return {
      textContent: element?.textContent ? element.textContent.trim() : '',
      clipboardText: element?.getAttribute ? element.getAttribute('data-clipboard-text') : ''
    };
  }
  function getDefaultLookupText(element) {
    const { textContent, clipboardText } = getCandidateTextSources(element);
    if (clipboardText && extractCode(clipboardText)) {
      return clipboardText.trim();
    }

    return textContent;
  }
  function getJavBusElementType(element) {
    if (element?.tagName && element.tagName.toLowerCase() === 'date') {
      return 'javbus-date';
    }
    if (element?.matches && element.matches('savdiv.sav-id, .sav-id')) {
      return 'javbus-av-id';
    }
    return 'javbus-xpath';
  }
  function getJavBusLookupTitle(element) {
    if (!element) {
      return null;
    }

    // 新版 JavBus：sav-id 元素的 data-av 属性或文本即番号
    if (element.matches && element.matches('savdiv.sav-id, .sav-id')) {
      const avValue = element.getAttribute('data-av');
      if (avValue && avValue.trim()) {
        return avValue.trim();
      }
      const text = element.textContent ? element.textContent.trim() : '';
      return text || null;
    }

    const text = getDefaultLookupText(element) || '';
    // date 元素显示发布日期（如 2024-01-05），不是影片标题，跳过避免误报未入库
    if (/^\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?$/.test(text)) {
      return null;
    }
    return text || null;
  }
  function getJavDbLookupText(element) {
    const { textContent, clipboardText } = getCandidateTextSources(element);
    if (clipboardText && extractCode(clipboardText)) {
      return clipboardText.trim();
    }

    const panelCodeValue = getJavDbPanelCodeValue(
      element?.closest ? element.closest('.panel-block, .first-block') : null
    );
    if (panelCodeValue) {
      return panelCodeValue;
    }

    return textContent;
  }
  function getJavDbPanelCodeValue(panelBlock) {
    if (!panelBlock?.querySelector) {
      return '';
    }

    const label = panelBlock.querySelector('strong, .label');
    const value = panelBlock.querySelector('.value');
    const labelText = label?.textContent ? label.textContent.trim().toLowerCase() : '';
    if (value && /(id|番号识别码|code|uid)/i.test(labelText)) {
      return value.textContent.trim();
    }

    return '';
  }
  function getJavDbLookupTitle(element) {
    const rawText = getJavDbLookupText(element);
    if (!rawText) {
      return null;
    }

    const code = extractCode(rawText);
    return code ? code.full : rawText;
  }
  function getSehuatangElementType(element, threadSubjectSelector) {
    if (element?.matches && element.matches(threadSubjectSelector)) {
      return 'sehuatang-thread-subject';
    }
    return 'sehuatang-title-link';
  }
  function getSehuatangLookupTitle(element) {
    const rawText = element?.matches && element.matches('td.t_f, div.t_f')
      ? (element.textContent || '').trim()
      : getDefaultLookupText(element);
    if (!rawText) {
      return null;
    }

    // 列表页/搜索页标题的番号不一定在开头（如「[无码高清] CAWD-931 …」），
    // 先做任意位置提取，再回退到首部番号规则。
    const code = extractCode(rawText);
    return code ? code.full : extractLeadingCode(rawText);
  }
  function findSehuatangPostCodeAnchor(postBody) {
    const code = extractCode(postBody.textContent || '');
    if (!code) {
      return null;
    }

    const aliases = new Set([
      code.full,
      `${code.prefix}-${code.canonicalNumber}`,
      `${code.prefix}${code.canonicalNumber}`,
      `${code.prefix}-${code.number}`,
      `${code.prefix}${code.number}`
    ]);
    const aliasTexts = Array.from(aliases, (alias) => alias.replace(/\s+/g, ''));
    let best = null;

    postBody.querySelectorAll('strong, b, font, span, p, div').forEach((node) => {
      if (node.closest('.ec-badge')) {
        return;
      }
      const text = normalizeText(node.textContent || '').replace(/\s+/g, '');
      if (!text) {
        return;
      }
      const hit = aliasTexts.some((alias) => text.includes(alias));
      if (!hit) {
        return;
      }
      if (!best || text.length < best.textLength) {
        best = { node, textLength: text.length };
      }
    });

    if (!best) {
      return null;
    }

    // 直接挂在代码元素内部末尾，保证徽章贴着番号同一行显示。
    return best.node;
  }
  function getInsertTarget(element) {
    // 色花堂详情页正文：徽章贴到正文里番号所在的位置
    if (isSehuatangPage() && element?.matches && element.matches('td.t_f, div.t_f')) {
      return findSehuatangPostCodeAnchor(element) || element;
    }

    if (element?.tagName?.toLowerCase() === 'date') {
      const photoInfo = element.closest ? element.closest('.photo-info') : null;
      if (photoInfo) {
        return photoInfo.querySelector('.item-tag');
      }
    }

    if (element?.parentElement && element.parentElement.matches('h2.title')) {
      return element.parentElement;
    }

    // 色花堂 Discuz 列表/搜索页：徽章放到标题附近，避免跟着整段帖子正文沉到底部
    if (isSehuatangPage() && element?.matches && element.matches('a[href*="viewthread"]')) {
      // 搜索页：标题在 h3.xs3 内，徽章挂在标题容器末尾
      const titleHeading = element.closest ? element.closest('h3') : null;
      if (titleHeading) {
        return titleHeading;
      }
      // 版块列表（forumdisplay）是表格布局，标题在 th.common 内
      const titleCell = element.closest ? element.closest('th.common, td.common') : null;
      if (titleCell) {
        return titleCell;
      }
      // 其他 Discuz 列表布局：退回整个帖子条目
      const listItem = element.closest ? element.closest('li.pbw') : null;
      if (listItem) {
        return listItem;
      }
    }

    return null;
  }
  // 与 insertBadge 共用同一"徽章落点"定位，保证移除路径与插入路径对称

  function findExistingBadge(element, insertTarget) {
    if (!element) {
      return null;
    }

    const target = insertTarget === undefined ? getInsertTarget(element) : insertTarget;
    if (target) {
      return target.querySelector('.ec-badge');
    }

    if (element.nextElementSibling && element.nextElementSibling.classList.contains('ec-badge')) {
      return element.nextElementSibling;
    }

    return null;
  }
  // Cross-tab messages are hints only. Verify against Emby before changing local data.
  function initTabSyncChannel() {
    if (typeof BroadcastChannel !== 'function') return;
    try {
      tabSyncChannel = new BroadcastChannel('emby-checker-refresh');
      tabSyncChannel.onmessage = event => {
        if (event.data === 'refresh' && !deletingItemIds.size) {
          closeDeleteConfirmPopover();
          void refresh(true);
        }
      };
    } catch { /* restricted browser context */ }
  }
  function closeDeleteConfirmPopover() {
    if (deleteConfirmCleanup) {
      deleteConfirmCleanup();
      deleteConfirmCleanup = null;
    }
    if (deleteConfirmElement) {
      deleteConfirmElement.remove();
      deleteConfirmElement = null;
    }
  }
  function current(action) {
    if (!action || action.revision !== revision || action.source !== getCurrentEmbySourceKey() ||
        action.serverId !== embyCache.serverId) return false;
    if (action.library) return embyCache.codeIndex.get(action.query) === action.result.versions;
    return action.badge.isConnected && action.anchor.isConnected && bindings.get(action.badge) === action;
  }
  function openBox(title) {
    closeHover();
    closeDeleteConfirmPopover();
    const box = el('dialog', 'ec-confirm');
    box.setAttribute('aria-label', title);
    const header = el('div', 'ec-dialog-head');
    const close = createPanelIconButton('关闭', 'close', closeDeleteConfirmPopover);
    header.append(el('strong', '', title), close);
    box.append(header);
    privateRoot.appendChild(box);
    deleteConfirmElement = box;
    const escape = event => {
      if (event.key !== 'Escape' && event.type !== 'cancel') return;
      event.preventDefault();
      if (!submitting) closeDeleteConfirmPopover();
    };
    box.addEventListener('cancel', escape);
    document.addEventListener('keydown', escape);
    deleteConfirmCleanup = () => {
      document.removeEventListener('keydown', escape);
      const field = box.querySelector('input');
      if (field) field.value = '';
      box.close?.();
    };
    if (box.showModal) box.showModal();
    else box.setAttribute('open', '');
    return box;
  }
  function itemUrl(config, id) {
    return validBase(config.serverUrl) + '/Users/' + encodeURIComponent(config.userId) + '/Items/' + encodeURIComponent(id) + '?Fields=MediaSources,MediaStreams,Path,OriginalTitle,DateCreated,Tags';
  }
  function canRemove(action, item) {
    return current(action) && action.strong && reliable() && !!item.id &&
      embyCache.entries.has(item.id) && action.result.versions.some(v => v.id === item.id);
  }
  function itemLabel(item) {
    const type = item.type === 'Series' ? '剧集' : item.type === 'Movie' ? '电影' : '条目';
    return type + ' · ID ' + item.id;
  }
  function renderMedia(parent, preview, action) {
    const sources = describeSources(preview);
    if (sources.length > 1 && sources.some(source => source.itemLtx)) {
      parent.append(el('div', 'ec-note', '条目标签含 LTX破解，合并媒体源请以各文件名标记为准。'));
    }
    for (const source of sources) {
      const tags = el('div', 'ec-tags');
      for (const text of source.tags) {
        const tag = el('span', text === 'LTX破解' ? 'ec-tag-ltx' : '', text);
        if (text === 'LTX破解') tag.title = '识别依据：' + source.ltxFrom.join('、');
        if (text === '未识别 LTX') tag.title = '未识别到此媒体源的 LTX破解 标记，不代表确定非 LTX';
        if (source.chinese && (text.startsWith('字幕 ') || text.startsWith('中字'))) tag.title = '中字识别依据：' + source.chineseFrom.join('、');
        tags.append(tag);
      }
      parent.append(tags);
    }
    if (sources.length > 1) parent.append(el('div','ec-note','合并条目 · ' + sources.length + ' 个媒体源'));
    if (action.library || action.result.versions?.length > 1) return;
    const hint = qualityHint(action.pageText || '',sources);
    if (hint) parent.append(el('div', 'ec-hint', hint));
  }
  function showVersions(action, choosing = false) {
    if (!current(action) || deletingItemIds.size) return;
    const box = openBox(action.query + (choosing ? ' · 选择要删除的版本' : ' · 版本与画质'));
    if (action.library) box.append(createStatusActionButton('返回重复管理',openDuplicates,'','layers'));
    else if (action.strong && action.result.versions.length > 1) {
      const hints = el('div');
      box.append(hints);
      Promise.resolve(loadSummary(action,true)).then(() => {
        if (deleteConfirmElement !== box || !action.media || action.media.incomplete) return;
        const message = qualityHint(action.pageText,action.media.sources);
        if (message) hints.append(el('div','ec-hint',message));
      });
    }
    for (const item of action.result.versions || [action.result.item]) {
      if (deleteConfirmElement !== box || !current(action)) return;
      const row = el('div', 'ec-version');
      const description = el('div', 'ec-muted', '读取媒体信息…');
      const actions = el('div', 'ec-dialog-actions');
      actions.append(createStatusActionButton('打开 Emby', () => {
        if (current(action)) window.open(getEmbyDirectLink(item.id), '_blank', 'noopener');
      }, '', 'open'));
      if (canRemove(action, item)) {
        actions.append(createStatusActionButton('删除', () => {
          if (deleteConfirmElement === box) return confirmRemoval(action, item);
        }, 'danger-soft', 'trash'));
      }
      row.append(el('strong', '', item.name), el('div', 'ec-muted', itemLabel(item)), description, actions);
      box.append(row);
      void loadVersionDetails(box, action, item, description);
    }
  }
  async function loadVersionDetails(box, action, item, description) {
    try {
      const preview = await details.get(item.id,true);
      if (deleteConfirmElement !== box || !current(action)) return;
      if (preview?.Id !== item.id) throw new Error('未获取到此条目的媒体信息');
      description.replaceChildren();
      renderMedia(description, preview, action);
    } catch (err) {
      description.textContent = '读取失败，' + err.message;
    }
  }
  async function displayItemDetails(box, target, action, item, config) {
    try {
      const preview = await http.requestJsonOnce(itemUrl(config, item.id), 8000, config.apiKey);
      if (box !== deleteConfirmElement || !current(action) || deletingItemIds.size) return;
      if (preview?.Id !== item.id) throw new Error('未获取到此条目的媒体信息');
      target.replaceChildren();
      const sources = Array.isArray(preview.MediaSources) ? preview.MediaSources : [];
      const paths = [...new Set([preview.Path, ...sources.map(source => source?.Path)].filter(Boolean))];
      if (sources.length > 1 || preview.IsMultiPart || preview.PartCount > 1) {
        target.append(el('div', 'ec-note', '此条目包含多个媒体源或分段，删除将影响整个条目。'));
      }
      renderMedia(target, preview, action);
      if (paths.length) {
        const files = el('dl', 'ec-file');
        files.append(el('dt', '', '文件路径'), el('dd', '', paths.join('\n')));
        target.append(files);
      }
    } catch {
      target.textContent = '媒体详情不可用，将按上方条目 ID 删除。';
    }
  }
  function confirmRemoval(action, item) {
    if (deletingItemIds.size || !canRemove(action, item)) return showToast('请刷新索引后重试。', 'warn');
    const series = item.type === 'Series';
    const box = openBox(series ? '确认删除整部剧集' : '确认删除条目');
    const config = { ...settings.emby };
    const base = validBase(config.serverUrl);
    const meta = el('dl', 'ec-file');
    meta.append(el('dt', '', '服务器'), el('dd', '', base), el('dt', '', '删除对象'), el('dd', '', itemLabel(item)));
    const media = el('div', 'ec-muted', '读取媒体详情…');
    box.append(el('strong', 'ec-code', action.query), el('div', '', item.name), meta, media);
    const extra = el('details', 'ec-temp');
    const input = el('input', 'ec-settings-input');
    input.type = 'password';
    input.autocomplete = 'new-password';
    input.placeholder = '留空使用当前密钥，仅本次有效';
    input.setAttribute('aria-label', '临时删除密钥');
    extra.append(el('summary', '', '临时删除密钥（可选）'), input);
    const warning = el('div', 'ec-warning', series
      ? '将永久删除整部剧集，可能同时移除所有季、集及关联文件，无法撤销。'
      : '将永久删除该 Emby 条目，可能同时移除其全部媒体源和关联文件，无法撤销。');
    warning.prepend(icon('warn'));
    const buttons = el('div', 'ec-dialog-actions');
    const cancel = createStatusActionButton('取消', closeDeleteConfirmPopover);
    const submit = createStatusActionButton('永久删除', async () => {
      const check = () => {
        const saved = GM_getValue(STORAGE_KEYS.settings, null)?.emby;
        return box === deleteConfirmElement && box.isConnected &&
          saved && validBase(saved.serverUrl) === base && saved.userId === config.userId &&
          saved.apiKey === config.apiKey &&
          normalizeLibraryIds(saved.libraryIds).sort().join(',') === normalizeLibraryIds(config.libraryIds).sort().join(',') &&
          canRemove(action, item);
      };
      if (deletingItemIds.size || box !== deleteConfirmElement) return;
      deletingItemIds.add(item.id);
      submit.disabled = true;
      submit.textContent = '核对中…';
      const key = input.value.trim() || config.apiKey;
      input.value = '';
      input.disabled = true;
      try {
        const stillCurrent = await deleteLibraryItem({ itemId: item.id, serverId: action.serverId, check,
          getServer: () => http.requestJsonOnce(base + '/System/Info', 15000, key),
          remove: id => new Promise((resolve, reject) => {
            submitting = true;
            cancel.disabled = true;
            box.querySelector('.ec-icon-btn').disabled = true;
            submit.textContent = '正在删除…';
            GM_xmlhttpRequest({
              method: 'DELETE', url: base + '/Items/' + encodeURIComponent(id), timeout: 45000,
              anonymous: true, redirect: 'error', headers: { 'X-Emby-Token': key },
              onload: r => resolve(r.status), onerror: () => reject(new Error('删除结果未知，请在 Emby 核对。')),
              onabort: () => reject(new Error('删除请求中断，请在 Emby 核对。')),
              ontimeout: () => reject(new Error('删除超时，请在 Emby 核对。'))
            });
          })
        });
        if (stillCurrent && action.source === getCurrentEmbySourceKey() && action.serverId === embyCache.serverId) {
          applyDeletedItem(item.id);
          showToast('已删除选定版本。', 'success');
        } else {
          showToast('删除请求已完成，页面已变化，正在核对索引。', 'warn');
          window.setTimeout(() => void refresh(true), 0);
        }
        tabSyncChannel?.postMessage('refresh');
      } catch (error) {
        if (box === deleteConfirmElement || submitting) showToast(error.message, 'error');
      } finally {
        deletingItemIds.delete(item.id);
        submitting = false;
        if (box === deleteConfirmElement) closeDeleteConfirmPopover();
      }
    }, 'danger', 'trash');
    buttons.append(cancel, submit);
    box.append(extra, warning, buttons);
    void displayItemDetails(box, media, action, item, config);
    cancel.focus();
  }
  function applyDeletedItem(id) {
    invalidateRefreshContext();
    if (!embyCache.entries.delete(id)) return;
    // Only reindex titles and aliases which referenced the removed item.
    for (const index of [embyCache.exactIndex, embyCache.cleanIndex]) {
      for (const [key, value] of index) if (value.id === id) index.delete(key);
    }
    const siblings = new Set();
    for (const [code, versions] of embyCache.codeIndex) {
      if (!versions.some(v => v.id === id)) continue;
      const remaining = versions.filter(v => v.id !== id);
      remaining.forEach(v => siblings.add(embyCache.entries.get(v.id)));
      if (remaining.length) embyCache.codeIndex.set(code, remaining);
      else embyCache.codeIndex.delete(code);
    }
    indexEmbyItems([...siblings], embyCache.exactIndex, embyCache.cleanIndex, embyCache.codeIndex);
    embyCache.itemCount = embyCache.entries.size;
    persistIndexCache();
    resetPageDetectionState();
    scanCurrentPage();
  }
  function installBadgeDelegation() {
    document.addEventListener('click', event => {
      const badge = event.target.closest?.('.ec-badge');
      const action = badgeActions.get(badge);
      if (!current(action)) return;
      event.preventDefault();
      event.stopPropagation();
      if (action.kind === 'exists') {
        if (event.target.closest('.ec-delete')) return requestRemoval(action);
        if (event.target.closest('.ec-versions,.ec-summary')) return void showVersions(action);
      }
      const url = action.kind === 'exists' ? getEmbyDirectLink(action.result.item.id) :
        action.kind === 'missing' ? getEmbySearchLink(action.query) : null;
      if (url) window.open(url, '_blank', 'noopener');
    }, true);
    document.addEventListener('contextmenu', async event => {
      const badge = event.target.closest?.('.ec-badge');
      const action = badgeActions.get(badge);
      if (!current(action) || action.kind !== 'missing') return;
      event.preventDefault();
      event.stopPropagation();
      const feedback = buildMissingBadgeCopyFeedback(await copyToClipboard(action.query), action.query);
      badge.title = feedback.title;
      showToast(feedback.toastMessage, feedback.toastType);
    }, true);
  }

// ===================================================================
// [SECTION: Panel] — 浮动面板 UI
// ===================================================================

  function loadPanelState() {
    const saved = GM_getValue(STORAGE_KEYS.panelState, null);
    if (!saved || typeof saved !== 'object') {
      return {
        top: 16,
        right: 16,
        left: null,
        docked: false,
        side: 'right',
        hidden: false
      };
    }

    return {
      top: Number.isFinite(saved.top) ? saved.top : 16,
      right: Number.isFinite(saved.right) ? saved.right : 16,
      left: Number.isFinite(saved.left) ? saved.left : null,
      docked: Boolean(saved.docked),
      side: saved.side === 'left' ? 'left' : 'right',
      hidden: Boolean(saved.hidden)
    };
  }
  function persistPanelState() {
    GM_setValue(STORAGE_KEYS.panelState, {
      top: panelState.top,
      right: panelState.right,
      left: panelState.left,
      docked: panelState.docked,
      side: panelState.side,
      hidden: panelState.hidden
    });
  }
  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }
  async function handleForceRefresh() {
    if (!hasValidEmbyConfig()) return showToast('请先配置 Emby。', 'warn');
    await refresh(true);
  }
  function handleRecheckPage() {
    resetPageDetectionState();
    void refresh();
    scanCurrentPage();
  }
  function registerMenuCommands() {
    try {
      GM_registerMenuCommand('配置 Emby 连接', configureEmbySettings);
      GM_registerMenuCommand('强制刷新 Emby 缓存', () => {
        void handleForceRefresh(true);
      });
      GM_registerMenuCommand('清空本地缓存', () => {
        handleClearCache(true);
      });
      GM_registerMenuCommand('重新检测当前页面', () => {
        void handleRecheckPage(true);
      });
      GM_registerMenuCommand(`调试日志: ${debugEnabled ? '关闭' : '开启'}`, () => {
        GM_setValue(STORAGE_KEYS.debugEnabled, !debugEnabled);
        showToast(`调试日志已${debugEnabled ? '关闭' : '开启'}，刷新页面后生效。`, 'info');
      });
    } catch (error) {
      console.warn('[EmbyChecker] GM_registerMenuCommand 不可用，菜单命令已跳过:', error.message);
    }
  }
  function mountStatusPanel() {
    if (statusPanel || !document.body) {
      return;
    }

    statusPanelDocked = panelState.docked;
    statusPanel = document.createElement('div');
    statusPanel.className = 'ec-panel';
    statusPanel.style.top = `${panelState.top}px`;
    statusPanel.style.right = panelState.left === null ? `${panelState.right}px` : 'auto';
    statusPanel.style.left = panelState.left !== null ? `${panelState.left}px` : 'auto';

    const header = document.createElement('div');
    header.className = 'ec-panel-header';

    const headerLeft = document.createElement('div');
    headerLeft.className = 'ec-panel-header-left';

    const brand = document.createElement('span');
    brand.className = 'ec-brand';
    brand.append(icon('play'));
    brand.setAttribute('aria-hidden', 'true');

    statusPanelHeaderTitle = document.createElement('span');
    statusPanelHeaderTitle.textContent = 'Emby Checker';
    statusPanelHeaderTitle.className = 'ec-panel-header-title';
    statusPanelHeaderTitle.title = 'Emby Checker · JavBus / JavDB / Sehuatang';
    headerLeft.append(brand, statusPanelHeaderTitle);
    statusPanelHeaderTools = el('div', 'ec-panel-header-tools');
    foldButton = createPanelIconButton('折叠面板', 'fold', togglePanelCollapsed);
    statusPanelHeaderTools.append(createPanelIconButton('设置', 'settings', configureEmbySettings),
      foldButton, createPanelIconButton('停靠 / 展开面板', 'dock', togglePanelDocked),
      createPanelIconButton('隐藏面板', 'close', () => setPanelHidden(true)));
    header.appendChild(headerLeft);
    header.appendChild(statusPanelHeaderTools);

    statusPanelBody = document.createElement('div');
    statusPanelBody.className = 'ec-panel-body';

    statusPanelSettings = createSettingsPanel();

    statusPanelFooter = document.createElement('div');
    statusPanelFooter.className = 'ec-panel-footer';

    refreshButton = createStatusActionButton('刷新索引', handleForceRefresh, '', 'refresh');
    filterButton = createStatusActionButton('隐藏已入库', () => {
      changeView({ mode: view.mode !== 'all' || needsMedia(view) ? 'all' : 'missing', fields:view.fields });
    }, '', 'hide');
    toolsUI = viewControls({ view, change:changeView, button:createStatusActionButton, duplicates:openDuplicates });
    toolsUI.filters.addEventListener('toggle',applyPanelMode);
    syncControls();
    statusPanelFooter.append(filterButton, createStatusActionButton('复制未入库', copyMissing, 'primary', 'copy'),
      refreshButton, createStatusActionButton('重新检测', handleRecheckPage, '', 'scan'));
    statusPanelBranding = el('details', 'ec-panel-branding');
    const summary = el('summary');
    summary.append(icon('down'), '更多信息', el('span', '', 'v' + SCRIPT_VERSION));
    moreInfo = el('div', 'ec-details');
    statusPanelBranding.append(summary, moreInfo);
    statusPanelBranding.addEventListener('toggle', applyPanelMode);
    let clickTimer = null;
    header.addEventListener('click', () => {
      if (statusPanelDocked) return togglePanelDocked();
      if (clickTimer) {
        window.clearTimeout(clickTimer);
        clickTimer = null;
        togglePanelDocked();
        return;
      }

      clickTimer = window.setTimeout(() => {
        clickTimer = null;
        togglePanelCollapsed();
      }, 180);
    });

    statusPanel.addEventListener('mouseenter', () => {
      if (!statusPanelDocked) {
        return;
      }
      if (statusPanelPreviewTimer) {
        window.clearTimeout(statusPanelPreviewTimer);
      }
      statusPanelPreviewTimer = window.setTimeout(() => {
        statusPanelPreviewActive = true;
        applyPanelMode();
      }, 120);
    });

    statusPanel.addEventListener('mouseleave', () => {
      if (statusPanelPreviewTimer) {
        window.clearTimeout(statusPanelPreviewTimer);
        statusPanelPreviewTimer = null;
      }
      if (!statusPanelDocked) {
        return;
      }
      statusPanelPreviewActive = false;
      applyPanelMode();
    });

    statusPanel.appendChild(header);
    statusPanel.appendChild(statusPanelBody);
    statusPanel.appendChild(statusPanelSettings);
    statusPanel.append(toolsUI.root, statusPanelFooter);
    statusPanel.appendChild(statusPanelBranding);
    privateRoot.appendChild(statusPanel);
    mountReopenButton();

    attachPanelDrag(header);
    window.addEventListener('resize', () => {
      if (statusPanelDocked) {
        panelState.top = clamp(panelState.top, 12, Math.max(12, window.innerHeight - 84));
      } else if (statusPanel) {
        const width = statusPanel.offsetWidth || 286;
        const height = statusPanel.offsetHeight || 220;
        if (panelState.left !== null) {
          panelState.left = clamp(panelState.left, 8, Math.max(8, window.innerWidth - width - 8));
        } else {
          panelState.right = clamp(panelState.right, 8, Math.max(8, window.innerWidth - width - 8));
        }
        panelState.top = clamp(panelState.top, 8, Math.max(8, window.innerHeight - height - 8));
      }
      persistPanelState();
      applyPanelMode();
    });

    if (!statusPanelTimer) {
      statusPanelTimer = window.setInterval(() => {
        updateStatusPanel();
        if ((embyCache.lastUpdate || embyCache.lastRefreshFailedAt) && isCacheExpired() && !document.hidden) void refresh();
      }, 1000);
    }

    applyPanelMode();
    updateStatusPanel();
  }
  function mountReopenButton() {
    if (reopenButton || !document.body) {
      return;
    }

    reopenButton = document.createElement('button');
    reopenButton.type = 'button';
    reopenButton.append(icon('play'));
    reopenButton.title = '重新打开 Emby Checker 面板';
    reopenButton.setAttribute('aria-label', '重新打开 Emby Checker 面板');
    reopenButton.className = 'ec-reopen-btn';
    reopenButton.addEventListener('click', () => {
      setPanelHidden(false);
    });

    privateRoot.appendChild(reopenButton);
  }
  function createSettingsPanel() {
    const panel = document.createElement('div');
    panel.className = 'ec-settings-panel';

    const title = document.createElement('div');
    title.textContent = 'Emby 设置';
    title.className = 'ec-settings-title';
    panel.appendChild(title);

    statusPanelSettingsInputs = {};
    const form = document.createElement('div');
    form.className = 'ec-settings-form';

    const connectionSection = createSettingsSection('连接配置');
    const scopeSection = createSettingsSection('检测范围');
    const cacheSection = createSettingsSection('缓存管理');

    const serverUrlField = createSettingsField('服务器地址', 'text', 'http://127.0.0.1:8096');
    const apiKeyField = createSettingsField('API Key', 'password', '同一服务器留空沿用已保存密钥', { revealable: true });
    const userIdField = createSettingsField('User ID', 'password', '输入 Emby User ID', { revealable: true });
    const libraryIdsField = createSettingsField('媒体库 ID', 'textarea', '可选，每行一个库 ID', {
      hint: '留空检测全库。填写后刷新和搜索只在这些库中进行。'
    });
    const cacheField = createSettingsField('缓存时长(分钟)', 'number', '20');
    const cooldownField = createSettingsField('失败冷却(秒)', 'number', '60');

    statusPanelSettingsInputs.serverUrl = serverUrlField.input;
    statusPanelSettingsInputs.apiKey = apiKeyField.input;
    statusPanelSettingsInputs.userId = userIdField.input;
    statusPanelSettingsInputs.libraryIds = libraryIdsField.input;
    statusPanelSettingsInputs.cacheMinutes = cacheField.input;
    statusPanelSettingsInputs.cooldownSeconds = cooldownField.input;

    connectionSection.body.appendChild(serverUrlField.wrapper);
    connectionSection.body.appendChild(apiKeyField.wrapper);
    connectionSection.body.appendChild(userIdField.wrapper);
    scopeSection.body.appendChild(libraryIdsField.wrapper);
    cacheSection.body.appendChild(cacheField.wrapper);
    cacheSection.body.append(cooldownField.wrapper, createStatusActionButton('清空缓存', () => handleClearCache(false), 'danger-soft', 'trash'));

    form.appendChild(connectionSection.wrapper);
    form.appendChild(scopeSection.wrapper);
    form.appendChild(cacheSection.wrapper);

    const hint = document.createElement('div');
    hint.textContent = '建议使用 HTTPS 和只读密钥。换服务器需重新输入密钥。导出不含密钥，导入旧配置也不会读取其中的密钥。';
    hint.className = 'ec-settings-hint';
    form.appendChild(hint);
    panel.appendChild(form);

    const importBox = document.createElement('div');
    importBox.className = 'ec-import-box';

    const importTitle = document.createElement('div');
    importTitle.textContent = '导入配置 JSON';
    importTitle.className = 'ec-import-title';

    const importHint = document.createElement('div');
    importHint.textContent = '粘贴导出的 JSON 后，先点“应用导入”回填到表单，再决定是否保存。';
    importHint.className = 'ec-import-hint';

    const importTextarea = document.createElement('textarea');
    importTextarea.placeholder = '{\n  "settings": {\n    "emby": {\n      "serverUrl": "http://127.0.0.1:8096"\n    }\n  }\n}';
    importTextarea.spellcheck = false;
    importTextarea.rows = 8;
    importTextarea.className = 'ec-import-textarea';
    importTextarea.addEventListener('click', (event) => {
      event.stopPropagation();
    });
    importTextarea.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });

    const importActions = document.createElement('div');
    importActions.className = 'ec-import-actions';

    const applyImportButton = createStatusActionButton('应用导入', async () => {
      await applyImportedSettingsFromPanel();
    });
    const dismissImportButton = createStatusActionButton('取消导入', () => {
      resetSettingsImportPanel();
    });

    importActions.appendChild(applyImportButton);
    importActions.appendChild(dismissImportButton);
    importBox.appendChild(importTitle);
    importBox.appendChild(importHint);
    importBox.appendChild(importTextarea);
    importBox.appendChild(importActions);
    panel.appendChild(importBox);

    statusPanelImportBox = importBox;
    statusPanelImportTextarea = importTextarea;

    const actions = document.createElement('div');
    actions.className = 'ec-settings-actions';

    const saveButton = createStatusActionButton('保存设置', async () => {
      await saveSettingsFromPanel();
    }, 'primary');
    const cancelButton = createStatusActionButton('取消', () => {
      syncSettingsFormValues();
      statusPanelSettingsVisible = false;
      applyPanelMode();
    });
    const testButton = createStatusActionButton('测试连接', async () => {
      await testConnectionFromPanel();
    }, 'secondary');
    const exportButton = createStatusActionButton('导出配置', async () => {
      await exportSettingsFromPanel();
    });
    const importButton = createStatusActionButton('导入配置', async () => {
      await importSettingsFromPanel();
    });
    const resetButton = createStatusActionButton('恢复默认', () => {
      restoreDefaultSettingsForm();
    }, 'secondary');
    connectionSection.body.append(testButton);
    const transfer = createSettingsSection('配置导入导出');
    transfer.body.className = 'ec-import-actions';
    transfer.body.append(exportButton, importButton, resetButton);
    form.append(transfer.wrapper);
    actions.append(cancelButton, saveButton);
    saveButton.classList.add('primary');
    panel.appendChild(actions);

    syncSettingsFormValues();
    return panel;
  }
  function createSettingsSection(titleText) {
    const wrapper = document.createElement('div');
    wrapper.className = 'ec-settings-section';

    const title = document.createElement('div');
    title.textContent = titleText;
    title.className = 'ec-settings-section-title';
    wrapper.appendChild(title);

    const body = document.createElement('div');
    wrapper.appendChild(body);

    return { wrapper, body };
  }
  function createSettingsField(labelText, inputType, placeholder, options = {}) {
    const wrapper = document.createElement('div');
    wrapper.className = 'ec-settings-field';

    const label = document.createElement('div');
    label.textContent = labelText;
    label.className = 'ec-settings-label';
    wrapper.appendChild(label);

    let inputElement = null;

    if (inputType === 'password-toggle' || options.revealable) {
      const inputRow = document.createElement('div');
      inputRow.className = 'ec-settings-input-row';

      inputElement = document.createElement('input');
      inputElement.type = inputType === 'password' || options.revealable ? 'password' : (inputType || 'password');
      inputElement.placeholder = placeholder || '';
      inputElement.className = 'ec-settings-input';
      inputElement.addEventListener('click', (event) => { event.stopPropagation(); });
      inputElement.addEventListener('pointerdown', (event) => { event.stopPropagation(); });
      inputRow.appendChild(inputElement);

      const toggleButton = document.createElement('button');
      toggleButton.type = 'button';
      toggleButton.textContent = '显示';
      toggleButton.className = 'ec-toggle-btn';
      let visible = false;
      toggleButton.addEventListener('click', () => {
        visible = !visible;
        inputElement.type = visible ? 'text' : 'password';
        toggleButton.textContent = visible ? '隐藏' : '显示';
      });
      inputElement._setSensitiveVisibility = (nextVisible) => {
        visible = Boolean(nextVisible);
        inputElement.type = visible ? 'text' : 'password';
        toggleButton.textContent = visible ? '隐藏' : '显示';
      };
      inputRow.appendChild(toggleButton);
      wrapper.appendChild(inputRow);
    } else {
      inputElement = document.createElement(inputType === 'textarea' ? 'textarea' : 'input');
      if (inputElement.tagName === 'TEXTAREA') {
        inputElement.rows = options.rows || 3;
        inputElement.spellcheck = false;
      } else {
        inputElement.type = inputType || 'text';
      }
      inputElement.placeholder = placeholder || '';
      inputElement.className = 'ec-settings-input';
      inputElement.addEventListener('click', (event) => { event.stopPropagation(); });
      inputElement.addEventListener('pointerdown', (event) => { event.stopPropagation(); });
      wrapper.appendChild(inputElement);
    }

    inputElement.setAttribute('aria-label', labelText);
    if (options.hint) {
      const hint = document.createElement('div');
      hint.textContent = options.hint;
      hint.className = 'ec-field-hint';
      wrapper.appendChild(hint);
    }

    return { wrapper, input: inputElement };
  }
  function syncSettingsFormValues() {
    fillSettingsFormValues(settings);
  }
  function fillSettingsFormValues(candidateSettings) {
    if (!statusPanelSettingsInputs) {
      return;
    }

    resetSettingsImportPanel();
    statusPanelSettingsInputs.serverUrl.value = candidateSettings.emby.serverUrl || '';
    statusPanelSettingsInputs.apiKey.value = '';
    statusPanelSettingsInputs.apiKey.autocomplete = 'new-password';
    statusPanelSettingsInputs.userId.value = candidateSettings.emby.userId || '';
    statusPanelSettingsInputs.libraryIds.value = formatLibraryIdsForInput(candidateSettings.emby.libraryIds);
    const cacheMinutes = Number((candidateSettings.cacheDuration / 60000).toFixed(2));
    const cooldownSeconds = Number((candidateSettings.failureCooldown / 1000).toFixed(2));
    statusPanelSettingsInputs.cacheMinutes.value = String(Math.max(1, cacheMinutes));
    statusPanelSettingsInputs.cooldownSeconds.value = String(Math.max(10, cooldownSeconds));

    if (statusPanelSettingsInputs.apiKey._setSensitiveVisibility) {
      statusPanelSettingsInputs.apiKey._setSensitiveVisibility(false);
    }
    if (statusPanelSettingsInputs.userId._setSensitiveVisibility) {
      statusPanelSettingsInputs.userId._setSensitiveVisibility(false);
    }
  }
  function restoreDefaultSettingsForm() {
    fillSettingsFormValues(DEFAULT_SETTINGS);
    showToast('已填入默认配置，点击保存后生效。', 'info');
  }
  function setSettingsImportPanelVisible(visible, options = {}) {
    if (!statusPanelSettings || !statusPanelImportBox) {
      return;
    }

    const clearValue = Boolean(options.clearValue);

    statusPanelSettings.classList.toggle('importing', visible);
    if (visible) {
      statusPanelImportBox.style.display = 'block';
      if (clearValue && statusPanelImportTextarea) {
        statusPanelImportTextarea.value = '';
      }
      statusPanelSettings.querySelector('.ec-settings-form')?.style.setProperty('display', 'none', 'important');
    } else {
      statusPanelImportBox.style.display = 'none';
      statusPanelSettings.querySelector('.ec-settings-form')?.style.removeProperty('display');
      if (clearValue && statusPanelImportTextarea) {
        statusPanelImportTextarea.value = '';
      }
    }
  }
  function resetSettingsImportPanel() {
    setSettingsImportPanelVisible(false, { clearValue: true });
  }
  async function applyImportedSettingsFromPanel() {
    if (!statusPanelImportTextarea) {
      return;
    }

    const rawValue = statusPanelImportTextarea.value.trim();
    if (!rawValue) {
      showToast('请先粘贴配置内容。', 'error');
      return;
    }

    try {
      const payload = JSON.parse(rawValue);
      const importedSettings = normalizeImportedSettings(payload);
      fillSettingsFormValues(importedSettings);
      resetSettingsImportPanel();
      showToast('配置已导入面板，请检查后点击保存。', 'success');
    } catch (error) {
      showToast(`导入失败：${error.message || 'JSON 格式无效'}`, 'error');
    }
  }
  async function saveSettingsFromPanel() {
    try {
      if (deletingItemIds.size) throw new Error('请等待删除操作结束再修改设置。');
      const next = buildUpdatedSettingsFromValues(getSettingsFormValues());
      next.emby.serverUrl = validBase(next.emby.serverUrl);
      if (!hasValidEmbyConfig(next)) throw new Error('请填写有效配置。切换服务器需重新输入密钥。');
      GM_setValue(STORAGE_KEYS.settings, cloneObject(next));
      applySettingsToRuntime(next);
      syncSettingsFormValues();
      statusPanelSettingsVisible = false;
      applyPanelMode();
      const done = refresh(true);
      scanCurrentPage();
      await done;
    } catch (error) { showToast(error.message, 'error'); }
  }
  async function testConnectionFromPanel() {
    try {
      const config = buildUpdatedSettingsFromValues(getSettingsFormValues());
      if (!hasValidEmbyConfig(config)) throw new Error('请填写完整连接信息，换服务器需重新输入密钥。');
      const { serverUrl, apiKey, userId } = config.emby;
      const url = validBase(serverUrl);
      await http.requestJsonOnce(url + '/System/Info', EMBY_SYSTEM_INFO_TIMEOUT_MS, apiKey);
      await http.requestJsonOnce(url + '/Users/' + encodeURIComponent(userId) + '/Items?Limit=1&Recursive=false', EMBY_SYSTEM_INFO_TIMEOUT_MS, apiKey);
      showToast('Emby 连接测试成功！', 'success');
    } catch (error) { showToast(error.message, 'error'); }
  }
  async function exportSettingsFromPanel() {
    try {
      const formValues = getSettingsFormValues();
      const candidateSettings = formValues ? buildUpdatedSettingsFromValues(formValues) : settings;
      const payload = buildSettingsExportPayload(candidateSettings);
      const jsonText = JSON.stringify(payload, null, 2);
      await GM_setClipboard(jsonText);
      showToast('配置已复制，不含密钥。', 'success');
    } catch (error) {
      showToast(`导出失败：${error.message || '无法写入剪贴板'}`, 'error');
    }
  }
  async function importSettingsFromPanel() {
    setSettingsImportPanelVisible(true, { clearValue: true });
    showToast('请粘贴之前导出的 JSON 配置，然后点击"应用导入"。', 'info');
  }
  async function copyToClipboard(text) {
    try {
      await GM_setClipboard(text);
      return true;
    } catch (error) {
      return false;
    }
  }
  function createStatusActionButton(label, onClick, variant = '', symbol) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (symbol) button.prepend(icon(symbol));
    button.className = variant ? `ec-action-btn ${variant}` : 'ec-action-btn';

    button.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      try {
        await onClick();
      } catch (error) {
        console.warn('[EmbyChecker] 面板操作失败:', error);
      }
    });

    return button;
  }
  function createPanelIconButton(title, glyph, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label', title);
    button.append(icon(glyph));
    button.className = 'ec-icon-btn';

    button.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });

    return button;
  }
  function setPanelHidden(hidden) {
    panelState.hidden = Boolean(hidden);
    statusPanelPreviewActive = false;
    persistPanelState();
    applyPanelMode();

    if (hidden) {
      showToast('面板已隐藏，可通过侧边图标重新打开。', 'info');
    } else {
      showToast('面板已恢复显示。', 'success');
    }
  }
  function togglePanelCollapsed() {
    if (statusPanelDocked) {
      // 停靠状态下单击标题仅用于展开/恢复，不翻转折叠状态，避免副作用残留
      return;
    }
    statusPanelCollapsed = !statusPanelCollapsed;
    applyPanelMode();
  }
  function togglePanelDocked() {
    if (!statusPanelDocked && statusPanel) {
      const centerX = statusPanel.offsetLeft + statusPanel.offsetWidth / 2;
      panelState.side = centerX < window.innerWidth / 2 ? 'left' : 'right';
    }
    statusPanelPreviewActive = false;
    statusPanelDocked = !statusPanelDocked;
    panelState.docked = statusPanelDocked;
    persistPanelState();
    applyPanelMode();
    showToast(statusPanelDocked ? '面板已缩到侧边，点击图标可恢复。' : '面板已恢复展开。', 'info');
  }
  function applyPanelMode() {
    if (!statusPanel) return;
    statusPanel.hidden = panelState.hidden;
    reopenButton.hidden = !panelState.hidden;
    reopenButton.style.left = panelState.side === 'left' ? '12px' : 'auto';
    reopenButton.style.right = panelState.side === 'right' ? '12px' : 'auto';
    if (panelState.hidden) return;
    const dock = statusPanelDocked;
    const mini = dock && !statusPanelPreviewActive;
    const collapsed = !dock && statusPanelCollapsed;
    const settingsMode = !dock && !collapsed && statusPanelSettingsVisible;
    statusPanel.classList.toggle('ec-mini', mini);
    statusPanel.classList.toggle('ec-docked', dock);
    statusPanel.classList.toggle('ec-settings', settingsMode);
    statusPanel.dataset.side = panelState.side;
    statusPanelSettings.hidden = !settingsMode;
    statusPanelHeaderTitle.hidden = statusPanelHeaderTools.hidden = mini;
    statusPanelBody.hidden = statusPanelBranding.hidden = mini || collapsed || settingsMode;
    toolsUI.root.hidden = statusPanelFooter.hidden = dock || collapsed || settingsMode;
    foldButton.hidden = dock;
    foldButton.replaceChildren(icon(collapsed ? 'expand' : 'fold'));
    foldButton.title = collapsed ? '展开面板' : '折叠面板';
    foldButton.setAttribute('aria-label', foldButton.title);
    const width = Math.min(window.innerWidth - 16, mini ? 48 : settingsMode ? 360 : 300);
    const left = dock ? panelState.side === 'left' : panelState.left !== null;
    const gap = dock ? 0 : clamp(left ? panelState.left : panelState.right, 8, Math.max(8, window.innerWidth - width - 8));
    statusPanel.style.width = width + 'px';
    statusPanel.style.left = left ? gap + 'px' : 'auto';
    statusPanel.style.right = left ? 'auto' : gap + 'px';
    statusPanel.style.top = clamp(panelState.top, 8, Math.max(8, window.innerHeight - statusPanel.offsetHeight - 8)) + 'px';
  }
  function attachPanelDrag(handle) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startTop = 0;
    let startLeft = 0;

    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || statusPanelDocked) {
        return;
      }

      dragging = true;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
      startTop = statusPanel.offsetTop;
      startLeft = statusPanel.offsetLeft;
      handle.setPointerCapture(event.pointerId);
    });

    handle.addEventListener('pointermove', (event) => {
      if (!dragging || statusPanelDocked) {
        return;
      }

      if (Math.abs(event.clientX - startX) > 3 || Math.abs(event.clientY - startY) > 3) {
        moved = true;
      }

      const nextLeft = clamp(
        startLeft + (event.clientX - startX),
        8,
        Math.max(8, window.innerWidth - statusPanel.offsetWidth - 8)
      );
      const nextTop = clamp(
        startTop + (event.clientY - startY),
        8,
        Math.max(8, window.innerHeight - statusPanel.offsetHeight - 8)
      );

      panelState.left = nextLeft;
      panelState.right = Math.max(8, window.innerWidth - nextLeft - statusPanel.offsetWidth);
      panelState.top = nextTop;
      panelState.side = nextLeft + statusPanel.offsetWidth / 2 < window.innerWidth / 2 ? 'left' : 'right';

      statusPanel.style.left = `${nextLeft}px`;
      statusPanel.style.right = 'auto';
      statusPanel.style.top = `${nextTop}px`;
    });

    function endDrag(pointerId) {
      if (!dragging) {
        return;
      }

      dragging = false;
      if (pointerId !== undefined) {
        try {
          handle.releasePointerCapture(pointerId);
        } catch (error) {
          logDebug('releasePointerCapture failed.', error);
        }
      }
      persistPanelState();
    }

    handle.addEventListener('pointerup', (event) => {
      endDrag(event.pointerId);
    });
    handle.addEventListener('pointercancel', (event) => {
      endDrag(event.pointerId);
    });

    handle.addEventListener('click', (event) => {
      if (moved) {
        event.preventDefault();
        event.stopPropagation();
        moved = false;
      }
    }, true);
  }
  let lastStatusRowsSignature = '';
  function updateStatusPanel() {
    if (!statusPanelBody || !moreInfo) return;
    const snapshot = getStatusSnapshot();
    const rows = buildStatusRows(snapshot);
    const counts = { exists: 0, missing: 0, failed: 0, pending: 0 };
    const unique = new Set();
    const ready = reliable();
    for (const { kind, query, badge, removeButton: remove } of bindings.values()) {
      if (!badge.isConnected) continue;
      if (remove && remove.disabled === ready) {
        remove.disabled = !ready;
        remove.title = ready ? '核对并删除 ' + query : '请先刷新索引';
      }
      if (unique.has(query)) continue;
      unique.add(query);
      counts[kind]++;
    }
    const minutes = Math.floor((Date.now() - embyCache.lastUpdate) / 60000);
    const age = !embyCache.lastUpdate ? '从未' : minutes < 1 ? '刚刚' : minutes < 60 ? minutes + ' 分钟前' : snapshot.updatedAt;
    const signature = JSON.stringify([rows, counts, age, ready]);
    if (signature === lastStatusRowsSignature) return;
    lastStatusRowsSignature = signature;
    refreshButton.disabled = embyCache.refreshInProgress;
    refreshButton.classList.toggle('ec-loading', embyCache.refreshInProgress);
    toolsUI.manage.disabled = filterButton.disabled = !ready;
    const state = !hasValidEmbyConfig() ? '请先配置 Emby' : ready ? '索引正常' :
      snapshot.state === '可用' ? '索引已过期，请刷新' : snapshot.state;
    const status = el('div', 'ec-status ' + (ready ? 'success' : snapshot.stateTone), state);
    if (embyCache.refreshInProgress) status.prepend(icon('refresh'));
    const stats = el('div', 'ec-stats');
    for (const [label, count] of [['已入库',counts.exists], ['未入库',counts.missing], ['总计',unique.size]]) {
      const cell = el('div');
      cell.append(el('span', '', label), el('strong', '', count));
      stats.append(cell);
    }
    statusPanelBody.replaceChildren(status, stats);
    if (counts.pending || counts.failed) statusPanelBody.append(el('div', 'ec-note',
      [counts.pending && '检测中 ' + counts.pending, counts.failed && '检测失败 ' + counts.failed].filter(Boolean).join(' · ')));
    statusPanelBody.append(createStatusRow({ label:'媒体库', value:embyCache.lastUpdate ? embyCache.itemCount.toLocaleString('zh-CN') + ' 部' : '—' }),
      createStatusRow({ label:'最近更新', value:age }));
    moreInfo.replaceChildren(...rows.filter(r => !['状态','最近更新'].includes(r.label)).map(createStatusRow));
  }
  function createStatusRow(row) {
    const wrapper = document.createElement('div');
    wrapper.className = 'ec-status-row-wrapper';

    const label = document.createElement('span');
    label.textContent = row.label;
    label.className = 'ec-status-row-label';

    const value = document.createElement('span');
    value.textContent = row.value;
    value.className = `ec-status-row-value ec-status-row-value-${row.tone || 'neutral'}`;

    wrapper.appendChild(label);
    wrapper.appendChild(value);
    return wrapper;
  }
  function getStatusSnapshot() {
    const now = Date.now();
    const cooldownRemainingMs = embyCache.lastRefreshFailedAt
      ? Math.max(0, embyCache.lastRefreshFailedAt + embyCache.failureCooldown - now)
      : 0;

    return buildStatusSnapshotModel({
      site: detectSiteLabel(),
      hasValidConfig: hasValidEmbyConfig(),
      libraryIds: settings.emby.libraryIds,
      isProcessing,
      refreshInProgress: embyCache.refreshInProgress,
      refreshProgress: embyCache.refreshProgress,
      cooldownRemainingMs,
      hasUsableIndex: hasUsableEmbyIndex(),
      lastRefreshError: embyCache.lastRefreshError,
      staleRefreshError: embyCache.staleRefreshError,
      lastUpdate: embyCache.lastUpdate,
      itemCount: embyCache.itemCount,
      expired: isCacheExpired(),
      updatedAt: embyCache.lastUpdate ? formatStatusDateTime(embyCache.lastUpdate) : '从未',
      lookupCache,
      itemTypeLabels: EMBY_ITEM_TYPE_LABELS
    });
  }
  function buildStatusSnapshotModel({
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
    const normalizedCooldownRemainingMs = Number(cooldownRemainingMs) || 0;
    const panelStateStatus = formatPanelStateStatus({
      isProcessing,
      refreshInProgress,
      refreshProgress,
      cooldownRemainingMs: normalizedCooldownRemainingMs,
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
      index: formatIndexStatus({
        lastUpdate,
        itemCount,
        expired
      }),
      updatedAt: updatedAt || '从未',
      cooldown: formatCooldownStatus(normalizedCooldownRemainingMs),
      lookupCache: formatLookupCacheStatus(lookupCache)
    };
  }
  function buildStatusRows(snapshot = {}) {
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
  function buildPanelStateDecision(options = {}) {
    const lastRefreshError = options.lastRefreshError || '';
    const staleRefreshError = options.staleRefreshError || '';
    const hasUsableIndex = Boolean(options.hasUsableIndex);
    const cooldownRemainingMs = Number(options.cooldownRemainingMs) || 0;

    if (options.isProcessing) {
      return {
        state: '页面检测中',
        stateTone: 'info'
      };
    }

    if (options.refreshInProgress) {
      return {
        state: formatRefreshProgress(options.refreshProgress, options.itemTypeLabels),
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

    if (options.lastUpdate) {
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
  function formatPanelStateStatus(options = {}) {
    return buildPanelStateDecision(options);
  }
  function getCooldownTone(value) {
    return value === '无' ? 'success' : 'warn';
  }
  function formatLibraryScopeStatus(libraryIdsValue = settings.emby.libraryIds) {
    const libraryIds = normalizeLibraryIds(libraryIdsValue);
    if (!libraryIds.length) {
      return '全库';
    }
    if (libraryIds.length === 1) {
      return libraryIds[0];
    }
    return `${libraryIds.length} 个库`;
  }
  function formatRefreshProgress(progress = embyCache.refreshProgress, itemTypeLabels = EMBY_ITEM_TYPE_LABELS) {
    if (!progress) {
      return '刷新中';
    }

    const itemTypeLabel = (itemTypeLabels && itemTypeLabels[progress.itemType]) || progress.itemType || '媒体';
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
  function formatStatusDateTime(timestamp) {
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
  function formatIndexStatus({ lastUpdate, itemCount, expired }) {
    return lastUpdate
      ? `${itemCount} 条${expired ? ' / 已过期' : ' / 有效'}`
      : '未加载';
  }
  function formatCooldownStatus(cooldownRemainingMs) {
    return cooldownRemainingMs > 0 ? `${Math.ceil(cooldownRemainingMs / 1000)} 秒` : '无';
  }
  function formatLookupCacheStatus(lookupCacheValue) {
    return `${lookupCacheValue?.size || 0} 条`;
  }
  function trimStatusText(text) {
    if (!text) {
      return '';
    }
    return text.length > 18 ? `${text.slice(0, 18)}...` : text;
  }

// ===================================================================
// [SECTION: Badge] — 页面标记创建/插入
// ===================================================================

  function createBadge(options) {
    const badge = document.createElement('span');
    badge.className = `ec-badge ec-badge--${options.variant}${options.clickable ? ' clickable' : ''}`;
    badge.dataset.variant = options.variant || 'neutral';
    badge.title = options.title || '';

    const primary = el(options.clickable ? 'button' : 'span', 'ec-badge-main');
    if (options.clickable) primary.type = 'button';
    primary.append(icon({ exists: 'check', missing: 'circle', pending: 'refresh', failed: 'warn' }[options.variant] || 'info'),
      el('span', 'ec-label', options.text));
    badge.append(primary);
    return badge;
  }
  function insertBadge(element, badge) {
    // 同一卡片（.photo-info）内已有徽章（由另一个候选元素如 date/sav-id 插入）时：
    // 结果相同则复用不重复插入；结果不同（如日期误报未入库 → 番号命中已入库）则替换旧徽章
    const card = element?.closest ? element.closest('.photo-info') : null;
    const targetVariant = badge.dataset.variant || '';
    if (card) {
      const existingCardBadge = card.querySelector('.ec-badge');
      if (existingCardBadge) {
        if ((existingCardBadge.dataset.variant || '') === targetVariant) {
          return;
        }
        existingCardBadge.remove();
      }
    }

    const insertTarget = getInsertTarget(element);
    const existingBadge = findExistingBadge(element, insertTarget);
    if (existingBadge) {
      // 已有徽章时替换而非丢弃，保证页面视觉与 dataset 状态一致
      existingBadge.replaceWith(badge);
      return;
    }

    if (insertTarget) {
      insertTarget.appendChild(badge);
      return;
    }

    if (!element.nextElementSibling || !element.nextElementSibling.classList.contains('ec-badge')) {
      element.insertAdjacentElement('afterend', badge);
    }
  }

// ===================================================================
// [SECTION: Toast] — Toast 通知系统
// ===================================================================

  function mountToastContainer() {
    if (toastContainer || !document.body) {
      return;
    }

    toastContainer = document.createElement('div');
    toastContainer.className = 'ec-toast-container';
    toastContainer.setAttribute('role', 'status');
    toastContainer.setAttribute('aria-live', 'polite');
    toastContainer.setAttribute('aria-atomic', 'false');

    privateRoot.appendChild(toastContainer);
  }
  function showToast(message, type = 'info') {
    if (!toastContainer || !message) {
      return;
    }

    const normalizedType = ['success', 'error', 'warn', 'info'].includes(type) ? type : 'info';
    const toast = el('div', 'ec-toast ec-toast--' + normalizedType);
    const symbol = icon({ success: 'check', error: 'warn', warn: 'warn', info: 'info' }[normalizedType]);
    const text = document.createElement('span');
    text.className = 'ec-toast-text';
    text.textContent = message;

    toast.append(symbol, text);
    toastContainer.appendChild(toast);

    window.setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(6px)';
      window.setTimeout(() => {
        toast.remove();
      }, 220);
    }, 2600);
  }

// ===================================================================
// [SECTION: Logging] — 调试日志
// ===================================================================

  function logDebug(message, payload) {
    if (!debugEnabled) {
      return;
    }
    console.log('[EmbyChecker]', message, payload || '');
  }

  try {
    init();
  } catch (error) {
    console.error('[EmbyChecker] 初始化失败:', error.message);
    console.error('[EmbyChecker] 请检查: 1) Tampermonkey/Violentmonkey 是否已安装 2) 脚本是否已启用 3) GM_* API 是否可用');
  }

})();
