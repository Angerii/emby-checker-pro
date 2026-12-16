export const EMBY_ITEMS_PAGE_SIZE = 300;

export function buildItemsUrl(serverUrl, userId, apiKey, itemType, startIndex, libraryId) {
  const params = new URLSearchParams({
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

export function buildSearchItemsUrl(serverUrl, userId, apiKey, searchTerm, libraryId) {
  const params = new URLSearchParams({
    searchTerm: searchTerm,
    IncludeItemTypes: 'Movie,Series',
    Fields: 'Name,OriginalTitle,ProductionYear',
    Recursive: 'true',
    Limit: '10'
  });

  if (libraryId) {
    params.set('ParentId', libraryId);
  }

  return `${serverUrl}/Users/${encodeURIComponent(userId)}/Items?${params.toString()}`;
}
