import { describe, expect, it } from 'vitest';

import {
  buildExistsBadgeTitle,
  buildExistsBadgeModel,
  buildFailedBadgeTitle,
  buildFailedBadgeModel,
  buildMissingBadgeTitle,
  buildMissingBadgeCopyToastMessage,
  getMissingBadgeCopyToastType,
  buildMissingBadgeModel,
  buildMissingBadgeCopyFeedback,
  buildPendingBadgeModel,
  getMissingBadgeCopyTitle,
  getMatchTypeLabel
} from '../src/ui/badge-model.js';

describe('UI badge model helpers', () => {
  it('builds exists badge titles from item names, optional years, and match labels', () => {
    expect(buildExistsBadgeTitle({
      item: {
        id: 'item-a',
        name: 'ABC-001',
        year: 2024
      },
      matchType: 'code_exact'
    })).toBe('ABC-001 (2024)\n匹配方式：番号精确匹配\n点击在 Emby 中查看');

    expect(buildExistsBadgeTitle({
      item: {
        id: 'item-b',
        name: 'ABC-002'
      },
      matchType: ''
    })).toBe('ABC-002\n点击在 Emby 中查看');
  });

  it('builds exists badge models with match labels and item years', () => {
    expect(buildExistsBadgeModel({
      id: 'item-a',
      name: 'ABC-001',
      year: 2024
    }, 'code_exact')).toEqual({
      variant: 'exists',
      icon: '\u2714',
      text: '已入库',
      title: 'ABC-001 (2024)\n匹配方式：番号精确匹配\n点击在 Emby 中查看',
      clickable: true
    });
  });

  it('builds exists badge models without optional match labels or years', () => {
    expect(buildExistsBadgeModel({
      id: 'item-a',
      name: 'ABC-001'
    }, '')).toEqual({
      variant: 'exists',
      icon: '\u2714',
      text: '已入库',
      title: 'ABC-001\n点击在 Emby 中查看',
      clickable: true
    });
  });

  it('builds missing badge models with optional search query actions', () => {
    expect(buildMissingBadgeTitle('ABC-001')).toBe('Emby 库中不存在\n点击打开 Emby 搜索\n右键复制番号：ABC-001');
    expect(buildMissingBadgeTitle('')).toBe('Emby 库中不存在');

    expect(buildMissingBadgeModel('ABC-001')).toEqual({
      variant: 'missing',
      icon: '\u2717',
      text: '未入库',
      title: 'Emby 库中不存在\n点击打开 Emby 搜索\n右键复制番号：ABC-001',
      clickable: true
    });

    expect(buildMissingBadgeModel('')).toEqual({
      variant: 'missing',
      icon: '\u2717',
      text: '未入库',
      title: 'Emby 库中不存在',
      clickable: false
    });
  });

  it('builds missing badge copy feedback titles and toast payloads', () => {
    expect(getMissingBadgeCopyTitle(true, 'ABC-001')).toBe('已复制番号：ABC-001\n点击打开 Emby 搜索');
    expect(getMissingBadgeCopyTitle(false, 'ABC-001')).toBe('复制失败，请手动复制：ABC-001');
    expect(buildMissingBadgeCopyToastMessage(true, 'ABC-001')).toBe('已复制番号：ABC-001');
    expect(buildMissingBadgeCopyToastMessage(false, 'ABC-001')).toBe('复制失败：ABC-001');
    expect(getMissingBadgeCopyToastType(true)).toBe('success');
    expect(getMissingBadgeCopyToastType(false)).toBe('error');

    expect(buildMissingBadgeCopyFeedback(true, 'ABC-001')).toEqual({
      title: '已复制番号：ABC-001\n点击打开 Emby 搜索',
      toastMessage: '已复制番号：ABC-001',
      toastType: 'success'
    });

    expect(buildMissingBadgeCopyFeedback(false, 'ABC-001')).toEqual({
      title: '复制失败，请手动复制：ABC-001',
      toastMessage: '复制失败：ABC-001',
      toastType: 'error'
    });
  });

  it('builds failed and pending badge models', () => {
    expect(buildFailedBadgeTitle('网络错误')).toBe('网络错误');
    expect(buildFailedBadgeTitle('')).toBe('Emby 暂时不可用');

    expect(buildFailedBadgeModel('网络错误')).toEqual({
      variant: 'failed',
      icon: '\u26A0',
      text: '检测失败',
      title: '网络错误',
      clickable: false
    });

    expect(buildFailedBadgeModel('')).toEqual({
      variant: 'failed',
      icon: '\u26A0',
      text: '检测失败',
      title: 'Emby 暂时不可用',
      clickable: false
    });

    expect(buildPendingBadgeModel()).toEqual({
      variant: 'pending',
      icon: '\u27F3',
      text: '检测中',
      title: '正在从 Emby 加载索引，结果将逐步更新',
      clickable: false
    });
  });

  it('keeps match type labels compatible with the userscript', () => {
    expect(getMatchTypeLabel('exact')).toBe('标题完全匹配');
    expect(getMatchTypeLabel('clean')).toBe('标题清洗后匹配');
    expect(getMatchTypeLabel('contains')).toBe('标题包含匹配');
    expect(getMatchTypeLabel('code_exact')).toBe('番号精确匹配');
    expect(getMatchTypeLabel('code_normalized')).toBe('番号归一化匹配');
    expect(getMatchTypeLabel('code_contains')).toBe('番号一致且标题包含匹配');
    expect(getMatchTypeLabel('custom')).toBe('custom');
    expect(getMatchTypeLabel('')).toBe('');
  });
});
