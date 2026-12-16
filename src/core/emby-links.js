import { normalizeServerUrl } from './settings.js';

export function buildEmbyDirectLink({ serverUrl, itemId, serverId }) {
  if (!itemId || !serverId) {
    return null;
  }

  const normalizedServerUrl = normalizeServerUrl(serverUrl);
  return `${normalizedServerUrl}/web/index.html#!/item?id=${encodeURIComponent(itemId)}&serverId=${encodeURIComponent(serverId)}`;
}

export function buildEmbySearchLink({ serverUrl, query }) {
  if (!query) {
    return null;
  }

  const normalizedServerUrl = normalizeServerUrl(serverUrl);
  return `${normalizedServerUrl}/web/search.html?searchtext=${encodeURIComponent(query)}`;
}
