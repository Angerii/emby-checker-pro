// =============================================================================
// JavBus Emby Checker - Chrome MV3 Extension Service Worker
// =============================================================================
//
// NOTE: This is the Chrome extension backend. The PRIMARY development line is
// the userscript (content.js). This file shares significant logic with content.js.
//
// SHARED LOGIC (keep in sync with content.js when updating either file):
//   - extractCode / buildCode / buildCodeVariants / codesOverlap
//   - cleanTitleForMatch
//   - normalizeServerUrl
//   - fetchEmbyItems / fetchEmbyItemsByType / fetchJsonWithRetry
//     (content.js equivalent: embyClient.fetchLibraryItems inside createEmbyClient)
//   - checkMovieExists (matching strategy: exact→clean→codeIndex→contains+codesOverlap)
//   - Cache structure (exactIndex, cleanIndex, codeIndex)
//
// DIFFERENCES from content.js:
//   - Uses chrome.storage.local instead of GM_setValue/GM_getValue
//   - Uses fetch() API instead of GM_xmlhttpRequest
//   - No DOM manipulation / UI code
//   - No per-page lookup cache (lookupCache)
//   - No stale-cache fallback on refresh failure (buildStaleCacheResult)
//   - No refresh progress tracking (refreshProgress/updateStatusPanel)
//   - No settings import/export panel
//   - No ensureEmbyCache orchestration (uses simpler refreshEmbyCache)
//   - No normalizeText / normalizeLookupKey / normalizeCodePrefix / findCodeIndexMatch
//     (helpers added for consistency with content.js)
// =============================================================================

let embyCache = {
  items: [],
  serverId: null,
  lastUpdate: 0,
  cacheDuration: 20 * 60 * 1000,
  exactIndex: null,
  cleanIndex: null,
  codeIndex: null,
  refreshInProgress: false,
  lastRefreshFailedAt: 0,
  lastRefreshError: '',
  failureCooldown: 60 * 1000
};

const DEFAULT_DOMAINS = ['javbus.com', 'www.javbus.com'];
const EMBY_ITEMS_PAGE_SIZE = 300;
const EMBY_REQUEST_TIMEOUT_MS = 45000;
const EMBY_SYSTEM_INFO_TIMEOUT_MS = 15000;
const EMBY_REQUEST_RETRY_DELAYS_MS = [800, 1600];
// contains 兜底遍历 cleanIndex 为 O(n)：索引超过该规模时跳过弱匹配，避免大库逐元素检测卡顿
const CONTAINS_SCAN_MAX_SIZE = 5000;
const DEFAULT_TARGET_PAGES = [
  {
    name: 'javbus.com',
    urlPattern: '*://javbus.com/*',
    enabled: true
  },
  {
    name: 'www.javbus.com',
    urlPattern: '*://www.javbus.com/*',
    enabled: true
  },
  {
    name: 'www.sehuatang.net',
    urlPattern: 'https://www.sehuatang.net/*',
    enabled: true
  }
];

// config.json is kept as a packaged reference file. Runtime defaults live here
// so the MV3 service worker can always seed storage without reading files first.
const DEFAULT_CONFIG = {
  emby: {
    apiKey: '',
    userId: '',
    serverUrl: '',
    libraryIds: []
  },
  customDomains: [],
  targetPages: DEFAULT_TARGET_PAGES,
  selectors: {
    photoInfoDate: '.photo-info date:first-of-type',
    xpathSpan: '/html/body/div[5]/div[1]/div[2]/p[1]/span[2]',
    sehuatang: {
      titleLinks: 'a.s.xst',
      threadSubject: 'span#thread_subject'
    }
  }
};

chrome.runtime.onInstalled.addListener(async () => {
  const result = await chrome.storage.local.get('config');
  if (!result.config) {
    await chrome.storage.local.set({ config: DEFAULT_CONFIG });
  }
});

