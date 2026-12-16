import { el, icon } from './elements.js';
import { gib, modes, normalizeView, estimateSpace } from '../core/library.js';
import { describeSources } from '../core/media.js';

export function mediaLine(media, fields) {
  const line = el('span', 'ec-summary');
  const source = media.best;
  if (source) {
    if (fields.includes('quality')) line.append(el('span', '', source.quality || '画质未知'));
    if (source.ltx || source.itemLtx) {
      const ltx = el('span', '', source.ltx ? 'LTX破解' : 'LTX 标记（条目）');
      ltx.title = source.ltx ? '识别依据：' + source.ltxFrom.join('、') : 'Emby 条目标签含 LTX破解，合并媒体源的具体文件尚不明确';
      line.append(ltx);
    }
    if (fields.includes('subtitles')) {
      const subtitles = el('span', '', source.chinese ? '中字' : '未报中字');
      subtitles.title = source.chinese ? '识别依据：' + source.chineseFrom.join('、') : '未识别到中文字幕轨或文件名的独立 C 标记，可能仍有硬字幕';
      line.append(subtitles);
    }
    if (fields.includes('size') && source.size > 0) line.append(el('span', '', gib(source.size)));
  }
  if (media.incomplete) line.append(el('span', 'ec-signal', '详情不全'));
  if (media.upgrade) line.append(el('span', 'ec-signal', '可升级'));
  if (media.higher) line.append(el('span', '', '本地更高清'));
  if (media.subtitles) line.append(el('span', 'ec-signal', '可补中字'));
  return line;
}

export function viewControls({ view, change, button, duplicates }) {
  const root = el('div', 'ec-library-tools');
  const filters = el('details', 'ec-filters');
  const label = el('summary');
  const caption = el('span');
  label.append(icon('settings'), '列表筛选', caption, icon('down'));
  const choices = el('div', 'ec-choices');
  const modesUI = Object.entries(modes).map(([key, name]) => {
    const control = button(name, () => change({ ...view, mode:key }));
    control.dataset.mode = key;
    choices.append(control);
    return control;
  });
  const toggles = [];
  function options(title, entries, fields) {
    const row = el('div', 'ec-options');
    row.append(el('span', 'ec-muted', title));
    for (const [key, name] of entries) {
      const wrapper = el('label');
      const input = el('input');
      input.type = 'checkbox';
      input.name = key;
      input.onchange = () => {
        const next = normalizeView(view);
        if (fields) next.fields = input.checked ? [...next.fields,key] : next.fields.filter(f => f !== key);
        else next[key] = input.checked;
        change(next);
      };
      toggles.push(() => {
        input.disabled = !fields && view.mode === 'missing';
        input.checked = fields ? view.fields.includes(key) : view[key];
      });
      wrapper.append(input, name);
      row.append(wrapper);
    }
    return row;
  }
  const note = el('div', 'ec-muted');
  note.setAttribute('aria-live', 'polite');
  filters.append(label, choices, options('本地版本', [['fourK','4K'],['chinese','中字']],false),
    options('徽章显示', [['quality','画质'],['subtitles','字幕'],['size','大小']],true),note);
  const manage = button('重复管理', duplicates, '', 'layers');
  root.append(filters, manage);
  function sync() {
    caption.textContent = [modes[view.mode],view.fourK && '4K',view.chinese && '中字'].filter(Boolean).join(' · ');
    for (const control of modesUI) control.setAttribute('aria-pressed', String(view.mode === control.dataset.mode));
    toggles.forEach(update => update());
  }
  sync();
  return { root, filters, note, sync, manage };
}

