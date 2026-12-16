function hasLtx(value) {
  return typeof value === 'string' && /ltx\s*破解/i.test(value.normalize('NFKC'));
}

function itemHasLtx(item) {
  const tags = Array.isArray(item.Tags) ? item.Tags : [];
  const names = Array.isArray(item.TagItems) ? item.TagItems.map(tag => tag?.Name) : [];
  return [...tags, ...names].some(hasLtx);
}

function filenameMarkers(path) {
  const filename = String(path).split(/[\\/]/).pop().normalize('NFKC').replace(/[‐‑‒–—−]/g, '-');
  return { ltx: hasLtx(filename), chinese: /(?:^|[-_.\s()[\]【】（）])c(?=$|[-_.\s()[\]【】（）])/i.test(filename) };
}

export function describeSources(item) {
  const media = Array.isArray(item.MediaSources) ? item.MediaSources.filter(Boolean) : [];
  const sources = media.length ? media : [item];
  const itemLtx = itemHasLtx(item);
  return sources.map(source => {
    const reported = source.MediaStreams || (sources.length === 1 ? item.MediaStreams : null);
    const streams = Array.isArray(reported) ? reported.filter(Boolean) : [];
    const video = streams.find(stream => stream.Type === 'Video' && !stream.IsExternal) || {};
    const fallback = sources.length === 1 ? item : {};
    const height = Number(video.Height || source.Height || fallback.Height) || 0;
    const width = Number(video.Width || source.Width || fallback.Width) || 0;
    const size = Number(source.Size || fallback.Size) || 0;
    const subtitles = streams.filter(stream => stream.Type === 'Subtitle');
    const labels = subtitles.map(stream => stream.DisplayTitle || stream.Language || '未知语言');
    const rate = Number(source.Bitrate || video.BitRate || fallback.Bitrate);
    const path = source.Path || fallback.Path || '';
    const markers = filenameMarkers(path);
    // A merged item's tags cannot identify which of its files carries the marker.
    const ltxFrom = [sources.length === 1 && itemLtx && 'Emby 标签', markers.ltx && '文件名'].filter(Boolean);
    const ltx = ltxFrom.length > 0;
    const trackChinese = subtitles.some(s => /^(zh|chi|zho)(-|_|$)/i.test(s.Language || '') ||
      /中文|简体|繁体|簡體|繁體|中字|Chinese/i.test(s.DisplayTitle || ''));
    const chineseFrom = [trackChinese && '字幕轨', markers.chinese && '文件名 C 标记'].filter(Boolean);
    const chinese = chineseFrom.length > 0;
    const labelsByType = [
      ltx ? 'LTX破解' : '未识别 LTX',
      width && height ? width + '×' + height : height ? height + 'p' : '分辨率未知',
      String(video.Codec || '').toUpperCase() || '编码未知',
      size > 0 ? (size / 2 ** 30).toFixed(2) + ' GiB' : '大小未知',
      rate > 0 ? (rate / 1e6).toFixed(1) + ' Mbps' : '',
      labels.length ? '字幕 ' + labels.join(' / ') : markers.chinese ? '' : '未报告字幕',
      markers.chinese && !trackChinese ? '中字（文件名 C 标记）' : ''
    ].filter(Boolean);
    const pixels = height >= 2160 || width >= 3840 ? 2160 : height >= 1080 || width >= 1920 ? 1080 : height || (width >= 1280 ? 720 : 0);
    const quality = pixels === 2160 ? '4K' : pixels ? pixels + 'P' : '';
    const tags = [...(quality ? [quality] : []), ...labelsByType];
    return { info: labelsByType.join(' · '), tags, height, width, pixels, quality, size, ltx, ltxFrom, itemLtx, chinese, chineseFrom,
      subtitleKnown: chinese || (Array.isArray(reported) && streams.length > 0), path };
  });
}

export function upgradeSignals(text, sources) {
  const target = /(?:^|[^a-z0-9])(?:4k|2160p|uhd)(?![a-z0-9])/i.test(text) ? 2160 :
    /(?:^|[^a-z0-9])1080p(?![a-z0-9])/i.test(text) ? 1080 : 0;
  const upgrade = !!target && sources.length > 0 && sources.every(s => s.pixels > 0 && s.pixels < target);
  const subtitles = /中字|中文(?:字|硬|软|軟)幕|简体|繁体|簡體|繁體/.test(text) &&
    sources.length > 0 && sources.every(s => s.subtitleKnown && !s.chinese);
  const higher = !!target && sources.some(source => source.pixels > target);
  return { target, upgrade, subtitles, higher };
}

export function qualityHint(text, sources) {
  const { target, upgrade, subtitles, higher } = upgradeSignals(text, sources);
  const hints = [];
  if (upgrade) hints.push('页面标注 ' + target + 'p，可能可升级');
  if (higher) hints.push('本地已有更高分辨率版本');
  if (subtitles) hints.push('页面标注中字，可核对字幕');
  return hints.join(' · ');
}

// Emby deletes a library item by ID. File metadata is optional display information.
export async function deleteLibraryItem({ itemId, serverId, check, getServer, remove }) {
  const denied = () => { throw new Error('服务器或选中的条目已变化，请刷新后重新确认。'); };
  if (!itemId || !serverId || !check()) denied();
  const server = await getServer();
  if (!check() || server?.Id !== serverId) denied();
  const status = await remove(itemId);
  if (status === 401 || status === 403) throw new Error('删除被拒绝（HTTP ' + status + '），请核对密钥和删除权限。');
  if (status !== 200 && status !== 204) throw new Error('删除未确认（HTTP ' + status + '），请在 Emby 中核对。');
  return check();
}
