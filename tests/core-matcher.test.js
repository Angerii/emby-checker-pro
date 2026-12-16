import { describe, expect, it } from 'vitest';

import {
  addCodeIndexEntries,
  buildCode,
  buildCodeVariants,
  checkMovieExists,
  cleanTitleForMatch,
  codesOverlap,
  extractCode,
  extractAllCodes,
  findCodeIndexMatch,
  normalizeLookupKey,
  normalizeText
} from '../src/core/matcher.js';

function createCache() {
  return {
    exactIndex: new Map(),
    cleanIndex: new Map(),
    codeIndex: new Map(),
    lastUpdate: Date.now(),
    cacheDuration: 300000
  };
}

describe('core matcher module', () => {
  it('extracts standard and normalized codes', () => {
    expect(extractCode('ABC-001 title')).toMatchObject({
      prefix: 'ABC',
      canonicalNumber: '1',
      full: 'ABC-001'
    });
    expect(extractCode('FC2PPV123456')).toMatchObject({
      prefix: 'FC2-PPV',
      full: 'FC2-PPV-123456'
    });
    expect(extractCode('HEYZO 1234')).toMatchObject({
      prefix: 'HEYZO',
      full: 'HEYZO-1234'
    });
    expect(extractCode('FHD-123 4K')).toBeNull();
  });

  it.each([
    ['HEYZO-1234', 'HEYZO-5678'], ['ABC-1001', 'ABC-9999'],
    ['FC2-PPV-123456', 'FC2-PPV-987656'], ['HEYZO 2024', 'HEYZO 2025']
  ])('never confuses %s and %s, even with a polluted title map', (stored, query) => {
    const cache = createCache();
    const item = { id: 'first', name: stored };
    addCodeIndexEntries(cache.codeIndex, extractCode(stored), item);
    cache.cleanIndex.set(cleanTitleForMatch(query), item);
    cache.cleanIndex[Symbol.iterator] = () => { throw Error('unexpected scan'); };
    expect(cleanTitleForMatch(query)).not.toEqual(cleanTitleForMatch(stored));
    expect(checkMovieExists(cache, query, {forceContainsScan: true}).exists).toBe(false);
  });

  it('consumes a complete token and skips blocked prefixes without skipping the next code', () => {
    expect(extractAllCodes('FC2-PPV-123456 FC2-123456').map(c => c.full)).toEqual(['FC2-PPV-123456']);
    expect(extractCode('ABC-1234567')).toBeNull();
    expect(extractCode('ABC-123XYZ')).toBeNull();
    expect(extractCode('HD-1080 ABC-123').full).toBe('ABC-123');
    expect(extractCode('file_ABC-123').full).toBe('ABC-123');
  });

  it('returns all padded versions of a code and deduplicates identical IDs', () => {
    const cache = createCache();
    for (const [id,name] of [['1','ABC-0001'],['2','ABC-1'],['2','ABC-001']]) {
      addCodeIndexEntries(cache.codeIndex, extractCode(name), { id, name });
    }
    expect(checkMovieExists(cache,'ABC-0001').versions.map(v => v.id)).toEqual(['1','2']);
  });

  it('builds code variants used for exact and normalized lookup', () => {
    expect(buildCode('ABC', '1')).toMatchObject({
      full: 'ABC-001',
      variants: expect.arrayContaining(['ABC-1', 'ABC-001', 'ABC1', 'ABC001'])
    });
    expect(buildCodeVariants('FC2-PPV', '00123')).toEqual(expect.arrayContaining([
      'FC2-PPV-00123',
      'FC2-PPV-123',
      'FC2PPV00123',
      'FC2PPV123'
    ]));
  });

  it('matches titles through code index without depending on DOM runtime', () => {
    const cache = createCache();
    const item = { id: '1', name: 'ABC-123', year: 2024, type: 'Movie' };
    cache.exactIndex.set('abc-123', item);
    addCodeIndexEntries(cache.codeIndex, extractCode('ABC-123'), item);

    expect(findCodeIndexMatch(cache.codeIndex, extractCode('ABC123'))).toMatchObject({
      item,
      matchType: 'code_exact'
    });
    expect(checkMovieExists(cache, 'ABC123')).toMatchObject({
      exists: true,
      item,
      needRefresh: false
    });
  });

  it('keeps stale cache misses refreshable instead of treating them as definitive missing results', () => {
    const cache = createCache();
    cache.exactIndex.set('old-title', { id: 'old', name: 'OLD-001', year: 2023, type: 'Movie' });
    cache.lastUpdate = Date.now() - cache.cacheDuration - 1000;

    expect(checkMovieExists(cache, 'ABC-123', { allowStale: true })).toEqual({
      exists: false,
      needRefresh: true
    });
  });

  it('keeps existing normalization behavior stable', () => {
    expect(normalizeText('ABC\u00A0001')).toBe('ABC 001');
    expect(cleanTitleForMatch('ABC-001 2024: Title')).toBe('abc-001 title');
    expect(normalizeLookupKey('ABC001')).toBe('ABC-001');
    expect(codesOverlap(extractCode('ABC-001'), extractCode('ABC001'))).toBe(true);
    expect(codesOverlap(extractCode('ABC-001'), extractCode('XYZ-001'))).toBe(false);
  });

  it('skips the O(n) contains fallback when the clean index exceeds the scan size limit', () => {
    const cache = createCache();
    cache.cleanIndex.set('some-other-movie-title-with-code-xyz', { id: '1', name: 'XYZ-999', year: 2024, type: 'Movie' });
    cache.cleanIndex.set('super another-title extra words', { id: '2', name: 'AAA-001', year: 2024, type: 'Movie' });

    // 覆盖小阈值：索引规模超过 containsScanMaxSize 时，弱匹配（contains/code_contains）不再触发
    expect(checkMovieExists(cache, 'ABC-123', { containsScanMaxSize: 1 })).toEqual({
      exists: false,
      needRefresh: false
    });

    // 阈值足够大时，contains 兜底仍按原行为工作（查询词被索引 key 包含，但非完全相等）
    expect(checkMovieExists(cache, 'another-title', { containsScanMaxSize: 100 })).toMatchObject({
      exists: true,
      matchType: 'contains'
    });

    // forceContainsScan 强制执行 contains 兜底（大库异步复查队列使用），即使超过规模上限也能命中
    expect(checkMovieExists(cache, 'another-title', { containsScanMaxSize: 1, forceContainsScan: true })).toMatchObject({
      exists: true,
      matchType: 'contains'
    });
  });
});
