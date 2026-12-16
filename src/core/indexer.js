import {
  addCodeIndexEntries,
  cleanTitleForMatch,
  extractCode,
  normalizeText
} from './matcher.js';

export function indexEmbyItems(items, exactIndex, cleanIndex, codeIndex) {
  items.forEach((item) => {
    const itemInfo = {
      id: item.Id,
      name: item.Name,
      year: item.ProductionYear,
      type: item.Type
    };

    [item.Name, item.OriginalTitle].filter(Boolean).forEach((title) => {
      const normalizedTitle = normalizeText(title).toLowerCase();
      if (normalizedTitle && !exactIndex.has(normalizedTitle)) {
        exactIndex.set(normalizedTitle, itemInfo);
      }

      const cleanedTitle = cleanTitleForMatch(title);
      if (cleanedTitle && !cleanIndex.has(cleanedTitle)) {
        cleanIndex.set(cleanedTitle, itemInfo);
      }

      const code = extractCode(title);
      addCodeIndexEntries(codeIndex, code, itemInfo);
    });
  });
}

export async function indexEmbyItemsChunked(items, exactIndex, cleanIndex, codeIndex, options = {}) {
  const chunkSize = Math.max(1, Number(options.chunkSize) || 200);
  const yieldControl = typeof options.yieldControl === 'function'
    ? options.yieldControl
    : () => new Promise((resolve) => setTimeout(resolve, 0));

  for (let index = 0; index < items.length; index += chunkSize) {
    indexEmbyItems(items.slice(index, index + chunkSize), exactIndex, cleanIndex, codeIndex);
    if (index + chunkSize < items.length) {
      await yieldControl();
    }
  }
}
