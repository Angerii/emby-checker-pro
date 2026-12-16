import {
  buildItemsUrl,
  buildSearchItemsUrl
} from './emby-query.js';
import { normalizeLibraryIds } from './settings.js';

export const EMBY_ITEM_TYPES = ['Movie', 'Series'];
export const EMBY_SYSTEM_INFO_TIMEOUT_MS = 15000;

export function createEmbyClientCore(options) {
  const { requestJson } = options || {};
  if (typeof requestJson !== 'function') {
    throw new Error('requestJson is required');
  }

  async function fetchLibraryItems({ serverUrl, apiKey, userId, libraryIds, onProgress, onItems }) {
    onProgress?.({ phase: 'system' });
    const systemInfoData = await requestJson(`${serverUrl}/System/Info`, {
      apiKey, timeout: EMBY_SYSTEM_INFO_TIMEOUT_MS,
      retryDelays: [800]
    });

    if (!systemInfoData?.Id) throw new Error('无法验证 Emby 服务器身份');
    let count = 0;
    const scopedLibraryIds = normalizeLibraryIds(libraryIds);
    const libraryScopes = scopedLibraryIds.length ? scopedLibraryIds : [null];
    for (const itemType of EMBY_ITEM_TYPES) {
      for (const libraryId of libraryScopes) {
        count += await fetchItemsByType(serverUrl, userId, apiKey, itemType, libraryId, {
          onProgress,
          onItems
        });
      }
    }

    return {
      serverId: systemInfoData.Id,
      count
    };
  }

  async function fetchItemsByType(serverUrl, userId, apiKey, itemType, libraryId, callbacks = {}) {
    const { onProgress, onItems } = callbacks;
    let loaded = 0;
    let startIndex = 0;
    let totalRecordCount = null;
    onProgress?.({ phase: 'start', itemType, libraryId, loaded: 0, total: null });

    const seen = new Set();
    while (true) {
      const data = await requestJson(buildItemsUrl(serverUrl, userId, apiKey, itemType, startIndex, libraryId), { apiKey });
      if (!Array.isArray(data?.Items)) throw new Error('无效的分页响应');
      const pageItems = data.Items;
      for (const item of pageItems) {
        if (!item?.Id || seen.has(item.Id)) throw new Error('分页数据重复或缺少条目 ID');
        seen.add(item.Id);
      }
      loaded += pageItems.length;
      if (pageItems.length) {
        await onItems?.(pageItems, itemType);
      }

      if (data.TotalRecordCount != null) {
        const reportedTotal = Number(data.TotalRecordCount);
        if (!Number.isSafeInteger(reportedTotal) || reportedTotal < loaded ||
            (totalRecordCount !== null && reportedTotal !== totalRecordCount)) {
          throw new Error('刷新期间媒体库发生变化，请重试');
        }
        totalRecordCount = reportedTotal;
      }
      if (totalRecordCount !== null && loaded > totalRecordCount) throw new Error('分页条目数超过总数');

      onProgress?.({
        phase: 'page',
        itemType,
        libraryId,
        loaded,
        total: totalRecordCount
      });

      if (!pageItems.length) {
        if (loaded < totalRecordCount) throw new Error('分页提前结束，保留旧索引');
        break;
      }

      startIndex += pageItems.length;
      // A server-side page cap can make every page short. Without a total, wait for an empty page.
      if (startIndex === totalRecordCount) break;
    }

    onProgress?.({
      phase: 'done',
      itemType,
      libraryId,
      loaded,
      total: totalRecordCount
    });

    return loaded;
  }

  async function searchItemByTitle({ serverUrl, apiKey, userId, libraryIds, searchTerm }) {
    const scopedLibraryIds = normalizeLibraryIds(libraryIds);
    const libraryScopes = scopedLibraryIds.length ? scopedLibraryIds : [null];

    for (const libraryId of libraryScopes) {
      const data = await requestJson(
        buildSearchItemsUrl(serverUrl, userId, apiKey, searchTerm, libraryId),
        { apiKey, timeout: 15000 }
      );
      const items = Array.isArray(data.Items) ? data.Items : [];
      if (items.length) {
        return items;
      }
    }

    return [];
  }

  return {
    fetchItemsByType,
    fetchLibraryItems,
    searchItemByTitle
  };
}