export function duplicateCenter({ box, groups, load, active, button, show }) {
  box.classList.add('ec-center');
  if (!groups.length) {
    box.append(el('p','ec-hint','当前媒体库范围内没有同番号的重复条目。'));
    return;
  }
  const ids = [...new Set(groups.flatMap(group => group.versions.map(v => v.id)))];
  const records = new Map();
  const stats = el('div','ec-stats');
  function metric(label, value) {
    const cell = el('div'), number = el('strong','',value);
    cell.append(el('span','',label),number);
    stats.append(cell);
    return number;
  }
  metric('重复番号',groups.length);
  metric('涉及条目',ids.length);
  const estimate = metric('预计可释放','—');
  const toolbar = el('div','ec-center-bar');
  const search = el('input','ec-settings-input');
  search.type = 'search';
  search.placeholder = '搜索番号';
  search.setAttribute('aria-label','搜索番号');
  const sort = el('select');
  sort.setAttribute('aria-label','排序方式');
  const sorts = ['版本最多','番号排序','文件最大','画质最高'];
  for (const title of sorts) sort.append(el('option','',title));
  const help = el('div','ec-muted','同番号的独立条目分为一组。合并媒体源仍算一个条目。');
  const list = el('div','ec-group-list');
  const pager = el('div','ec-pager');
  const pageSize = 8;
  let page = 0, scanning = false, scanned = false;
  function draw() {
    const query = search.value.toUpperCase().replace(/[^A-Z0-9]/g,'');
    const filtered = groups.filter(g => g.code.replaceAll('-','').includes(query));
    if (sort.selectedIndex === 1) filtered.sort((a,b) => a.code.localeCompare(b.code));
    if (sort.selectedIndex >= 2) {
      const key = sort.selectedIndex === 2 ? 'size' : 'pixels';
      filtered.sort((a,b) => (b[key] || 0) - (a[key] || 0));
    }
    list.replaceChildren();
    for (const group of filtered.slice(page * pageSize, (page+1) * pageSize)) {
      const row = button('', () => show(group), 'ec-group');
      const info = [group.pixels ? group.pixels === 2160 ? '4K' : group.pixels + 'P' : '', group.size ? gib(group.size) : ''].filter(Boolean);
      row.append(el('strong','',group.code), el('span','ec-muted',info.join(' · ')),
        el('span','ec-amount',group.versions.length + ' 个版本'),icon('down'));
      list.append(row);
    }
    if (!filtered.length) list.append(el('p','ec-muted','没有匹配的番号'));
    const pages = Math.max(1,Math.ceil(filtered.length/pageSize));
    const prev = button('上一页', () => { page--; draw(); });
    const next = button('下一页', () => { page++; draw(); });
    prev.disabled = !page;
    next.disabled = page+1 >= pages;
    pager.replaceChildren(prev,el('span','ec-muted',(page+1) + ' / ' + pages),next);
    pager.hidden = pages === 1;
  }
  async function scan() {
    if (scanning || scanned) return;
    scanning = true;
    analyze.disabled = true;
    let cursor = 0, done = 0;
    async function worker() {
      while (active() && cursor < ids.length) {
        const id = ids[cursor++];
        try {
          const item = await load(id);
          if (item) records.set(id,item);
        } catch { /* A failed lookup never contributes to the estimate. */ }
        if (!active()) return;
        analyze.textContent = ++done + ' / ' + ids.length;
      }
    }
    await Promise.all(Array.from({ length:3 }, worker));
    if (!active()) return;
    for (const group of groups) {
      const sources = group.versions.flatMap(v => records.has(v.id) ? describeSources(records.get(v.id)) : []);
      group.size = Math.max(0,...sources.map(s=>s.size));
      group.pixels = Math.max(0,...sources.map(s=>s.pixels));
    }
    const result = estimateSpace(groups,records);
    estimate.textContent = result.counted ? gib(result.bytes) : '—';
    help.textContent = '估算覆盖 ' + result.counted + '/' + groups.length + ' 组，按每组保留最大文件计算。排除路径重复、资料不全、剧集及多源条目。';
    analyze.textContent = '分析完成';
    scanned = true;
    draw();
  }
  const analyze = button('分析容量',scan,'','scan');
  search.oninput = () => { page=0; draw(); };
  sort.onchange = () => { page=0; draw(); if (sort.selectedIndex >= 2) void scan(); };
  toolbar.append(search,sort,analyze);
  box.append(stats,toolbar,help,list,pager);
  draw();
}