async function getConfig() {
  const result = await chrome.storage.local.get('config');
  const storedConfig = result.config || {};
  const customDomains = Array.isArray(storedConfig.customDomains) ? storedConfig.customDomains : [];
  const config = {
    emby: {
      ...DEFAULT_CONFIG.emby,
      ...(storedConfig.emby || {}),
      libraryIds: normalizeLibraryIds(storedConfig.emby?.libraryIds)
    },
    customDomains,
    selectors: {
      ...DEFAULT_CONFIG.selectors,
      ...(storedConfig.selectors || {}),
      sehuatang: {
        ...DEFAULT_CONFIG.selectors.sehuatang,
        ...(storedConfig.selectors?.sehuatang || {})
      }
    }
  };

  const customTargetPages = customDomains.map(domain => ({
    name: domain,
    urlPattern: `*://${domain}/*`,
    enabled: true
  }));

  return {
    ...config,
    targetPages: [...DEFAULT_TARGET_PAGES, ...customTargetPages]
  };
}

async function fetchEmbyItems(config) {
  const { apiKey, userId, serverUrl } = config.emby;
  const normalizedServerUrl = normalizeServerUrl(serverUrl);
  const libraryIds = normalizeLibraryIds(config.emby.libraryIds);
  const libraryScopes = libraryIds.length ? libraryIds : [null];
  
  try {
    const systemInfoData = await fetchJsonWithRetry(`${normalizedServerUrl}/System/Info?api_key=${encodeURIComponent(apiKey)}`, {
      timeout: EMBY_SYSTEM_INFO_TIMEOUT_MS,
      retryDelays: [800]
    });
    const serverId = systemInfoData.Id;
    
    const allItems = [];
    for (const itemType of ['Movie', 'Series']) {
      for (const libraryId of libraryScopes) {
        allItems.push(...(await fetchEmbyItemsByType(normalizedServerUrl, userId, apiKey, itemType, libraryId)));
      }
    }
    
    const exactIndex = new Map();
    const cleanIndex = new Map();
    const codeIndex = new Map();
    
    allItems.forEach(item => {
      const itemInfo = {
        id: item.Id,
        name: item.Name,
        year: item.ProductionYear,
        type: item.Type
      };
      
      const titles = [item.Name, item.OriginalTitle].filter(Boolean);
      
      titles.forEach(title => {
        const lowerTitle = normalizeText(title).toLowerCase();
        if (lowerTitle && !exactIndex.has(lowerTitle)) {
          exactIndex.set(lowerTitle, itemInfo);
        }
        
        const cleanedTitle = cleanTitleForMatch(title);
        if (cleanedTitle && !cleanIndex.has(cleanedTitle)) {
          cleanIndex.set(cleanedTitle, itemInfo);
        }

        const code = extractCode(title);
        if (code) {
          code.variants.forEach((variant) => {
            if (variant && !codeIndex.has(variant)) {
              codeIndex.set(variant, itemInfo);
            }
          });
        }
      });
    });
    
    embyCache = {
      items: allItems.map(item => ({
        Id: item.Id,
        Name: item.Name,
        OriginalTitle: item.OriginalTitle,
        ProductionYear: item.ProductionYear,
        Type: item.Type
      })),
      serverId: serverId,
      exactIndex: exactIndex,
      cleanIndex: cleanIndex,
      codeIndex: codeIndex,
      lastUpdate: Date.now(),
      cacheDuration: 20 * 60 * 1000,
      refreshInProgress: false,
      lastRefreshFailedAt: 0,
      lastRefreshError: '',
      failureCooldown: embyCache.failureCooldown
    };
    
    return { success: true, count: allItems.length, serverId: serverId };
  } catch (error) {
    console.error('Emby data fetch error:', error);
    return { success: false, error: error.message };
  }
}

async function fetchEmbyItemsByType(serverUrl, userId, apiKey, itemType, libraryId) {
  const items = [];
  let startIndex = 0;
  let totalRecordCount = null;

  while (true) {
    const data = await fetchJsonWithRetry(buildEmbyItemsUrl(serverUrl, userId, apiKey, itemType, startIndex, libraryId));
    const pageItems = Array.isArray(data.Items) ? data.Items : [];
    items.push(...pageItems);

    const reportedTotal = Number(data.TotalRecordCount);
    if (Number.isFinite(reportedTotal)) {
      totalRecordCount = reportedTotal;
    }

    if (!pageItems.length) {
      break;
    }

    startIndex += pageItems.length;
    if ((totalRecordCount !== null && startIndex >= totalRecordCount) || pageItems.length < EMBY_ITEMS_PAGE_SIZE) {
      break;
    }
  }

  return items;
}

