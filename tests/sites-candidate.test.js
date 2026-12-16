import { describe, expect, it } from 'vitest';

import {
  getCandidateTextSources,
  getDefaultLookupText,
  getJavDbPanelCodeValue,
  getLookupResultAction,
  getInsertTarget,
  isInternalElement,
  getJavBusElementType,
  getJavBusLookupTitle,
  getJavDbLookupTitle,
  getJavDbLookupText,
  shouldKeepJavDbRootElement,
  getSehuatangElementType,
  getSehuatangLookupTitle,
  addJavDbRootIfEligible,
  shouldKeepJavDbRootCandidate,
  shouldPushJavDbRoot,
  shouldSkipElement
} from '../src/sites/candidate.js';

function createElement({
  tagName = 'div',
  textContent = '',
  attributes = {},
  closestResult = null,
  dataset = {},
  nodeType = 1,
  parentElement = null,
  querySelectorResult = null,
  matchesResult = false
} = {}) {
  return {
    nodeType,
    tagName,
    textContent,
    dataset,
    getAttribute(name) {
      return attributes[name] || '';
    },
    closest() {
      return closestResult;
    },
    parentElement,
    querySelector() {
      return querySelectorResult;
    },
    matches() {
      return matchesResult;
    }
  };
}

function createPanelBlock({ labelText, valueText }) {
  return {
    querySelector(selector) {
      if (selector === 'strong, .label') {
        return { textContent: labelText };
      }
      if (selector === '.value') {
        return { textContent: valueText };
      }
      return null;
    }
  };
}

