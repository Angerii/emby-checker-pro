import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, expect, it, vi } from 'vitest';

const windows = [];
afterEach(() => { for (const win of windows.splice(0)) win.close(); });
const tick = () => new Promise(resolve => setImmediate(resolve));
const movie = (Id, Name) => ({ Id, Name, Type: 'Movie', MediaSources: [{ Id, Path: '/media/' + Name + '.mkv',
  Size: 2 ** 30, MediaStreams: [{ Type: 'Video', Width: 1920, Height: 1080, Codec: 'hevc' }, { Type: 'Subtitle', Language: 'chi' }] }] });
async function boot({ cached, file = 'dist/content.user.js', host = 'javbus.com', html = '<a class="movie-box"><savdiv class="sav-id">ABC-123</savdiv> 4K</a>', items = [movie('1','ABC-123')] } = {}) {
  const { window: w } = new JSDOM('<!doctype html><body>' + html, { url: 'https://' + host, runScripts: 'outside-only', pretendToBeVisual: true });
  windows.push(w);
  const store = new Map([['emby_checker_enhanced_settings', { emby: { apiKey: 'private-demo-key', serverUrl: 'https://one.invalid', userId: 'U' }}]]);
  if (cached) store.set('emby_checker_enhanced_index_cache', structuredClone(cached));
  const api = { doc: w.document, calls: [], store, items, menus: {}, error: vi.fn(), copy: vi.fn() };
  w.IntersectionObserver = class {
    constructor(callback) { api.reveal = target => callback([{target,isIntersecting:true}]); }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function(options) { api.ui = attach.call(this, options); return api.ui; };
  w.console.error = api.error;
  w.GM_setValue = (k,v) => store.set(k, structuredClone(v));
  w.GM_getValue = (k,d) => structuredClone(store.get(k) ?? d);
  w.GM_registerMenuCommand = (label,fn) => { api.menus[label] = fn; };
  w.GM_setClipboard = api.copy;
  w.GM_xmlhttpRequest = request => {
    api.calls.push(request);
    const url = new URL(request.url);
    const send = (body,status=200) => request.onload({ status, responseText: JSON.stringify(body) });
    if (api.route?.(url,send,request)) return;
    if (request.method === 'DELETE') return send(null,204);
    if (url.pathname === '/System/Info') return send({Id:'server'});
    if (url.pathname.endsWith('/Items')) {
      const Items = url.searchParams.get('IncludeItemTypes') === 'Movie' ? api.items : [];
      return send({Items, TotalRecordCount:Items.length});
    }
    return send(api.items.find(item=>item.Id === url.pathname.split('/').pop()));
  };
  api.click = async (label, root = api.ui) => {
    const b = [...root.querySelectorAll('button')].find(button => button.textContent === label);
    expect(b, 'button ' + label).toBeTruthy();
    b.click();
    await tick();
  };
  api.badges = () => [...api.doc.querySelectorAll('.ec-badge')].map(b => [b.dataset.code,b.dataset.variant]);
  w.eval(readFileSync(file, 'utf8'));
  await tick();
  expect(api.error.mock.calls).toEqual([]);
  return api;
}

it.each([
  ['javbus.com','<savdiv class="sav-id">HEYZO-5678</savdiv>'],
  ['javdb.com','<span class="uid">HEYZO-5678</span>'],
  ['www.sehuatang.net','<a class="xst">[标题] HEYZO-5678</a>']
])('does not match the wrong four-digit ID on %s', async (host,html) => {
  for (const file of ['content.js','dist/content.user.js']) {
    const api = await boot({host,html,file,items:[movie('A','HEYZO-1234')]});
    expect(api.badges()).toEqual([['HEYZO-5678','missing']]);
  }
});

it('keeps keys out of page, URL and export, with no saved key in the private form', async () => {
  const api = await boot();
  expect(api.doc.querySelector('.ec-private').shadowRoot).toBeNull();
  expect(api.ui.querySelector('input[type=password]').value).toBe('');
  expect(api.calls.length).toBe(3);
  for (const call of api.calls) {
    expect(call.url).not.toContain('private-demo-key');
    expect(call.headers['X-Emby-Token']).toBe('private-demo-key');
  }
  await api.click('导出配置');
  expect(JSON.parse(api.copy.mock.calls[0][0]).settings.emby).not.toHaveProperty('apiKey');
});

it('hides only confirmed cards, copies distinct missing codes and handles dynamic changes', async () => {
  const api = await boot({html:'<a class="movie-box"><savdiv class="sav-id">ABC-123</savdiv></a><p>ABC-456 FC2-PPV-123456 ABC456</p>'});
  expect(api.badges()).toEqual([['ABC-123','exists'],['ABC-456','missing'],['FC2-PPV-123456','missing']]);
  await api.click('隐藏已入库');
  expect(api.doc.querySelector('.movie-box').classList.contains('ec-filtered')).toBe(true);
  await api.click('复制未入库');
  expect(api.copy).toHaveBeenCalledWith('ABC-456\nFC2-PPV-123456');
  await api.click('显示全部');
  api.doc.querySelector('savdiv').textContent = 'ABC-234';
  await vi.waitFor(() => expect(api.badges()[0]).toEqual(['ABC-234','missing']));
});

it('loads media on demand, deletes the selected ID and preserves sibling versions', async () => {
  const api = await boot({items:[movie('1','ABC-123'),movie('2','ABC-123')]});
  expect(api.doc.querySelector('.ec-badge').textContent).toContain('×2');
  await api.click('版本',api.doc);
  expect(api.ui.textContent).toContain('HEVC');
  expect(api.ui.textContent).toContain('1.00 GiB');
  expect(api.ui.textContent).toContain('可能可升级');
  expect(api.ui.querySelectorAll('.ec-version')).toHaveLength(2);
  api.ui.querySelector('.ec-confirm .ec-icon-btn').click();
  await api.click('删除',api.doc);
  expect(api.ui.querySelector('.ec-confirm').textContent).toContain('选择要删除的版本');
  expect(api.ui.querySelector('.ec-confirm .danger')).toBeNull();
  await api.click('删除',api.ui.querySelector('.ec-version'));
  expect(api.calls.some(c=>c.method==='DELETE')).toBe(false);
  await api.click('永久删除');
  expect(api.calls.filter(c=>c.method==='DELETE').map(c=>c.url)).toEqual(['https://one.invalid/Items/1']);
  expect(api.badges()).toEqual([['ABC-123','exists']]);
  expect(api.doc.querySelector('.ec-badge').textContent).not.toContain('×2');
  expect(api.ui.querySelector('.ec-confirm')).toBeNull();
});

it('loads visible badges only, separates adjacent tags and shares metadata across listings', async () => {
  const card = '<div class="movie-box"><savdiv class="sav-id">ABC-123</savdiv><span>4K</span></div>';
  const api = await boot({ html:card+card });
  const badges = api.doc.querySelectorAll('.ec-badge');
  expect(api.calls.length).toBe(3);
  badges.forEach(api.reveal);
  await tick();
  expect(api.calls.length).toBe(4);
  expect(badges[0].textContent).toContain('可升级');
  expect(badges[1].textContent).toContain('中字');
  api.ui.querySelector('input[name=size]').click();
  expect(badges[0].textContent).not.toContain('GiB');
  expect(api.store.get('emby_checker_library_view_JavBus').fields).not.toContain('size');
  await api.click('版本',api.doc);
  expect(api.calls.length).toBe(4);
});

it.each(['Tags','TagItems','filename'])('shows LTX and filename subtitles in badges and versions from %s', async evidence => {
  const item = movie('1','ABC-123');
  item.MediaSources[0].MediaStreams = [item.MediaSources[0].MediaStreams[0]];
  item.MediaSources[0].Path = '/media/ABC-123' + (evidence === 'filename' ? '-LTX破解' : '') + '-C.mkv';
  if (evidence === 'Tags') item.Tags = ['LTX破解'];
  if (evidence === 'TagItems') item.TagItems = [{Id:5,Name:'LTX破解'}];
  const api = await boot({items:[item],html:'<div class="movie-box"><savdiv class="sav-id">ABC-123</savdiv><span>中文字幕</span></div>'});
  api.reveal(api.doc.querySelector('.ec-badge'));
  await tick();
  const summary = api.doc.querySelector('.ec-summary');
  expect(summary.textContent).toContain('LTX破解');
  expect(summary.textContent).toContain('中字');
  expect(summary.textContent).not.toContain('可补中字');
  expect(summary.querySelector('span[title*="文件名 C"]')).toBeTruthy();
  const request = api.calls.find(call => new URL(call.url).pathname.endsWith('/Items/1'));
  expect(new URL(request.url).searchParams.get('Fields').split(',')).toContain('Tags');
  api.ui.querySelector('input[name=chinese]').click();
  await tick();
  expect(api.doc.querySelector('.movie-box').classList.contains('ec-filtered')).toBe(false);
  await api.click('版本',api.doc);
  expect(api.ui.querySelector('.ec-tag-ltx').textContent).toBe('LTX破解');
  expect(api.ui.querySelector('.ec-tag-ltx').title).toContain(evidence === 'filename' ? '文件名' : 'Emby 标签');
  expect(api.ui.querySelector('.ec-version').textContent).toContain('中字（文件名 C 标记）');
  expect(api.calls.filter(call => new URL(call.url).pathname.endsWith('/Items/1'))).toHaveLength(1);
  expect(api.calls.every(call => call.method === 'GET')).toBe(true);
});

it('keeps LTX and subtitle labels on the corresponding independent versions', async () => {
  const ltx = movie('1','ABC-123');
  ltx.Tags = ['LTX破解'];
  ltx.MediaSources[0].MediaStreams.pop();
  const api = await boot({items:[ltx,movie('2','ABC-123')]});
  await api.click('版本',api.doc);
  const rows = api.ui.querySelectorAll('.ec-version');
  expect(rows[0].querySelector('.ec-tag-ltx')).toBeTruthy();
  expect(rows[0].textContent).toContain('未报告字幕');
  expect(rows[1].querySelector('.ec-tag-ltx')).toBeNull();
  expect(rows[1].textContent).toContain('未识别 LTX');
  expect(rows[1].textContent).toContain('字幕 chi');
});

it('separates an item LTX label from individual markers on merged media sources', async () => {
  const item = movie('1','ABC-123');
  item.Tags = ['LTX破解'];
  item.MediaSources[0].Path = '/media/ABC-123-LTX破解-C.mkv';
  item.MediaSources[0].MediaStreams.pop();
  item.MediaSources.push({Path:'/media/ABC-123.mkv'});
  const api = await boot({items:[item]});
  await api.click('版本',api.doc);
  const row = api.ui.querySelector('.ec-version');
  expect(row.querySelector('.ec-note').textContent).toContain('合并媒体源请以各文件名标记为准');
  const sources = row.querySelectorAll('.ec-tags');
  expect(sources[0].textContent).toContain('LTX破解');
  expect(sources[0].textContent).toContain('中字（文件名 C 标记）');
  expect(sources[1].textContent).toContain('未识别 LTX');
  expect(sources[1].textContent).toContain('未报告字幕');
});

it('filters after all versions load and keeps failed and mixed listings visible',async()=>{
  const codes = ['ABC-123','XYZ-222','DEF-001','ABC-123 XYZ-222'];
  const html = codes.map(code=>'<div class="movie-box"><p>'+code+'</p><span>4K</span></div>').join('');
  const high = movie('2','XYZ-222');
  high.MediaSources[0].MediaStreams[0].Height = 2160;
  const api = await boot({html,items:[movie('1','ABC-123'),high,movie('3','DEF-001')]});
  api.route = (url,send)=>{ if(url.pathname.endsWith('/Items/3')) {send({},403);return true;} };
  await api.click('可洗版');
  await vi.waitFor(()=>expect([...api.doc.querySelectorAll('.ec-filtered')].map(node=>node.querySelector('p').firstChild.nodeValue)).toEqual(['XYZ-222']));
  expect(api.ui.querySelector('.ec-filters').textContent).toContain('详情不全保留 1');
  await api.click('显示全部');
  expect(api.doc.querySelectorAll('.ec-filtered')).toHaveLength(0);
});

it('uses library groups beyond this page, analyzes only on request and removes just the selected ID', async()=>{
  const a = movie('2','XYZ-1'), b = movie('3','XYZ-0001');
  const api = await boot({items:[movie('1','ABC-123'),a,b]});
  await api.click('重复管理');
  expect(api.calls.length).toBe(3);
  expect(api.ui.querySelectorAll('.ec-group')).toHaveLength(1);
  await api.click('分析容量');
  expect(api.ui.querySelector('.ec-center .ec-stats').textContent).toContain('1.00 GiB');
  api.ui.querySelector('.ec-group').click();
  await tick();
  const rows = api.ui.querySelectorAll('.ec-version');
  expect(rows).toHaveLength(2);
  await api.click('删除',rows[1]);
  expect(api.calls.every(c=>c.method==='GET')).toBe(true);
  await api.click('永久删除');
  expect(api.calls.filter(c=>c.method==='DELETE').map(c=>c.url)).toEqual(['https://one.invalid/Items/3']);
  await api.click('重复管理');
  expect(api.ui.querySelector('.ec-center').textContent).toContain('没有同番号');
});

it('searches and pages duplicate groups, sorting by the largest file only on demand', async()=>{
  const items = Array.from({length:10}, (_,i)=>{
    const name = 'DUP-' + (100+i);
    const big = movie('b'+i,name);
    big.MediaSources[0].Size *= i+2;
    return [movie('a'+i,name),big];
  }).flat();
  const api = await boot({items});
  await api.click('重复管理');
  const groups = ()=>[...api.ui.querySelectorAll('.ec-group strong')].map(el=>el.textContent);
  expect(groups()).toHaveLength(8);
  await api.click('下一页');
  expect(groups()).toEqual(['DUP-108','DUP-109']);
  const search = api.ui.querySelector('.ec-center-bar input');
  search.value='dup105';
  search.dispatchEvent(new api.doc.defaultView.Event('input'));
  expect(groups()).toEqual(['DUP-105']);
  expect(api.calls.length).toBe(3);
  search.value='';
  search.dispatchEvent(new api.doc.defaultView.Event('input'));
  const sort = api.ui.querySelector('.ec-center-bar select');
  sort.selectedIndex = 2;
  sort.dispatchEvent(new api.doc.defaultView.Event('change'));
  await tick();
  expect(groups()[0]).toBe('DUP-109');
  expect(api.calls.length).toBe(23);
  expect(api.calls.every(c=>c.method==='GET')).toBe(true);
});

it('ignores a late media lookup from the previous server',async()=>{
  const api = await boot();
  let release;
  api.route = (url,send)=>{
    if (url.host==='one.invalid' && url.pathname.endsWith('/Items/1')) {
      release=()=>send(movie('1','ABC-123'));
      return true;
    }
  };
  api.reveal(api.doc.querySelector('.ec-badge'));
  await tick();
  api.menus['配置 Emby 连接']();
  const [address,key] = api.ui.querySelectorAll('.ec-settings-form input');
  address.value = 'https://two.invalid';
  key.value = 'demo-two';
  api.items[0].MediaSources[0].MediaStreams[0].Height=2160;
  await api.click('保存设置');
  api.reveal(api.doc.querySelector('.ec-badge'));
  await tick();
  release();
  await tick();
  expect(api.doc.querySelector('.ec-summary').textContent).toContain('4K');
  expect(api.doc.querySelector('.ec-summary').textContent).not.toContain('1080P');
});

it('keeps a complete snapshot on partial failure, and invalidates old matches on success', async () => {
  const api = await boot();
  const key = 'emby_checker_enhanced_index_cache';
  const saved = api.store.get(key);
  api.route = (url,send) => {
    if (!url.searchParams.has('StartIndex')) return false;
    const start = url.searchParams.get('StartIndex');
    send({Items: start === '0' ? [movie('2','NEW-001')] : [], TotalRecordCount:2});
    return true;
  };
  await api.click('刷新索引');
  expect(api.store.get(key)).toEqual(saved);
  expect(api.doc.querySelector('.ec-badge').textContent).toContain('旧');
  expect(api.doc.querySelector('.ec-delete').disabled).toBe(true);
  expect(api.ui.querySelector('.ec-confirm')).toBeNull();
  api.route = null;
  api.items = [];
  await api.click('刷新索引');
  expect(api.badges()).toEqual([['ABC-123','missing']]);
  expect(api.store.get(key).itemCount).toBe(0);
});

it('continues short pages until TotalRecordCount, even when a server caps the page size', async () => {
  const api = await boot({items:[]});
  const starts = [];
  api.route = (url,send) => {
    if (url.searchParams.get('IncludeItemTypes')!=='Movie') return false;
    const start = Number(url.searchParams.get('StartIndex'));
    starts.push(start);
    send({Items:[movie(String(start+1), start===2?'ABC-123':'XYZ-00'+start)], TotalRecordCount:3});
    return true;
  };
  await api.click('刷新索引');
  expect(starts).toEqual([0,1,2]);
  expect(api.badges()).toEqual([['ABC-123','exists']]);
});

it('requires an empty page to finish a capped response with no total', async () => {
  const api = await boot({items:[]});
  const starts = [];
  api.route = (url,send) => {
    if (url.searchParams.get('IncludeItemTypes') !== 'Movie') return false;
    const start = Number(url.searchParams.get('StartIndex'));
    starts.push(start);
    send({Items:[movie('1','NEW-100'),movie('2','ABC-123')].slice(start,start+1)});
    return true;
  };
  await api.click('刷新索引');
  expect(starts).toEqual([0,1,2]);
  expect(api.badges()).toEqual([['ABC-123','exists']]);
});

it('discards duplicate cached records and keeps the complete snapshot on missing titles', async () => {
  const key = 'emby_checker_enhanced_index_cache';
  const first = await boot();
  const cached = first.store.get(key);
  const api = await boot({cached:{...cached,entries:[...cached.entries,...cached.entries],itemCount:2},items:[]});
  expect(api.badges()).toEqual([['ABC-123','missing']]);
  first.items = [{Id:'2'}];
  await first.click('刷新索引');
  expect(first.store.get(key)).toEqual(cached);
  expect(first.doc.querySelector('.ec-badge').textContent).toContain('旧');
});

it('updates the main and secondary codes when a nested post changes', async () => {
  const api = await boot({host:'www.sehuatang.net',html:'<div class="t_f"><b>ABC-123</b> <p>ABC-456</p></div>'});
  expect(api.badges()).toEqual([['ABC-123','exists'],['ABC-456','missing']]);
  api.doc.querySelector('b').firstChild.nodeValue = 'ABC-999';
  await vi.waitFor(() => expect(api.badges()).toEqual([['ABC-999','missing'],['ABC-456','missing']]));
  await api.click('复制未入库');
  expect(api.copy).toHaveBeenCalledWith('ABC-999\nABC-456');
});

it('does not forward the saved key, reuse old badges or publish a late response after switching servers', async () => {
  const api = await boot();
  let release;
  const first = api.doc.querySelector('.ec-badge');
  api.route = (url,send) => {
    if (url.host === 'two.invalid') send({},403);
    else if (url.searchParams.get('IncludeItemTypes') === 'Movie') release = () => send({Items:api.items, TotalRecordCount:1});
    else return false;
    return true;
  };
  await api.click('刷新索引');
  api.menus['配置 Emby 连接']();
  const [address,key] = api.ui.querySelectorAll('.ec-settings-form input');
  address.value = 'https://two.invalid';
  await api.click('保存设置');
  expect(api.calls.some(c=>c.url.includes('two.invalid'))).toBe(false);
  key.value = 'second-key';
  await api.click('保存设置');
  expect(first.isConnected).toBe(false);
  expect(api.calls.at(-1).headers['X-Emby-Token']).toBe('second-key');
  release();
  await tick();
  expect(api.badges()).toEqual([['ABC-123','failed']]);
  expect(api.store.get('emby_checker_enhanced_index_cache')).toBeNull();
});

it.each(['server','404'])('retains the record on changed server or HTTP error: %s', async reason => {
  const api = await boot();
  await api.click('删除',api.doc);
  api.route = (url,send,request) => {
    if (request.method === 'DELETE') send({},404);
    else if (url.pathname === '/System/Info') send({Id:reason==='server'?'other':'server'});
    else return false;
    return true;
  };
  await api.click('永久删除');
  expect(api.calls.filter(c=>c.method==='DELETE')).toHaveLength(reason==='404'?1:0);
  expect(api.badges()).toEqual([['ABC-123','exists']]);
  expect(api.ui.querySelector('.ec-confirm')).toBeNull();
});

it.each(['size','source','path','parts','missing','different-name','no-details','pending','malformed'])('allows deleting a confirmed library ID with %s metadata', async reason => {
  const item = movie('895','MIDA-895');
  if (reason==='size') delete item.MediaSources[0].Size;
  if (reason==='source') delete item.MediaSources[0].Id;
  if (reason==='path') item.Path = '/other.mkv';
  if (reason==='parts') item.PartCount = 2;
  if (reason==='missing') delete item.MediaSources;
  if (reason==='malformed') item.MediaSources = [null];
  if (reason==='different-name') {
    item.Name = 'Alternate title';
    item.OriginalTitle = 'MIDA-895';
  }
  const api = await boot({items:[item],html:'<p>MIDA-895</p>'});
  api.route = (url,send) => {
    if (url.pathname!=='/Users/U/Items/895') return false;
    if (reason==='no-details') send({},403);
    else if (reason!=='pending') return false;
    return true;
  };
  await api.click('删除',api.doc);
  const box = api.ui.querySelector('.ec-confirm');
  expect(box.textContent).toContain('MIDA-895');
  expect(box.textContent).toContain('ID 895');
  expect(api.calls.every(c=>c.method==='GET')).toBe(true);
  await api.click('永久删除',box);
  expect(api.calls.filter(c=>c.method==='DELETE').map(c=>c.url)).toEqual(['https://one.invalid/Items/895']);
  expect(api.badges()).toEqual([['MIDA-895','missing']]);
});

it('lets the user select another version while the first preview is pending', async () => {
  const api = await boot({items:[movie('1','ABC-123'),movie('2','ABC-123')]});
  api.route = url => url.pathname === '/Users/U/Items/1';
  await api.click('删除',api.doc);
  const rows = api.ui.querySelectorAll('.ec-version');
  expect(rows).toHaveLength(2);
  await api.click('删除',rows[1]);
  expect(api.ui.querySelector('.ec-confirm').textContent).toContain('ID 2');
  await api.click('永久删除');
  expect(api.calls.filter(c=>c.method==='DELETE').map(c=>c.url)).toEqual(['https://one.invalid/Items/2']);
  expect(api.store.get('emby_checker_enhanced_index_cache').entries.map(item=>item.Id)).toEqual(['1']);
});

it('warns about the whole series and offers deletion even without file metadata', async () => {
  const api = await boot({items:[{Id:'s1',Name:'ABC-123',Type:'Series',IsFolder:true}]});
  await api.click('删除',api.doc);
  expect(api.ui.querySelector('.ec-confirm').textContent).toContain('整部剧集');
  await api.click('永久删除');
  expect(api.calls.at(-1).url).toBe('https://one.invalid/Items/s1');
  expect(api.calls.at(-1).method).toBe('DELETE');
});

it('restores versions from a compact snapshot without making network calls', async () => {
  const first = await boot({items:[movie('1','ABC-123'), movie('2','ABC-123')]});
  const cached = first.store.get('emby_checker_enhanced_index_cache');
  expect(cached.entries).toHaveLength(2);
  expect(JSON.stringify(cached)).not.toContain('/media/');
  const restored = await boot({cached});
  expect(restored.calls).toHaveLength(0);
  expect(restored.doc.querySelector('.ec-badge').textContent).toContain('×2');
  const old = await boot({cached:{...cached,schemaVersion:5}, items:[]});
  expect(old.badges()).toEqual([['ABC-123','missing']]);
});

it('uses two clicks, never retries double submissions and updates every copy of the code', async () => {
  const api = await boot({html:'<p>ABC-123</p><p>ABC-123</p><p>ABC-999</p>'});
  const counts = () => [...api.ui.querySelectorAll('.ec-stats strong')].map(el=>el.textContent);
  expect(counts()).toEqual(['1','1','2']);
  await api.click('删除',api.doc);
  const box = api.ui.querySelector('.ec-confirm');
  expect(box.textContent).toContain('/media/ABC-123.mkv');
  expect(box.querySelectorAll('input')).toHaveLength(1);
  expect(box.querySelector('details').open).toBe(false);
  expect(api.calls.some(c=>c.method==='DELETE')).toBe(false);
  const submit = box.querySelector('.danger');
  submit.click();
  submit.click();
  await tick();
  expect(api.calls.filter(c=>c.method==='DELETE')).toHaveLength(1);
  expect(api.badges().every(([,kind])=>kind==='missing')).toBe(true);
  expect(counts()).toEqual(['0','2','2']);
  expect(api.store.get('emby_checker_enhanced_index_cache').entries).toEqual([]);
});

it.each(['cancel','escape','close','during-check'])('cancels removal via %s', async mode=>{
  const api = await boot();
  await api.click('删除',api.doc);
  const box = api.ui.querySelector('.ec-confirm');
  const field = box.querySelector('input');
  field.value = 'temporary-demo';
  let release;
  if (mode==='during-check') {
    api.route = (url,send)=>{
      if (url.pathname !== '/System/Info') return false;
      release = ()=>send({Id:'server'});
      return true;
    };
    await api.click('永久删除');
  }
  if (mode==='escape') api.doc.dispatchEvent(new api.doc.defaultView.KeyboardEvent('keydown',{key:'Escape'}));
  else if (mode==='close') box.querySelector('.ec-icon-btn').click();
  else await api.click('取消',box);
  release?.();
  await tick();
  expect(field.value).toBe('');
  expect(box.isConnected).toBe(false);
  expect(api.calls.some(c=>c.method==='DELETE')).toBe(false);
  expect(JSON.stringify([...api.store])).not.toContain('temporary-demo');
});

it('uses a temporary key only for the final checks and selected deletion, and reports denial', async () => {
  const api = await boot();
  await api.click('删除',api.doc);
  api.ui.querySelector('.ec-temp input').value = 'temp-only';
  api.route = (_,send,r)=>{ if (r.method==='DELETE') { send({},403); return true; } };
  await api.click('永久删除');
  expect(api.calls.slice(-2).map(c=>c.headers['X-Emby-Token'])).toEqual(Array(2).fill('temp-only'));
  expect(api.calls.filter(c=>c.method==='DELETE')).toHaveLength(1);
  expect(api.ui.querySelector('.ec-toast--error').textContent).toContain('403');
  expect(api.badges()).toEqual([['ABC-123','exists']]);
  expect(JSON.stringify([...api.store])).not.toContain('temp-only');
  await api.click('删除',api.doc);
  expect(api.ui.querySelector('.ec-temp input').value).toBe('');
  expect(api.calls.at(-1).headers['X-Emby-Token']).toBe('private-demo-key');
});

it('shows all available paths for a multi-source item and deletes it by ID', async () => {
  const api = await boot();
  await api.click('版本',api.doc);
  const changed = movie('1','ABC-123');
  changed.MediaSources.push({...changed.MediaSources[0],Id:'alternative',Path:'/alternative.mkv'});
  api.items = [changed];
  await api.click('删除',api.ui.querySelector('.ec-version'));
  const box = api.ui.querySelector('.ec-confirm');
  expect(box.textContent).toContain('多个媒体源');
  expect(box.textContent).toContain('/media/ABC-123.mkv');
  expect(box.textContent).toContain('/alternative.mkv');
  expect(api.calls.every(c=>c.method==='GET')).toBe(true);
  await api.click('永久删除',box);
  expect(api.calls.filter(c=>c.method==='DELETE').map(c=>c.url)).toEqual(['https://one.invalid/Items/1']);
});

it('keeps the dashboard compact and persists docking, hiding and restoring', async () => {
  const api = await boot();
  const panel = api.ui.querySelector('.ec-panel');
  const press = label=>api.ui.querySelector('[aria-label="'+label+'"]').click();
  expect(panel.style.width).toBe('300px');
  expect(panel.querySelector('.ec-panel-branding').open).toBe(false);
  expect(panel.querySelector('.ec-panel-footer').children).toHaveLength(4);
  press('折叠面板');
  expect(panel.querySelector('.ec-panel-body').hidden).toBe(true);
  press('展开面板');
  press('停靠 / 展开面板');
  expect(api.store.get('emby_checker_enhanced_panel_state').docked).toBe(true);
  panel.querySelector('.ec-panel-header').click();
  press('隐藏面板');
  expect(panel.hidden).toBe(true);
  api.ui.querySelector('.ec-reopen-btn').click();
  expect(panel.hidden).toBe(false);
  press('设置');
  expect(panel.style.width).toBe('360px');
  expect(panel.querySelector('.ec-settings-panel').textContent).toContain('清空缓存');
});

it('rejects a change of saved configuration from another tab while confirming', async () => {
  const api = await boot();
  await api.click('删除',api.doc);
  api.store.get('emby_checker_enhanced_settings').emby.serverUrl = 'https://other.invalid';
  await api.click('永久删除');
  expect(api.calls.some(c=>c.method==='DELETE')).toBe(false);
  expect(api.ui.querySelector('.ec-confirm')).toBeNull();
});

it('ignores a late file preview after switching the active server', async () => {
  const api = await boot();
  let release;
  api.route = (url,send) => {
    if (url.host !== 'one.invalid' || !url.pathname.endsWith('/Items/1')) return false;
    release = () => send(movie('1','ABC-123'));
    return true;
  };
  await api.click('删除',api.doc);
  expect(api.ui.querySelector('.ec-confirm .danger')).toBeTruthy();
  api.menus['配置 Emby 连接']();
  const [address,key] = api.ui.querySelectorAll('.ec-settings-form input');
  address.value = 'https://two.invalid';
  key.value = 'demo-two';
  await api.click('保存设置');
  release();
  await tick();
  expect(api.ui.querySelector('.ec-confirm')).toBeNull();
  expect(api.calls.every(c=>c.method==='GET')).toBe(true);
  expect(api.calls.at(-1).url).toContain('two.invalid');
});