function buildEmbyItemsUrl(serverUrl, userId, apiKey, itemType, startIndex, libraryId) {
  const params = new URLSearchParams({
    api_key: apiKey,
    IncludeItemTypes: itemType,
    Fields: 'Name,OriginalTitle,ProductionYear',
    Recursive: 'true',
    EnableTotalRecordCount: 'true',
    StartIndex: String(startIndex),
    Limit: String(EMBY_ITEMS_PAGE_SIZE)
  });

  if (libraryId) {
    params.set('ParentId', libraryId);
  }

  return `${serverUrl}/Users/${encodeURIComponent(userId)}/Items?${params.toString()}`;
}

async function fetchJsonWithRetry(url, options = {}) {
  const retryDelays = Array.isArray(options.retryDelays)
    ? options.retryDelays
    : EMBY_REQUEST_RETRY_DELAYS_MS;
  const maxAttempts = retryDelays.length + 1;
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await fetchJsonOnce(url, options.timeout || EMBY_REQUEST_TIMEOUT_MS);
    } catch (error) {
      lastError = error;
      if (!error.retryable || attempt >= retryDelays.length) {
        break;
      }
      await wait(retryDelays[attempt]);
    }
  }

  throw lastError || new Error('请求 Emby 失败');
}

async function fetchJsonOnce(url, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json'
      }
    });

    if (!response.ok) {
      throw createRequestError(`请求失败 (${response.status})`, response.status === 408 || response.status === 429 || response.status >= 500);
    }

    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') {
      throw createRequestError('Emby 请求超时，请检查服务器是否可达', true);
    }
    if (error.retryable) {
      throw error;
    }
    throw createRequestError(error.message || '连接 Emby 时网络错误，请检查服务器地址和网络', true);
  } finally {
    clearTimeout(timer);
  }
}

function createRequestError(message, retryable) {
  const error = new Error(message);
  error.retryable = Boolean(retryable);
  return error;
}

function normalizeServerUrl(serverUrl) {
  let url = (serverUrl || '').trim();
  if (url && !/^https?:\/\//i.test(url)) {
    url = 'http://' + url;
  }
  return url.replace(/\/+$/, '');
}