describe('site candidate helpers', () => {
  it('reads candidate text sources from visible text and clipboard text', () => {
    expect(getCandidateTextSources(createElement({
      textContent: ' ABC-001 title ',
      attributes: {
        'data-clipboard-text': ' ABC-002 '
      }
    }))).toEqual({
      textContent: 'ABC-001 title',
      clipboardText: ' ABC-002 '
    });

    expect(getCandidateTextSources(null)).toEqual({
      textContent: '',
      clipboardText: ''
    });
  });

  it('prefers clipboard text when it contains a code', () => {
    const element = createElement({
      textContent: 'fallback ABC-002',
      attributes: {
        'data-clipboard-text': ' ABC-001 '
      }
    });

    expect(getDefaultLookupText(element)).toBe('ABC-001');
  });

  it('falls back to visible text when clipboard text has no code', () => {
    const element = createElement({
      textContent: ' ABC-002 title ',
      attributes: {
        'data-clipboard-text': 'copy me'
      }
    });

    expect(getDefaultLookupText(element)).toBe('ABC-002 title');
  });

  it('infers JavBus and Sehuatang element types like the current scanners', () => {
    expect(getJavBusElementType(createElement({ tagName: 'date' }))).toBe('javbus-date');
    expect(getJavBusElementType(createElement({ tagName: 'span' }))).toBe('javbus-xpath');
    expect(getJavBusElementType(createElement({ tagName: 'savdiv', matchesResult: true }))).toBe('javbus-av-id');
    expect(getSehuatangElementType(createElement({ matchesResult: true }))).toBe('sehuatang-thread-subject');
    expect(getSehuatangElementType(createElement({ matchesResult: false }))).toBe('sehuatang-title-link');
  });

  it('extracts JavBus av-id lookups from data-av attribute or text, and skips plain dates', () => {
    const savIdWithAttr = createElement({
      tagName: 'savdiv',
      textContent: 'VENX-377',
      attributes: { 'data-av': 'VENX-377' },
      matchesResult: true
    });
    expect(getJavBusLookupTitle(savIdWithAttr)).toBe('VENX-377');

    const dateElement = createElement({ tagName: 'date', textContent: '2024-01-05' });
    expect(getJavBusLookupTitle(dateElement)).toBeNull();

    const titleElement = createElement({ tagName: 'div', textContent: 'ABC-123 影片标题' });
    expect(getJavBusLookupTitle(titleElement)).toBe('ABC-123 影片标题');
  });

  it('uses JavDB panel value when label identifies a code field', () => {
    const element = createElement({
      textContent: 'fallback text',
      closestResult: createPanelBlock({
        labelText: '番号识别码',
        valueText: ' ABC-123 '
      })
    });

    expect(getJavDbLookupText(element)).toBe('ABC-123');
    expect(getJavDbLookupTitle(element)).toBe('ABC-123');
  });

  it('normalizes JavDB code-like text and Sehuatang leading codes', () => {
    expect(getJavDbLookupTitle(createElement({
      textContent: 'ABC001 some title'
    }))).toBe('ABC-001');

    expect(getSehuatangLookupTitle(createElement({
      textContent: 'ABC-001 some thread title'
    }))).toBe('ABC-001');

    expect(getSehuatangLookupTitle(createElement({
      textContent: 'no code here'
    }))).toBeNull();
  });

  it('extracts JavDB panel code values only from code-like label fields', () => {
    const codePanelBlock = createPanelBlock({
      labelText: '番号识别码',
      valueText: ' ABC-123 '
    });
    const plainPanelBlock = createPanelBlock({
      labelText: '发行日期',
      valueText: ' ABC-999 '
    });

    expect(getJavDbPanelCodeValue(codePanelBlock)).toBe('ABC-123');
    expect(getJavDbPanelCodeValue(plainPanelBlock)).toBe('');
    expect(getJavDbPanelCodeValue(null)).toBe('');
  });

  it('finds badge insert targets without changing existing placement rules', () => {
    const itemTag = createElement({ textContent: 'item tag' });
    const photoInfo = createElement({ querySelectorResult: itemTag });
    const dateElement = createElement({
      tagName: 'date',
      closestResult: photoInfo
    });

    const titleParent = createElement({
      tagName: 'h2',
      matchesResult: true
    });
    const titleChild = createElement({
      tagName: 'a',
      parentElement: titleParent
    });

    expect(getInsertTarget(dateElement)).toBe(itemTag);
    expect(getInsertTarget(titleChild)).toBe(titleParent);
    expect(getInsertTarget(createElement({ tagName: 'span' }))).toBeNull();
  });

  it('falls back to visible text when JavDB panel label is not code-like', () => {
    const element = createElement({
      textContent: ' ABC-777 fallback title ',
      closestResult: createPanelBlock({
        labelText: '发行日期',
        valueText: ' ABC-999 '
      })
    });

    expect(getJavDbLookupText(element)).toBe('ABC-777 fallback title');
    expect(getJavDbLookupTitle(element)).toBe('ABC-777');
  });

  it('detects internal elements and skipped lookup states', () => {
    expect(isInternalElement(createElement({
      closestResult: createElement({ textContent: 'panel' })
    }))).toBe(true);
    expect(isInternalElement(createElement({
      closestResult: null
    }))).toBe(false);
    expect(isInternalElement(null)).toBe(false);
    expect(isInternalElement(createElement({
      nodeType: 3,
      closestResult: createElement({ textContent: 'text' })
    }))).toBe(false);

    expect(shouldSkipElement(createElement({
      dataset: { embyChecked: 'exists' }
    }))).toBe(true);
    expect(shouldSkipElement(createElement({
      dataset: { embyChecked: 'not-exists' }
    }))).toBe(true);
    expect(shouldSkipElement(createElement({
      dataset: { embyChecked: 'failed' }
    }))).toBe(true);
    expect(shouldSkipElement(createElement({
      dataset: { embyChecked: 'pending' }
    }))).toBe(false);
    expect(shouldSkipElement(createElement({
      dataset: { embyChecked: 'refresh-pending' }
    }))).toBe(false);
    expect(shouldSkipElement(createElement({
      dataset: {}
    }))).toBe(false);
    expect(shouldSkipElement(null)).toBe(false);
  });

  it('maps lookup results to the same action branches used by applyLookupResult', () => {
    expect(getLookupResultAction({
      exists: true,
      needRefresh: true,
      detectionFailed: true
    })).toBe('exists');

    expect(getLookupResultAction({
      exists: false,
      needRefresh: true,
      detectionFailed: true
    })).toBe('refresh-pending');

    expect(getLookupResultAction({
      exists: false,
      detectionPending: true,
      needRefresh: false,
      detectionFailed: false
    })).toBe('pending');

    expect(getLookupResultAction({
      exists: false,
      needRefresh: false,
      detectionFailed: true
    })).toBe('failed');

    expect(getLookupResultAction({
      exists: false,
      needRefresh: false,
      detectionFailed: false
    })).toBe('missing');
  });

  it('keeps JavDB root candidates only when text or clipboard contains a code', () => {
    expect(shouldKeepJavDbRootElement(createElement({
      textContent: 'plain title',
      attributes: {
        'data-clipboard-text': 'ABC-002'
      }
    }))).toBe(true);

    expect(shouldKeepJavDbRootElement(createElement({
      textContent: 'plain title',
      attributes: {
        'data-clipboard-text': 'copy only'
      }
    }))).toBe(false);

    expect(shouldKeepJavDbRootCandidate({
      textContent: 'ABC-001 title',
      clipboardText: ''
    })).toBe(true);

    expect(shouldKeepJavDbRootCandidate({
      textContent: 'plain title',
      clipboardText: 'ABC-002'
    })).toBe(true);

    expect(shouldKeepJavDbRootCandidate({
      textContent: 'plain title',
      clipboardText: 'copy only'
    })).toBe(false);

    expect(shouldKeepJavDbRootCandidate({
      textContent: '',
      clipboardText: ''
    })).toBe(false);
  });

  it('pushes JavDB roots only when element is present, unseen, and external', () => {
    const element = createElement({ textContent: 'ABC-001' });
    const seen = new Set([element]);

    expect(shouldPushJavDbRoot({
      element: null,
      seen,
      isInternal: false
    })).toBe(false);

    expect(shouldPushJavDbRoot({
      element,
      seen,
      isInternal: false
    })).toBe(false);

    expect(shouldPushJavDbRoot({
      element: createElement({ textContent: 'ABC-002' }),
      seen: new Set(),
      isInternal: true
    })).toBe(false);

    expect(shouldPushJavDbRoot({
      element: createElement({ textContent: 'ABC-003' }),
      seen: new Set(),
      isInternal: false
    })).toBe(true);
  });

  it('adds JavDB roots only when eligible and preserves insertion order', () => {
    const first = createElement({ textContent: 'ABC-001' });
    const second = createElement({ textContent: 'ABC-002' });
    const roots = [];
    const seen = new Set();

    expect(addJavDbRootIfEligible({
      element: first,
      seen,
      roots,
      isInternal: false
    })).toBe(true);
    expect(Array.from(seen)).toEqual([first]);
    expect(roots).toEqual([first]);

    expect(addJavDbRootIfEligible({
      element: first,
      seen,
      roots,
      isInternal: false
    })).toBe(false);
    expect(Array.from(seen)).toEqual([first]);
    expect(roots).toEqual([first]);

    expect(addJavDbRootIfEligible({
      element: second,
      seen,
      roots,
      isInternal: false
    })).toBe(true);
    expect(Array.from(seen)).toEqual([first, second]);
    expect(roots).toEqual([first, second]);
  });
});
