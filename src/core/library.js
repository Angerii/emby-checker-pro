import { extractCode } from './matcher.js';
import { describeSources, upgradeSignals } from './media.js';

export const modes = { all: '全部', exists: '已入库', missing: '未入库', upgrade: '可洗版', duplicates: '重复版本' };
export function normalizeView(value = {}) {
  const mode = Object.keys(modes).includes(value.mode) ? value.mode : 'all';
  return { mode, fourK: mode !== 'missing' && !!value.fourK, chinese: mode !== 'missing' && !!value.chinese,
    fields: ['quality','subtitles','size'].filter(key => !Array.isArray(value.fields) || value.fields.includes(key)) };
}

export function summarize(items, text, incomplete = false) {
  const sources = items.flatMap(describeSources);
  const best = [...sources].sort((a,b) => b.pixels - a.pixels || Number(b.chinese) - Number(a.chinese) || b.size - a.size)[0];
  const signals = upgradeSignals(text, incomplete ? [] : sources);
  const date = items.length === 1 && items[0].DateCreated?.match?.(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return { sources, best, date, incomplete, ...signals };
}

export function needsMedia(view) {
  return view.mode === 'upgrade' || view.fourK || view.chinese;
}

// Keep pending/ambiguous cards visible. Match both media requirements on one source.
export function matchesView(action, view) {
  if (action.kind === 'missing') return !needsMedia(view) && ['missing','all'].includes(view.mode);
  if (!action.strong) return true;
  if (view.mode === 'missing' || (view.mode === 'duplicates' && action.result.versions.length < 2)) return false;
  const media = action.media;
  if (!media || media.incomplete) return true;
  if (view.mode === 'upgrade' && !media.upgrade && !media.subtitles) return false;
  return media.sources.some(s => (!view.fourK || s.pixels >= 2160) && (!view.chinese || s.chinese));
}

export function duplicateGroups(index) {
  const groups = [];
  for (const [code, versions] of index) {
    if (versions.length < 2 || !code.includes('-') || extractCode(code)?.full !== code) continue;
    groups.push({ code, versions });
  }
  return groups.sort((a,b) => b.versions.length - a.versions.length || a.code.localeCompare(b.code));
}

export function gib(bytes) {
  return (bytes / 2 ** 30).toFixed(2) + ' GiB';
}

// Estimate only distinct single-file movies. Exclude paths or IDs shared across groups.
export function estimateSpace(groups, records) {
  const seenIds = new Set(), seenPaths = new Set(), conflicts = new Set();
  const rows = groups.map(({ versions }) => versions.map(({id, type}) => {
    const item = records.get(id);
    const sources = item ? describeSources(item) : [];
    for (const { path } of sources) {
      if (seenPaths.has(path)) conflicts.add(path);
      seenPaths.add(path);
    }
    const [file] = sources;
    if (type !== 'Movie' || item?.IsMultiPart || item?.PartCount > 1 || sources.length !== 1 ||
        !file.path || !(file.size > 0) || seenIds.has(id)) return null;
    seenIds.add(id);
    return file;
  }));
  let bytes = 0, counted = 0;
  for (const row of rows) {
    if (row.some(file => !file || conflicts.has(file.path))) continue;
    const sizes = row.map(file => file.size);
    bytes += sizes.reduce((a,b) => a+b,0) - Math.max(...sizes);
    counted++;
  }
  return { bytes, counted };
}

// The queue belongs to one index revision. A reset never reuses an in-flight result.
export function detailQueue(load, limit = 4) {
  const cache = new Map(), queue = [];
  let active = 0, generation = 0;
  function pump() {
    while (active < limit && queue.length) {
      const { id, resolve, reject, epoch } = queue.shift();
      active++;
      Promise.resolve().then(() => epoch === generation ? load(id) : null).then(item => {
        if (epoch !== generation) return resolve(null);
        if (item?.Id !== id) throw new Error('条目信息已变化，请刷新索引');
        resolve(item);
      }).catch(error => {
        if (epoch === generation) cache.delete(id);
        reject(error);
      }).finally(() => { active--; pump(); });
    }
  }
  return {
    get(id, priority = false) {
      if (!cache.has(id)) {
        const promise = new Promise((resolve,reject) => queue.push({ id, resolve, reject, epoch:generation }));
        cache.set(id, promise);
      }
      if (priority) {
        const at = queue.findIndex(job => job.id === id);
        if (at > 0) queue.unshift(...queue.splice(at,1));
      }
      pump();
      return cache.get(id);
    },
    clear() {
      generation++;
      cache.clear();
      for (const job of queue.splice(0)) job.resolve(null);
    }
  };
}
