// One pass consumes the whole token, including the PPV segment. Never truncate a number.
const TOKEN = /(?:^|[^a-z0-9])(?:(FC2(?:[-\s_]?PPV)?)[-\s_]?(\d{5,8})|(HEYZO)[-\s_]?(\d{3,6})|([a-z]{2,10})([-\s_]*)(\d{1,6}))(?![a-z0-9])/gi;
const BLOCKED = new Set(['HD','FHD','UHD','SD','VR','HDR','HEVC','AV','PPV','HEYZO','MP','GB','FPS','STAGE','MOVIE','PART','VOL','YEAR','EPISODE','DISC','CD']);
export const CONTAINS_SCAN_MAX_SIZE = 5000;

export function extractAllCodes(text, generic = true) {
  const result = new Map();
  for (const m of normalizeText(text).matchAll(TOKEN)) {
    const prefix = m[1] ? 'FC2-PPV' : m[3] || m[5];
    if (m[5] && (BLOCKED.has(prefix.toUpperCase()) || (!m[6] && m[7].length < 2) ||
        (generic && !/[-_]/.test(m[6]) && prefix !== prefix.toUpperCase()))) continue;
    const code = buildCode(prefix, m[2] || m[4] || m[7]);
    result.set(code.full, code);
  }
  return [...result.values()];
}

export function extractLeadingCode(text) {
  const value = normalizeText(text);
  const first = value.matchAll(TOKEN).next().value;
  return first?.index === 0 ? extractCode(first[0])?.full ?? null : null;
}

export function extractCode(title) {
  return extractAllCodes(title, false)[0] || null;
}

export function buildCode(prefix, number) {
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

export function normalizeCodePrefix(prefix) {
  return String(prefix)
    .toUpperCase()
    .replace(/[_\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function buildCodeVariants(prefix, number) {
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

export function addCodeIndexEntries(codeIndex, code, itemInfo) {
  if (!code) {
    return;
  }

  for (const key of code.variants) {
    const versions = codeIndex.get(key) || [];
    if (!versions.some(item => item.id === itemInfo.id)) versions.push(itemInfo);
    codeIndex.set(key, versions);
  }
}

export function findCodeIndexMatch(codeIndex, code) {
  if (!code || !codeIndex) return null;
  // Always look up the canonical key: unusual zero padding can have fewer aliases.
  for (const key of [code.full, ...code.variants]) {
    const versions = codeIndex.get(key);
    if (versions?.length) return {
      item: versions[0], versions, code: code.full,
      matchType: key === code.full ? 'code_exact' : 'code_normalized'
    };
  }
  return null;
}

export function codesOverlap(firstCode, secondCode) {
  if (!firstCode || !secondCode || firstCode.prefix !== secondCode.prefix) {
    return false;
  }

  const secondVariants = new Set(secondCode.variants);
  return firstCode.variants.some((variant) => secondVariants.has(variant));
}

export function normalizeText(text) {
  if (!text) return '';
  return text
    .replace(/\u00A0/g, ' ')
    .replace(/[【】《》「」『』]/g, ' ')
    .replace(/[()（）[\]［］]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeLookupKey(title) {
  const code = extractCode(title);
  return code ? code.full : cleanTitleForMatch(title);
}

export function cleanTitleForMatch(title) {
  if (!title) {
    return '';
  }

  return normalizeText(title)
    .toLowerCase()
    .replace(/(^|\s)((?:19|20)\d{2})(?=\s|[:：]|$)/g, (match, gap, year, offset, value) => {
      // Preserve space-separated identifiers such as HEYZO 2024.
      const previous = value.slice(0, offset).match(/(?:^|[^a-z0-9])([a-z]{2,10})$/i)?.[1];
      return previous && extractCode(previous + ' ' + year) ? match : ' ';
    })
    .replace(/[:：]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function checkMovieExists(embyCache, title, options = {}) {
  const hasIndex = Boolean(
    embyCache?.exactIndex?.size ||
    embyCache?.cleanIndex?.size ||
    embyCache?.codeIndex?.size
  );
  const cacheExpired = Date.now() - embyCache.lastUpdate > embyCache.cacheDuration;

  if (!hasIndex || (!options.allowStale && cacheExpired)) {
    return { exists: false, needRefresh: true };
  }

  const searchTitle = normalizeText(title);
  const lowerSearch = searchTitle.toLowerCase();
  const searchCode = extractCode(searchTitle);

  // A recognized code is authoritative, including misses. No fallback to title similarity.
  if (searchCode) {
    const match = findCodeIndexMatch(embyCache.codeIndex, searchCode);
    if (match) return { exists: true, ...match, needRefresh: false };
    const exact = embyCache.exactIndex.get(lowerSearch);
    if (exact && extractCode(exact.name)?.full === searchCode.full) {
      return { exists: true, item: exact, needRefresh: false, matchType: 'exact' };
    }
    return { exists: false, needRefresh: Boolean(options.allowStale && cacheExpired) };
  }
  const cleanSearch = cleanTitleForMatch(searchTitle);
  const exact = embyCache.exactIndex.get(lowerSearch);
  const item = exact || embyCache.cleanIndex.get(cleanSearch);
  if (item) return { exists: true, item, needRefresh: false, matchType: exact ? 'exact' : 'clean' };

  // contains 兜底为 O(n) 遍历：索引过大时逐元素检测会卡顿主线程。
  // 默认跳过弱匹配（番号精确/归一化匹配已由 codeIndex 覆盖），
  // 大库场景由调用方以 forceContainsScan 分批执行，保证命中不丢失也不卡主线程
  const containsScanMaxSize = options.containsScanMaxSize ?? CONTAINS_SCAN_MAX_SIZE;
  if (embyCache.cleanIndex.size > containsScanMaxSize && !options.forceContainsScan) {
    if (options.allowStale && cacheExpired) {
      return { exists: false, needRefresh: true };
    }
    return { exists: false, needRefresh: false };
  }

  for (const [key, value] of embyCache.cleanIndex) {
    if (cleanSearch.length >= 4 && key.includes(cleanSearch)) {
      return { exists: true, item: value, needRefresh: false, matchType: 'contains' };
    }
  }

  if (options.allowStale && cacheExpired) {
    return { exists: false, needRefresh: true };
  }

  return { exists: false, needRefresh: false };
}
