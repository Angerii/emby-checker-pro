/**
 * 番号提取、匹配策略、配置辅助函数单元测试。
 * 核心逻辑直接从 src/core/* 导入，避免从 content.js 正则抽取函数。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  addCodeIndexEntries,
  buildCode,
  buildCodeVariants,
  checkMovieExists as checkMovieExistsCore,
  cleanTitleForMatch,
  codesOverlap,
  CONTAINS_SCAN_MAX_SIZE,
  extractCode,
  findCodeIndexMatch as findCodeIndexMatchCore,
  normalizeCodePrefix,
  normalizeLookupKey,
  normalizeText
} from '../src/core/matcher.js';
import {
  buildCurrentEmbySourceKey,
  formatLibraryIdsForInput,
  normalizeLibraryIds,
  normalizeServerUrl
} from '../src/core/settings.js';
import {
  buildItemsUrl
} from '../src/core/emby-query.js';
import {
  resetEmbyIndexData
} from '../src/core/cache.js';

function createTestEnv() {
  return {
    settings: { emby: { serverUrl: 'http://emby.local:8096', apiKey: 'key', userId: 'user-a', libraryIds: [] } },
    embyCache: { items: [], itemCount: 0, serverId: null, exactIndex: new Map(), cleanIndex: new Map(), codeIndex: new Map(), lastUpdate: 0, cacheDuration: 300000 }
  };
}

const fns = {
  ...createTestEnv(),
  addCodeIndexEntries,
  buildCode,
  buildCodeVariants,
  checkMovieExists(title, options) {
    return checkMovieExistsCore(this.embyCache, title, options);
  },
  cleanTitleForMatch,
  codesOverlap,
  extractCode,
  findCodeIndexMatch(code) {
    return findCodeIndexMatchCore(this.embyCache.codeIndex, code);
  },
  buildItemsUrl,
  formatLibraryIdsForInput,
  getCurrentEmbySourceKey() {
    return buildCurrentEmbySourceKey(this.settings);
  },
  normalizeLibraryIds,
  normalizeServerUrl,
  normalizeCodePrefix,
  normalizeLookupKey,
  normalizeText,
  resetEmbyIndexData() {
    return resetEmbyIndexData(this.embyCache);
  }
};

beforeEach(() => {
  Object.assign(fns, createTestEnv());
  fns.embyCache.exactIndex.clear();
  fns.embyCache.cleanIndex.clear();
  fns.embyCache.codeIndex.clear();
});

// ============================================================
// 鐣彿鎻愬彇娴嬭瘯
// ============================================================
describe('extractCode', () => {

  it('鏍囧噯 ABC-001 鏍煎紡', () => {
    const result = fns.extractCode('ABC-001 浣滃搧鏍囬');
    expect(result.prefix).toBe('ABC');
    expect(result.canonicalNumber).toBe('1');
    expect(result.full).toBe('ABC-001');
  });

  it('鏃犳í绾?ABC001 鏍煎紡', () => {
    const result = fns.extractCode('ABC001');
    expect(result.prefix).toBe('ABC');
    expect(result.full).toBe('ABC-001');
  });

  it('涓€浣嶆暟瀛?ABC-1', () => {
    const result = fns.extractCode('ABC-1');
    expect(result.canonicalNumber).toBe('1');
    expect(result.full).toBe('ABC-001');
  });

  it('FC2-PPV 鏍煎紡', () => {
    const result = fns.extractCode('FC2-PPV-123456');
    expect(result.prefix).toBe('FC2-PPV');
    expect(result.canonicalNumber).toBe('123456');
    expect(result.full).toBe('FC2-PPV-123456');
  });

  it('FC2 short format', () => {
    const result = fns.extractCode('FC2-123456');
    expect(result.prefix).toBe('FC2-PPV');
    expect(result.canonicalNumber).toBe('123456');
  });

  it('FC2PPV 鏃犲垎闅旂', () => {
    const result = fns.extractCode('FC2PPV123456');
    expect(result.prefix).toBe('FC2-PPV');
    expect(result.canonicalNumber).toBe('123456');
  });

  it('HEYZO 鏍煎紡', () => {
    const result = fns.extractCode('HEYZO-1234');
    expect(result.prefix).toBe('HEYZO');
    expect(result.canonicalNumber).toBe('1234');
    expect(result.full).toBe('HEYZO-1234');
  });

  it('HEYZO 绌烘牸鍒嗛殧', () => {
    const result = fns.extractCode('HEYZO 1234');
    expect(result.prefix).toBe('HEYZO');
  });

  it('闀垮瓧姣嶅墠缂€', () => {
    const result = fns.extractCode('ABCDEFGH-001');
    expect(result.prefix).toBe('ABCDEFGH');
  });

  it('鏃犵暘鍙风殑鏅€氭爣棰?鈫?null', () => {
    const result = fns.extractCode('Some random title');
    expect(result).toBeNull();
  });

  it('鎺掗櫎鐢昏川鏍囩 HD/FHD', () => {
    const result = fns.extractCode('FHD-123 4K');
    // FHD is in blocklist, should not match
    expect(result).toBeNull();
  });

  it('绌哄瓧绗︿覆 鈫?null', () => {
    const result = fns.extractCode('');
    expect(result).toBeNull();
  });

  it('null 鈫?null', () => {
    const result = fns.extractCode(null);
    expect(result).toBeNull();
  });

  it('builds all variants for ABC-123', () => {
    const result = fns.extractCode('ABC-123');
    expect(result.variants).toEqual(expect.arrayContaining(['ABC-123', 'ABC123']));
    expect(new Set(result.variants).size).toBe(result.variants.length);
  });
});

// ============================================================
// 褰掍竴鍖栧嚱鏁版祴璇?
// ============================================================
describe('normalizeText', () => {

  it('鍘婚櫎鍏ㄨ绌烘牸', () => {
    expect(fns.normalizeText('ABC\u00A0001')).toBe('ABC 001');
  });

  it('鍘婚櫎涓枃鎷彿', () => {
    expect(fns.normalizeText('\uFF08test\uFF09')).toBe('test');
  });

  it('empty string returns empty string', () => {
    expect(fns.normalizeText('')).toBe('');
  });

  it('null returns empty string', () => {
    expect(fns.normalizeText(null)).toBe('');
  });
});

// ============================================================
// 鐣彿閲嶅彔妫€娴?
// ============================================================
describe('codesOverlap', () => {

  it('same code in different formats overlaps', () => {
    const a = fns.extractCode('ABC-001');
    const b = fns.extractCode('ABC001');
    expect(fns.codesOverlap(a, b)).toBe(true);
  });

  it('涓嶅悓鐣彿涓嶅簲閲嶅彔', () => {
    const a = fns.extractCode('ABC-001');
    const b = fns.extractCode('XYZ-002');
    expect(fns.codesOverlap(a, b)).toBe(false);
  });

  it('null 淇濇姢', () => {
    expect(fns.codesOverlap(null, null)).toBe(false);
  });
});

// ============================================================
// 鏍囬鍖归厤
// ============================================================
describe('checkMovieExists', () => {

  it('只检测中状态会返回 needRefresh', () => {
    const result = fns.checkMovieExists('ABC-001');
    expect(result.needRefresh).toBe(true);
  });

  it('大库跳过 contains 兜底，除非强制扫描', () => {
    expect(CONTAINS_SCAN_MAX_SIZE).toBe(5000);
    for (let i = 0; i <= CONTAINS_SCAN_MAX_SIZE; i += 1) {
      fns.embyCache.cleanIndex.set(`standalone title ${i}`, { id: String(i) });
    }
    fns.embyCache.lastUpdate = Date.now();

    const skipped = fns.checkMovieExists('nonexistent title');
    expect(skipped.exists).toBe(false);
    expect(skipped.needRefresh).toBe(false);

    const forced = fns.checkMovieExists('nonexistent title', { forceContainsScan: true });
    expect(forced.exists).toBe(false);
  });

  it('finds exact title matches in the index', () => {
    fns.embyCache.lastUpdate = Date.now();
    fns.embyCache.exactIndex.set('abc-001', { id: '1', name: 'ABC-001', year: 2024, type: 'Movie' });
    const result = fns.checkMovieExists('ABC-001');
    expect(result.exists).toBe(true);
    expect(result.matchType).toBe('exact');
  });

  it('finds codeIndex matches as code_exact', () => {
    const code = fns.extractCode('ABC-123');
    const item = { id: '2', name: 'ABC-123', year: 2024, type: 'Movie' };
    fns.addCodeIndexEntries(fns.embyCache.codeIndex, code, item);
    fns.embyCache.lastUpdate = Date.now();
    const result = fns.checkMovieExists('ABC123');
    expect(result.exists).toBe(true);
    expect(result.matchType).toBe('code_exact');
  });
});

describe('Emby library filter helpers', () => {
  it('normalizes empty library ids to an empty array', () => {
    expect(fns.normalizeLibraryIds('')).toEqual([]);
    expect(fns.normalizeLibraryIds(null)).toEqual([]);
  });

  it('normalizes comma, whitespace, and newline separated library ids', () => {
    expect(fns.normalizeLibraryIds(' lib-a,lib-b\n lib-c  ')).toEqual(['lib-a', 'lib-b', 'lib-c']);
  });

  it('normalizes array library ids and removes duplicates', () => {
    expect(fns.normalizeLibraryIds(['lib-a', ' lib-b ', 'lib-a', '', null])).toEqual(['lib-a', 'lib-b']);
  });

  it('formats library ids for the settings input', () => {
    expect(fns.formatLibraryIdsForInput(['lib-a', 'lib-b'])).toBe('lib-a\nlib-b');
  });

  it('includes normalized library ids in source key', () => {
    fns.settings.emby.serverUrl = 'http://emby.local:8096/';
    fns.settings.emby.userId = 'user-a';
    fns.settings.emby.libraryIds = ['lib-b', 'lib-a'];

    expect(fns.getCurrentEmbySourceKey()).toBe('http://emby.local:8096::user-a::lib-a,lib-b');
  });

  it('builds Items URL without ParentId when no library id is provided', () => {
    const url = fns.buildItemsUrl('http://emby.local:8096', 'user-a', 'key', 'Movie', 0, null);
    const parsed = new URL(url);

    expect(parsed.searchParams.get('ParentId')).toBeNull();
    expect(parsed.searchParams.get('IncludeItemTypes')).toBe('Movie');
  });

  it('builds Items URL with ParentId when a library id is provided', () => {
    const url = fns.buildItemsUrl('http://emby.local:8096', 'user-a', 'key', 'Movie', 300, 'lib-a');
    const parsed = new URL(url);

    expect(parsed.searchParams.get('ParentId')).toBe('lib-a');
    expect(parsed.searchParams.get('StartIndex')).toBe('300');
  });

  it('clears in-memory Emby indexes before rebuilding a scoped cache', () => {
    fns.embyCache.items = [{ Id: 'old' }];
    fns.embyCache.itemCount = 99;
    fns.embyCache.serverId = 'server-old';
    fns.embyCache.lastUpdate = Date.now();
    fns.embyCache.exactIndex.set('old-title', { id: 'old' });
    fns.embyCache.cleanIndex.set('old title', { id: 'old' });
    fns.embyCache.codeIndex.set('OLD-001', { id: 'old' });

    fns.resetEmbyIndexData();

    expect(fns.embyCache.items).toEqual([]);
    expect(fns.embyCache.itemCount).toBe(0);
    expect(fns.embyCache.serverId).toBeNull();
    expect(fns.embyCache.lastUpdate).toBe(0);
    expect(fns.embyCache.exactIndex.size).toBe(0);
    expect(fns.embyCache.cleanIndex.size).toBe(0);
    expect(fns.embyCache.codeIndex.size).toBe(0);
  });
});





