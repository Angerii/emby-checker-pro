import {
  extractCode,
  extractLeadingCode
} from '../core/matcher.js';

export const INTERNAL_ELEMENT_SELECTOR = '.ec-panel, .ec-badge, .ec-toast, .ec-toast-container, .ec-reopen-btn';
export const JAVDB_CODE_FIELD_PATTERN = /(id|番号识别码|code|uid)/i;

export function getCandidateTextSources(element) {
  return {
    textContent: element?.textContent ? element.textContent.trim() : '',
    clipboardText: element?.getAttribute ? element.getAttribute('data-clipboard-text') : ''
  };
}

export function getDefaultLookupText(element) {
  const { textContent, clipboardText } = getCandidateTextSources(element);
  if (clipboardText && extractCode(clipboardText)) {
    return clipboardText.trim();
  }

  return textContent;
}

export function getJavDbPanelCodeValue(panelBlock) {
  if (!panelBlock?.querySelector) {
    return '';
  }

  const label = panelBlock.querySelector('strong, .label');
  const value = panelBlock.querySelector('.value');
  const labelText = label?.textContent ? label.textContent.trim().toLowerCase() : '';
  if (value && JAVDB_CODE_FIELD_PATTERN.test(labelText)) {
    return value.textContent.trim();
  }

  return '';
}

export function getJavDbLookupText(element) {
  const { textContent, clipboardText } = getCandidateTextSources(element);
  if (clipboardText && extractCode(clipboardText)) {
    return clipboardText.trim();
  }

  const panelCodeValue = getJavDbPanelCodeValue(
    element?.closest ? element.closest('.panel-block, .first-block') : null
  );
  if (panelCodeValue) {
    return panelCodeValue;
  }

  return textContent;
}

export function getJavDbLookupTitle(element) {
  const rawText = getJavDbLookupText(element);
  if (!rawText) {
    return null;
  }

  const code = extractCode(rawText);
  return code ? code.full : rawText;
}

export function getJavBusElementType(element) {
  if (element?.tagName && element.tagName.toLowerCase() === 'date') {
    return 'javbus-date';
  }
  if (element?.matches && element.matches('savdiv.sav-id, .sav-id')) {
    return 'javbus-av-id';
  }
  return 'javbus-xpath';
}

export function getJavBusLookupTitle(element) {
  if (!element) {
    return null;
  }

  // JavBus 新版：sav-id 元素的 data-av 属性或文本即番号
  if (element.matches && element.matches('savdiv.sav-id, .sav-id')) {
    const avValue = element.getAttribute('data-av');
    if (avValue && avValue.trim()) {
      return avValue.trim();
    }
    const text = element.textContent ? element.textContent.trim() : '';
    return text || null;
  }

  const text = getDefaultLookupText(element) || '';
  // date 元素显示发布日期（如 2024-01-05），不是影片标题，跳过避免误报未入库
  if (/^\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?$/.test(text)) {
    return null;
  }
  return text || null;
}

export function getSehuatangElementType(element, threadSubjectSelector = null) {
  if (element?.matches && element.matches(threadSubjectSelector)) {
    return 'sehuatang-thread-subject';
  }
  return 'sehuatang-title-link';
}

export function getSehuatangLookupTitle(element) {
  const rawText = getDefaultLookupText(element);
  return rawText ? extractLeadingCode(rawText) : null;
}

export function getInsertTarget(element) {
  if (element?.tagName?.toLowerCase() === 'date') {
    const photoInfo = element.closest ? element.closest('.photo-info') : null;
    if (photoInfo) {
      return photoInfo.querySelector('.item-tag');
    }
  }

  if (element?.parentElement && element.parentElement.matches('h2.title')) {
    return element.parentElement;
  }

  return null;
}

export function isInternalElement(element, elementNodeType = 1) {
  if (!element || element.nodeType !== elementNodeType) {
    return false;
  }

  return Boolean(element.closest?.(INTERNAL_ELEMENT_SELECTOR));
}

export function shouldSkipElement(element) {
  const status = element?.dataset?.embyChecked;
  return Boolean(status && status !== 'refresh-pending' && status !== 'pending');
}

export function getLookupResultAction(result) {
  if (result?.exists) {
    return 'exists';
  }
  if (result?.detectionPending) {
    return 'pending';
  }
  if (result?.needRefresh) {
    return 'refresh-pending';
  }
  if (result?.detectionFailed) {
    return 'failed';
  }
  return 'missing';
}

export function shouldKeepJavDbRootCandidate({ textContent = '', clipboardText = '' } = {}) {
  return Boolean(extractCode(clipboardText || textContent));
}

export function shouldKeepJavDbRootElement(element) {
  const { textContent, clipboardText } = getCandidateTextSources(element);
  return shouldKeepJavDbRootCandidate({ textContent, clipboardText });
}

export function shouldPushJavDbRoot({ element, seen, isInternal = false } = {}) {
  return Boolean(element && !seen?.has(element) && !isInternal);
}

export function addJavDbRootIfEligible({ element, seen, roots, isInternal = false } = {}) {
  if (!shouldPushJavDbRoot({ element, seen, isInternal })) {
    return false;
  }

  seen.add(element);
  roots.push(element);
  return true;
}
