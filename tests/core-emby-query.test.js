import { describe, expect, it } from 'vitest';

import {
  EMBY_ITEMS_PAGE_SIZE,
  buildItemsUrl,
  buildSearchItemsUrl
} from '../src/core/emby-query.js';

describe('core Emby query module', () => {
  it('builds Items URL without ParentId when no library id is provided', () => {
    const url = buildItemsUrl('http://emby.local:8096', 'user-a', 'key', 'Movie', 0, null);
    const parsed = new URL(url);

    expect(parsed.pathname).toBe('/Users/user-a/Items');
    expect(parsed.searchParams.get('ParentId')).toBeNull();
    expect(parsed.searchParams.get('IncludeItemTypes')).toBe('Movie');
    expect(parsed.searchParams.get('Fields')).toBe('Name,OriginalTitle,ProductionYear');
    expect(parsed.searchParams.get('Recursive')).toBe('true');
    expect(parsed.searchParams.get('EnableTotalRecordCount')).toBe('true');
    expect(parsed.searchParams.get('Limit')).toBe(String(EMBY_ITEMS_PAGE_SIZE));
  });

  it('builds Items URL with ParentId when a library id is provided', () => {
    const url = buildItemsUrl('http://emby.local:8096', 'user-a', 'key', 'Movie', 300, 'lib-a');
    const parsed = new URL(url);

    expect(parsed.searchParams.get('ParentId')).toBe('lib-a');
    expect(parsed.searchParams.get('StartIndex')).toBe('300');
  });

  it('builds SearchTerm URL with optional ParentId scope', () => {
    const url = buildSearchItemsUrl('http://emby.local:8096', 'user-a', 'key', 'ABC-123', 'lib-a');
    const parsed = new URL(url);

    expect(parsed.pathname).toBe('/Users/user-a/Items');
    expect(parsed.searchParams.get('searchTerm')).toBe('ABC-123');
    expect(parsed.searchParams.get('IncludeItemTypes')).toBe('Movie,Series');
    expect(parsed.searchParams.get('Fields')).toBe('Name,OriginalTitle,ProductionYear');
    expect(parsed.searchParams.get('Recursive')).toBe('true');
    expect(parsed.searchParams.get('Limit')).toBe('10');
    expect(parsed.searchParams.get('ParentId')).toBe('lib-a');
  });
});