function normalizeLibraryIds(value) {
  const rawValues = Array.isArray(value)
    ? value
    : String(value || '').split(/[\s,，;；]+/);
  const seen = new Set();
  const ids = [];
  rawValues.forEach((rawValue) => {
    const id = String(rawValue || '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  });
  return ids;
}

function wait(ms) {
  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });
}

/**
 * 清洗标题用于匹配（小写 + 去除年份 + 去除冒号 + 去除全角符号）
 * @param {string} title
 * @returns {string}
 */
function cleanTitleForMatch(title) {
  if (!title) return '';
  return title
    .toLowerCase()
    .replace(/\u00A0/g, ' ')
    .replace(/[【】《》「」『』]/g, ' ')
    .replace(/[()（）[\]［］]/g, ' ')
    .replace(/\s*\d{4}\s*/g, ' ')
    .replace(/[:：]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// --- Code extraction (shared logic; keep in sync with content.js) ---

const CODE_PREFIX_BLOCKLIST = new Set(['HD', 'FHD', 'UHD', 'SD', 'VR', 'HDR', 'HEVC', 'H264', 'H265', 'AV']);
const GENERAL_CODE_PATTERNS = [
  /FC2(?:[-\s_]?PPV)?[-\s_]?(\d{5,8})/i,
  /HEYZO[-\s_]?(\d{3,6})/i,
  /([A-Z]{2,10})[-\s_]+(\d{1,6})/i,
  /([A-Z]{2,10})[-\s_]?(\d{2,6})/i
];

/**
 * 从标题中提取番号（支持 FC2-PPV、HEYZO、ABC-123 等格式）
 * @param {string} title - 影片标题
 * @returns {{ prefix: string, number: string, canonicalNumber: string, full: string, variants: string[] } | null}
 */
function extractCode(title) {
  if (!title) {
    return null;
  }

  const normalizedTitle = normalizeText(title);

  for (const pattern of GENERAL_CODE_PATTERNS) {
    const match = normalizedTitle.match(pattern);
    if (!match) {
      continue;
    }

    if (/FC2/i.test(match[0])) {
      return buildCode('FC2-PPV', match[1]);
    }

    if (/HEYZO/i.test(match[0])) {
      return buildCode('HEYZO', match[1]);
    }

    if (CODE_PREFIX_BLOCKLIST.has(match[1].toUpperCase())) {
      continue;
    }

    return buildCode(match[1], match[2]);
  }

  return null;
}

/**
 * 构建番号对象，包含归一化前缀和所有变体
 * @param {string} prefix - 番号前缀（如 "ABC", "FC2-PPV"）
 * @param {string} number - 番号数字部分
 * @returns {{ prefix: string, number: string, canonicalNumber: string, full: string, variants: string[] } | null}
 */
function buildCode(prefix, number) {
  const normalizedPrefix = normalizeCodePrefix(prefix);
  const rawNumber = String(number).replace(/\D/g, '');
  if (!normalizedPrefix || !rawNumber) {
    return null;
  }

  const canonicalNumber = rawNumber.replace(/^0+/, '') || '0';
  const paddedNumber = canonicalNumber.length < 3 ? canonicalNumber.padStart(3, '0') : canonicalNumber;

  return {
    prefix: normalizedPrefix,
    number: rawNumber,
    canonicalNumber,
    full: `${normalizedPrefix}-${paddedNumber}`,
    variants: buildCodeVariants(normalizedPrefix, rawNumber)
  };
}

/**
 * 生成番号的所有变体（横线 / 无横线 / 补零 / 紧凑格式）
 * @param {string} prefix - 归一化后的前缀
 * @param {string} number - 原始数字字符串
 * @returns {string[]}
 */
function buildCodeVariants(prefix, number) {
  const canonicalNumber = number.replace(/^0+/, '') || '0';
  const paddedNumber = canonicalNumber.length < 3 ? canonicalNumber.padStart(3, '0') : canonicalNumber;
  const compactPrefix = prefix.replace(/[^A-Z0-9]/g, '');
  const variants = new Set([
    `${prefix}-${number}`,
    `${prefix}-${canonicalNumber}`,
    `${prefix}-${paddedNumber}`,
    `${compactPrefix}${number}`,
    `${compactPrefix}${canonicalNumber}`,
    `${compactPrefix}${paddedNumber}`
  ]);

  return Array.from(variants);
}

/**
 * 判断两个番号是否重叠（前缀相同且任意变体匹配）
 * @param {{ prefix: string, variants: string[] } | null} firstCode
 * @param {{ prefix: string, variants: string[] } | null} secondCode
 * @returns {boolean}
 */
function codesOverlap(firstCode, secondCode) {
  if (!firstCode || !secondCode || firstCode.prefix !== secondCode.prefix) {
    return false;
  }

  const secondVariants = new Set(secondCode.variants);
  return firstCode.variants.some((variant) => secondVariants.has(variant));
}

function normalizeCodePrefix(prefix) {
  return String(prefix)
    .toUpperCase()
    .replace(/[_\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * 在 codeIndex 中查找番号匹配项（精确 → 归一化）
 * @param {{ prefix: string, variants: string[], full: string } | null} code
 * @returns {{ item: object, matchType: string } | null}
 */
function findCodeIndexMatch(code) {
  if (!code) {
    return null;
  }

  for (const variant of code.variants) {
    const item = embyCache.codeIndex.get(variant);
    if (item) {
      return {
        item,
        matchType: variant === code.full ? 'code_exact' : 'code_normalized'
      };
    }
  }

  return null;
}

/**
 * 文本归一化：去除特殊空格、中文/全角标点、多余空白
 * @param {string} text
 * @returns {string}
 */
function normalizeText(text) {
  if (!text) return '';
  return text
    .replace(/\u00A0/g, ' ')
    .replace(/[【】《》「」『』]/g, ' ')
    .replace(/[()（）[\]［］]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLookupKey(title) {
  const code = extractCode(title);
  return code ? code.full : cleanTitleForMatch(title);
}

// --- End shared code extraction ---

/**
 * 在 Emby 索引中多策略匹配影片（exact → clean → codeIndex → contains+codesOverlap）
 * @param {string} title - 待检查的标题或番号
 * @param {{ allowStale?: boolean }} [options]
 * @returns {{ exists: boolean, needRefresh: boolean, item?: object, matchType?: string }}
 */
function checkMovieExists(title, options = {}) {
  const hasIndex = Boolean(
    embyCache?.exactIndex?.size > 0 ||
    embyCache?.cleanIndex?.size > 0 ||
    embyCache?.codeIndex?.size > 0
  );
  const cacheExpired = Date.now() - embyCache.lastUpdate > embyCache.cacheDuration;

  if (!hasIndex || (!options.allowStale && cacheExpired)) {
    return { exists: false, needRefresh: true };
  }
  
  const searchTitle = normalizeText(title);
  const lowerSearch = searchTitle.toLowerCase();
  const cleanSearch = cleanTitleForMatch(searchTitle);
  const searchCode = extractCode(searchTitle);
  
  let item = embyCache.exactIndex.get(lowerSearch);
  if (item) {
    return { exists: true, item: item, needRefresh: false, matchType: 'exact' };
  }
  
  item = embyCache.cleanIndex.get(cleanSearch);
  if (item) {
    return { exists: true, item: item, needRefresh: false, matchType: 'clean' };
  }
  
  // Code-index lookup (supports FC2/HEYZO and variant matching)
  if (searchCode && embyCache.codeIndex) {
    const codeMatch = findCodeIndexMatch(searchCode);
    if (codeMatch) {
      return { exists: true, item: codeMatch.item, needRefresh: false, matchType: codeMatch.matchType };
    }
  }
  
  // Fallback: contains match with code overlap check
  // contains 兜底为 O(n) 遍历：索引过大时逐元素检测会卡顿主线程。
  // 默认跳过弱匹配（番号精确/归一化匹配已由 codeIndex 覆盖），
  // 大库场景由调用方以 forceContainsScan 分批执行，保证命中不丢失也不卡主线程
  if (embyCache.cleanIndex.size > CONTAINS_SCAN_MAX_SIZE && !options.forceContainsScan) {
    if (options.allowStale && cacheExpired) {
      return { exists: false, needRefresh: true };
    }
    return { exists: false, needRefresh: false };
  }

  // 预构建番号变体集合，避免遍历时为每个 key 重建 Set
  const searchCodeVariants = searchCode ? new Set(searchCode.variants) : null;
  for (const [key, value] of embyCache.cleanIndex) {
    if (searchCode) {
      const keyCode = extractCode(key);
      if (
        !keyCode ||
        keyCode.prefix !== searchCode.prefix ||
        !keyCode.variants.some((variant) => searchCodeVariants.has(variant))
      ) {
        continue;
      }
    }

    if (cleanSearch.length >= 4 && key.includes(cleanSearch)) {
      return { exists: true, item: value, needRefresh: false, matchType: searchCode ? 'code_contains' : 'contains' };
    }
  }
  
  if (options.allowStale && cacheExpired) {
    return { exists: false, needRefresh: true };
  }
  
  return { exists: false, needRefresh: false };
}

function hasValidEmbyConfig(config) {
  const invalidValues = ['YOUR_EMBY_API_KEY', 'YOUR_EMBY_USER_ID'];
  return Boolean(
    config?.emby?.serverUrl?.trim() &&
    config?.emby?.apiKey?.trim() &&
    config?.emby?.userId?.trim() &&
    !invalidValues.includes(config.emby.apiKey.trim()) &&
    !invalidValues.includes(config.emby.userId.trim())
  );
}

function isCacheExpired() {
  return !embyCache.exactIndex?.size || Date.now() - embyCache.lastUpdate > embyCache.cacheDuration;
}

function resetRefreshFailureState() {
  embyCache.lastRefreshFailedAt = 0;
  embyCache.lastRefreshError = '';
}

async function refreshEmbyCache(config, options = {}) {
  const force = Boolean(options.force);

  if (embyCache.refreshInProgress) {
    return {
      success: false,
      error: 'Emby 刷新正在进行中，请稍候',
      throttled: true
    };
  }

  const now = Date.now();
  if (!force && embyCache.lastRefreshFailedAt && now - embyCache.lastRefreshFailedAt < embyCache.failureCooldown) {
    return {
      success: false,
      error: embyCache.lastRefreshError || 'Emby 刷新冷却中，请稍后再试',
      throttled: true,
      retryAt: embyCache.lastRefreshFailedAt + embyCache.failureCooldown
    };
  }

  // Back off automatic refresh attempts after failures so DOM mutations do not
  // keep hammering Emby when the server is offline or credentials are invalid.
  if (!hasValidEmbyConfig(config)) {
    embyCache.lastRefreshFailedAt = now;
    embyCache.lastRefreshError = 'Emby 配置不完整，请填写服务器地址、API Key 和 User ID';
    return {
      success: false,
      error: embyCache.lastRefreshError,
      throttled: true,
      retryAt: embyCache.lastRefreshFailedAt + embyCache.failureCooldown
    };
  }

  embyCache.refreshInProgress = true;
  const result = await fetchEmbyItems(config);
  embyCache.refreshInProgress = false;

  if (result.success) {
    resetRefreshFailureState();
    return result;
  }

  embyCache.lastRefreshFailedAt = Date.now();
  embyCache.lastRefreshError = result.error || '刷新 Emby 数据失败';

  return {
    ...result,
    throttled: true,
    retryAt: embyCache.lastRefreshFailedAt + embyCache.failureCooldown
  };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  (async () => {
    try {
      const config = await getConfig();

      switch (request.action) {
        case 'getConfig':
          sendResponse({ success: true, config });
          break;

        case 'saveConfig':
          const currentConfigResult = await chrome.storage.local.get('config');
          const currentConfig = currentConfigResult.config || {};
          const newConfig = {
            emby: {
              ...DEFAULT_CONFIG.emby,
              ...(request.config.emby || {}),
              libraryIds: normalizeLibraryIds(request.config.emby?.libraryIds)
            },
            customDomains: request.config.customDomains || [],
            selectors: {
              ...DEFAULT_CONFIG.selectors,
              ...(currentConfig.selectors || {}),
              ...(request.config.selectors || {}),
              sehuatang: {
                ...DEFAULT_CONFIG.selectors.sehuatang,
                ...(currentConfig.selectors?.sehuatang || {}),
                ...(request.config.selectors?.sehuatang || {})
              }
            }
          };
          await chrome.storage.local.set({ config: newConfig });
          embyCache.lastUpdate = 0;
          resetRefreshFailureState();
          sendResponse({ success: true });
          break;

        case 'saveDomains':
          const storedConfigResult = await chrome.storage.local.get('config');
          const updatedConfig = { ...(storedConfigResult.config || DEFAULT_CONFIG) };
          updatedConfig.customDomains = Array.isArray(request.customDomains) ? request.customDomains : [];
          await chrome.storage.local.set({ config: updatedConfig });
          sendResponse({ success: true });
          break;

        case 'refreshEmbyData':
          const result = await refreshEmbyCache(config, { force: request.force });
          sendResponse(result);
          break;

        case 'checkExists':
          if (isCacheExpired()) {
            const refreshResult = await refreshEmbyCache(config);
            if (!refreshResult.success) {
              sendResponse({
                exists: false,
                needRefresh: false,
                detectionFailed: true,
                error: refreshResult.error,
                retryAt: refreshResult.retryAt || null
              });
              break;
            }
          }
          const checkResult = checkMovieExists(request.title);
          sendResponse(checkResult);
          break;

        case 'getEmbyDirectLink':
          if (request.itemId && embyCache.serverId) {
            const directUrl = `${normalizeServerUrl(config.emby.serverUrl)}/web/index.html#!/item?id=${request.itemId}&serverId=${embyCache.serverId}`;
            sendResponse({ success: true, url: directUrl });
          } else {
            sendResponse({ success: false });
          }
          break;

        default:
          sendResponse({ success: false, error: 'Unknown action' });
      }
    } catch (error) {
      console.error('[EmbyChecker] background message failed:', error);
      sendResponse({
        success: false,
        error: error?.message || 'Unknown error'
      });
    }
  })();

  return true;
});
