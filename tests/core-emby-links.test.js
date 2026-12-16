import { describe, expect, it } from 'vitest';

import {
  buildEmbyDirectLink,
  buildEmbySearchLink
} from '../src/core/emby-links.js';

describe('core Emby link helpers', () => {
  it('builds direct Emby item links with normalized server URL and encoded ids', () => {
    expect(buildEmbyDirectLink({
      serverUrl: 'emby.local:8096/',
      itemId: 'item id/1',
      serverId: 'server id/2'
    })).toBe('http://emby.local:8096/web/index.html#!/item?id=item%20id%2F1&serverId=server%20id%2F2');
  });

  it('returns null for direct links when item or server id is missing', () => {
    expect(buildEmbyDirectLink({
      serverUrl: 'http://emby.local:8096',
      itemId: '',
      serverId: 'server-a'
    })).toBeNull();
    expect(buildEmbyDirectLink({
      serverUrl: 'http://emby.local:8096',
      itemId: 'item-a',
      serverId: ''
    })).toBeNull();
  });

  it('builds Emby search links with normalized server URL and encoded query', () => {
    expect(buildEmbySearchLink({
      serverUrl: 'http://emby.local:8096/',
      query: 'ABC 001/字幕'
    })).toBe('http://emby.local:8096/web/search.html?searchtext=ABC%20001%2F%E5%AD%97%E5%B9%95');
  });

  it('returns null for empty search queries', () => {
    expect(buildEmbySearchLink({
      serverUrl: 'http://emby.local:8096',
      query: ''
    })).toBeNull();
  });
});
