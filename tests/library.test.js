import { describe, it, expect, vi } from 'vitest';
import { summarize, matchesView, normalizeView, duplicateGroups, estimateSpace, detailQueue } from '../src/core/library.js';
import { indexEmbyItems } from '../src/core/indexer.js';

function movie(Id, Name, Height, chinese=false) {
  return { Id, Name, Type:'Movie', MediaSources:[{ Path:'/media/'+Id+'.mkv', Size:Height*1024,
    MediaStreams:[{Type:'Video', Height}, ...(chinese ? [{Type:'Subtitle', Language:'zh-CN'}] : [])] }] };
}
const low = movie('a','ABC-1',720,true);
const high = movie('b','ABC-0001',2160);
const groupsFor = items => {
  const codes = new Map();
  indexEmbyItems(items,new Map(),new Map(),codes);
  return duplicateGroups(codes);
};

describe('version-aware media filters',()=>{
  it('keeps independent qualities and subtitles on their own sources',()=>{
    const media = summarize([low,high],'4K 中文字幕');
    expect(media.best.quality).toBe('4K');
    expect(media.best.chinese).toBe(false);
    expect(media.upgrade || media.subtitles).toBe(false);
    const action = {kind:'exists',strong:true,media};
    expect(matchesView(action,normalizeView({fourK:true,chinese:true}))).toBe(false);
    expect(matchesView(action,normalizeView({chinese:true}))).toBe(true);
    expect(matchesView(action,normalizeView({fourK:true}))).toBe(true);
  });
  it('suggests upgrades only for known sources',()=>{
    expect(summarize([low],'1080P')).toMatchObject({upgrade:true,subtitles:false});
    expect(summarize([high],'中字')).toMatchObject({upgrade:false,subtitles:true});
    expect(summarize([{}],'4K 中字')).toMatchObject({upgrade:false,subtitles:false});
    expect(summarize([low],'4K',true).upgrade).toBe(false);
  });
  it('uses filename subtitles for filtering and upgrade hints without borrowing from another version',()=>{
    const marked = { ...movie('c','ABC-123',1080), Tags:['LTX破解'] };
    marked.MediaSources[0].Path = '/media/ABC-123-LTX破解-C.mkv';
    const media = summarize([marked,high],'中文字幕');
    expect(media.sources.map(source => [source.ltx,source.chinese])).toEqual([[true,true],[false,false]]);
    expect(media.subtitles).toBe(false);
    const action = {kind:'exists',strong:true,media};
    expect(matchesView(action,normalizeView({chinese:true}))).toBe(true);
    expect(matchesView(action,normalizeView({fourK:true,chinese:true}))).toBe(false);
    expect(matchesView(action,normalizeView({mode:'upgrade'}))).toBe(false);
  });
  it('keeps uncertain cards and ignores incompatible saved filters',()=>{
    const view = normalizeView({mode:'missing',chinese:true,fields:['size','invalid']});
    expect(view.chinese).toBe(false);
    expect(view.fields).toEqual(['size']);
    expect(matchesView({kind:'failed'},view)).toBe(true);
    expect(matchesView({kind:'pending'},view)).toBe(true);
  });
});

describe('duplicate groups',()=>{
  it('deduplicates aliases and IDs, excludes single merged entries',()=>{
    const grouped = groupsFor([low,high,low,{...movie('c','XYZ-888',720),MediaSources:[...low.MediaSources,...high.MediaSources]}]);
    expect(grouped.map(g=>[g.code,g.versions.length])).toEqual([['ABC-001',2]]);
    expect(estimateSpace(grouped,new Map([['a',low],['b',high]]))).toEqual({bytes:720*1024,counted:1});
  });
  it('does not count unknown sizes, shared files, partial or merged entries',()=>{
    const groups = groupsFor([low,high]);
    for (const other of [null,low,{...high,IsMultiPart:true},{...high,MediaSources:[...high.MediaSources,...low.MediaSources]},movie('c','ABC-1',0)]) {
      expect(estimateSpace(groups,new Map([['a',low],['b',other]]))).toEqual({bytes:0,counted:0});
    }
  });
});

it('coalesces requests, caps concurrency and discards old queued or in-flight results',async()=>{
  let release;
  const load = vi.fn(id=>new Promise(resolve=>{release=()=>resolve({Id:id});}));
  const q = detailQueue(load,1);
  const old = q.get('a');
  expect(q.get('a')).toBe(old);
  const queued = q.get('b');
  await Promise.resolve();
  expect(load).toHaveBeenCalledTimes(1);
  q.clear();
  release();
  expect(await old).toBeNull();
  expect(await queued).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
  load.mockResolvedValue({Id:'a',Name:'new'});
  expect((await q.get('a')).Name).toBe('new');
});
