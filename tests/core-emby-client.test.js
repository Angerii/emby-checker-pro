import { describe, expect, it, vi } from 'vitest';

import { createEmbyClientCore } from '../src/core/emby-client.js';

function getUrlSummary(url) {
  const parsed = new URL(url);
  return {
    pathname: parsed.pathname,
    itemType: parsed.searchParams.get('IncludeItemTypes'),
    parentId: parsed.searchParams.get('ParentId'),
    startIndex: Number(parsed.searchParams.get('StartIndex') || 0),
    searchTerm: parsed.searchParams.get('searchTerm')
  };
}

describe('core Emby client module', () => {
  it('fetches system info and paginates Movie/Series items inside each configured library', async () => {
    const calls = [];
    const receivedItems = [];
    const progress = [];
    const requestJson = vi.fn(async (url, options = {}) => {
      calls.push({ summary: getUrlSummary(url), options });
      const summary = getUrlSummary(url);

      if (summary.pathname === '/System/Info') {
        return { Id: 'server-a' };
      }

      if (summary.itemType === 'Movie' && summary.parentId === 'lib-a') {
        return {
          Items: summary.startIndex === 0 ? [{ Id: 'm1' }, { Id: 'm2' }] : [],
          TotalRecordCount: 2
        };
      }

      return {
        Items: [{ Id: `${summary.itemType}-${summary.parentId}` }],
        TotalRecordCount: 1
      };
    });
    const client = createEmbyClientCore({ requestJson });

    const result = await client.fetchLibraryItems({
      serverUrl: 'http://emby.local:8096',
      apiKey: 'key',
      userId: 'user-a',
      libraryIds: ['lib-a', 'lib-b'],
      onItems: (items, itemType) => receivedItems.push({ itemType, items }),
      onProgress: (event) => progress.push(event)
    });

    expect(result).toEqual({ serverId: 'server-a', count: 5 });
    expect(requestJson.mock.calls[0][0]).toBe('http://emby.local:8096/System/Info');
    expect(requestJson.mock.calls[0][1]).toEqual({
      apiKey: 'key', timeout: 15000,
      retryDelays: [800]
    });
    expect(calls.map((call) => [
      call.summary.itemType,
      call.summary.parentId,
      call.summary.startIndex
    ])).toEqual([
      [null, null, 0],
      ['Movie', 'lib-a', 0],
      ['Movie', 'lib-b', 0],
      ['Series', 'lib-a', 0],
      ['Series', 'lib-b', 0]
    ]);
    expect(receivedItems.map((entry) => [entry.itemType, entry.items.length])).toEqual([
      ['Movie', 2],
      ['Movie', 1],
      ['Series', 1],
      ['Series', 1]
    ]);
    expect(progress[0]).toEqual({ phase: 'system' });
    expect(progress).toContainEqual({
      phase: 'done',
      itemType: 'Movie',
      libraryId: 'lib-a',
      loaded: 2,
      total: 2
    });
  });

  it('keeps full-library behavior when no library ids are configured', async () => {
    const itemRequests = [];
    const requestJson = vi.fn(async (url) => {
      const summary = getUrlSummary(url);
      if (summary.pathname === '/System/Info') {
        return { Id: 'server-a' };
      }
      itemRequests.push(summary);
      return {
        Items: [],
        TotalRecordCount: 0
      };
    });
    const client = createEmbyClientCore({ requestJson });

    await client.fetchLibraryItems({
      serverUrl: 'http://emby.local:8096',
      apiKey: 'key',
      userId: 'user-a',
      libraryIds: ''
    });

    expect(itemRequests.map((summary) => [summary.itemType, summary.parentId])).toEqual([
      ['Movie', null],
      ['Series', null]
    ]);
  });

  it('searches libraries in order and returns the first non-empty result', async () => {
    const searchedParentIds = [];
    const requestJson = vi.fn(async (url, options = {}) => {
      const summary = getUrlSummary(url);
      searchedParentIds.push(summary.parentId);
      expect(summary.searchTerm).toBe('ABC-123');
      expect(options).toEqual({ apiKey: 'key', timeout: 15000 });

      if (summary.parentId === 'lib-b') {
        return { Items: [{ Id: 'hit' }] };
      }

      return { Items: [] };
    });
    const client = createEmbyClientCore({ requestJson });

    await expect(client.searchItemByTitle({
      serverUrl: 'http://emby.local:8096',
      apiKey: 'key',
      userId: 'user-a',
      libraryIds: ['lib-a', 'lib-b', 'lib-c'],
      searchTerm: 'ABC-123'
    })).resolves.toEqual([{ Id: 'hit' }]);

    expect(searchedParentIds).toEqual(['lib-a', 'lib-b']);
  });

  it('batches page items before handing them back to expensive UI consumers', async () => {
    const requestJson = vi.fn(async (url) => {
      const summary = getUrlSummary(url);
      if (summary.pathname === '/System/Info') {
        return { Id: 'server-a' };
      }

      if (summary.itemType === 'Movie' && summary.startIndex === 0) {
        return {
          Items: Array.from({ length: 300 }, (_, index) => ({ Id: `m-${index}` })),
          TotalRecordCount: 301
        };
      }

      if (summary.itemType === 'Movie' && summary.startIndex === 300) {
        return {
          Items: [{ Id: 'm-300' }],
          TotalRecordCount: 301
        };
      }

      return {
        Items: [],
        TotalRecordCount: 0
      };
    });

    const onItems = vi.fn();
    const client = createEmbyClientCore({ requestJson });

    await client.fetchLibraryItems({
      serverUrl: 'http://emby.local:8096',
      apiKey: 'key',
      userId: 'user-a',
      libraryIds: ['lib-a'],
      onItems
    });

    expect(onItems).toHaveBeenCalledTimes(2);
    expect(onItems.mock.calls[0][0]).toHaveLength(300);
    expect(onItems.mock.calls[1][0]).toHaveLength(1);
  });

  it('awaits async onItems handlers before continuing pagination', async () => {
    const visitedStartIndexes = [];
    const requestJson = vi.fn(async (url) => {
      const summary = getUrlSummary(url);
      if (summary.pathname === '/System/Info') {
        return { Id: 'server-a' };
      }

      visitedStartIndexes.push(summary.startIndex);
      if (summary.startIndex === 0) {
        return {
          Items: Array.from({ length: 300 }, (_, index) => ({ Id: `m-${index}` })),
          TotalRecordCount: 301
        };
      }

      return {
        Items: [{ Id: 'm-300' }],
        TotalRecordCount: 301
      };
    });

    const checkpoints = [];
    const client = createEmbyClientCore({ requestJson });

    await client.fetchItemsByType('http://emby.local:8096', 'user-a', 'key', 'Movie', 'lib-a', {
      onItems: async (items) => {
        checkpoints.push(`start:${items.length}`);
        await Promise.resolve();
        checkpoints.push(`done:${items.length}`);
      }
    });

    expect(visitedStartIndexes).toEqual([0, 300]);
    expect(checkpoints).toEqual([
      'start:300',
      'done:300',
      'start:1',
      'done:1'
    ]);
  });
});
