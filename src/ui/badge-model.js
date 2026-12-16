export const MATCH_TYPE_LABELS = {
  exact: '标题完全匹配',
  clean: '标题清洗后匹配',
  contains: '标题包含匹配',
  code_exact: '番号精确匹配',
  code_normalized: '番号归一化匹配',
  code_contains: '番号一致且标题包含匹配'
};

export function getMatchTypeLabel(matchType) {
  return MATCH_TYPE_LABELS[matchType] || matchType || '';
}

export function buildExistsBadgeTitle({ item, matchType } = {}) {
  const matchLabel = getMatchTypeLabel(matchType);
  return `${item.name}${item.year ? ` (${item.year})` : ''}${matchLabel ? `\n匹配方式：${matchLabel}` : ''}\n点击在 Emby 中查看`;
}

export function buildExistsBadgeModel(item, matchType) {
  return {
    variant: 'exists',
    icon: '\u2714',
    text: '已入库',
    title: buildExistsBadgeTitle({ item, matchType }),
    clickable: true
  };
}

export function buildMissingBadgeModel(searchQuery) {
  return {
    variant: 'missing',
    icon: '\u2717',
    text: '未入库',
    title: buildMissingBadgeTitle(searchQuery),
    clickable: Boolean(searchQuery)
  };
}

export function buildMissingBadgeTitle(searchQuery) {
  return searchQuery
    ? `Emby 库中不存在\n点击打开 Emby 搜索\n右键复制番号：${searchQuery}`
    : 'Emby 库中不存在';
}

export function getMissingBadgeCopyTitle(copied, searchQuery) {
  return copied
    ? `已复制番号：${searchQuery}\n点击打开 Emby 搜索`
    : `复制失败，请手动复制：${searchQuery}`;
}

export function buildMissingBadgeCopyToastMessage(copied, searchQuery) {
  return copied ? `已复制番号：${searchQuery}` : `复制失败：${searchQuery}`;
}

export function getMissingBadgeCopyToastType(copied) {
  return copied ? 'success' : 'error';
}

export function buildMissingBadgeCopyFeedback(copied, searchQuery) {
  return {
    title: getMissingBadgeCopyTitle(copied, searchQuery),
    toastMessage: buildMissingBadgeCopyToastMessage(copied, searchQuery),
    toastType: getMissingBadgeCopyToastType(copied)
  };
}

export function buildFailedBadgeTitle(errorMessage) {
  return errorMessage || 'Emby 暂时不可用';
}

export function buildFailedBadgeModel(errorMessage) {
  return {
    variant: 'failed',
    icon: '\u26A0',
    text: '检测失败',
    title: buildFailedBadgeTitle(errorMessage),
    clickable: false
  };
}

export function buildPendingBadgeModel() {
  return {
    variant: 'pending',
    icon: '\u27F3',
    text: '检测中',
    title: '正在从 Emby 加载索引，结果将逐步更新',
    clickable: false
  };
}
