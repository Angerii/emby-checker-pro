import { describe, expect, it, vi } from 'vitest';

import {
  indexEmbyItems,
  indexEmbyItemsChunked
} from '../src/core/indexer.js';

function createIndexes() {
  return {
    exactIndex: new Map(),
    cleanIndex: new Map(),
    codeIndex: new Map()
  };
}

describe('core indexer module', () => {
  it('indexes Emby item titles into exact, clean, and code maps', () => {
    const indexes = createIndexes();

    indexEmbyItems([{
      Id: 'item-a',
      Name: 'ABC-123 Title',
      OriginalTitle: 'ABC123 Original',
      ProductionYear: 2024,
      Type: 'Movie'
    }], indexes.exactIndex, indexes.cleanIndex, indexes.codeIndex);

    expect(indexes.exactIndex.get('abc-123 title')).toMatchObject({
      id: 'item-a',
      name: 'ABC-123 Title'
    });
    expect(indexes.cleanIndex.get('abc-123 title')).toMatchObject({
      id: 'item-a'
    });
    expect(indexes.codeIndex.get('ABC123')[0]).toMatchObject({
      id: 'item-a'
    });
  });

  it('chunks large indexing work and yields between chunks', async () => {
    const indexes = createIndexes();
    const yieldControl = vi.fn(() => Promise.resolve());
    const items = Array.from({ length: 5 }, (_, index) => ({
      Id: `item-${index}`,
      Name: `ABC-${index + 1} Title`,
      OriginalTitle: '',
      ProductionYear: 2024,
      Type: 'Movie'
    }));

    await indexEmbyItemsChunked(items, indexes.exactIndex, indexes.cleanIndex, indexes.codeIndex, {
      chunkSize: 2,
      yieldControl
    });

    expect(yieldControl).toHaveBeenCalledTimes(2);
    expect(indexes.exactIndex.size).toBe(5);
    expect(indexes.codeIndex.get('ABC005')[0]).toMatchObject({
      id: 'item-4'
    });
  });
});
