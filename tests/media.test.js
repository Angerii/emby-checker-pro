import { describe, expect, it } from 'vitest';
import { describeSources, upgradeSignals } from '../src/core/media.js';

const first = item => describeSources(item)[0];

describe('LTX and filename subtitle markers', () => {
  it.each([
    { Tags:['LTX破解'] },
    { Tags:['收藏', 'ltx破解版'] },
    { TagItems:[{Id:1, Name:'LTX破解'}] },
    { Tags:[null, 7], TagItems:[null, {Name:'ＬＴＸ破解'}] }
  ])('reads Emby label shapes without assuming subtitles: %j', item => {
    const source = first(item);
    expect(source).toMatchObject({ltx:true, chinese:false, ltxFrom:['Emby 标签']});
    expect(source.tags).toContain('LTX破解');
    expect(source.info).toContain('LTX破解');
  });

  it.each([
    ['/media/ABC-123_LTX破解-C.mkv', true, true],
    ['C:\\Movies\\ABC-123-LTX破解.mkv', true, false],
    ['/media/ABC-123-C.mkv', false, true],
    ['/media/ABC-123_c_1080p.mp4', false, true],
    ['/media/ABC-123.[C].mkv', false, true],
    ['/media/ABC-123（Ｃ）.mkv', false, true],
    ['/media/ABC-123-LTX破解–C.mkv', true, true],
    ['/media/ABC-123-LTX.mkv', false, false],
    ['C:\\LTX破解-C\\ABC-123.HEVC.AC3.mkv', false, false],
    ['/media/C/ABC-123.uncensored.mkv', false, false],
    ['/media/ABC-123-CD1.mkv', false, false],
    ['/media/ABC-123-CODEC.mkv', false, false],
    ['/media/ABC-123C.mkv', false, false]
  ])('identifies only explicit markers in %s', (Path, ltx, chinese) => {
    const source = first({Path});
    expect(source).toMatchObject({ltx, chinese});
    expect(source.ltxFrom).toEqual(ltx ? ['文件名'] : []);
    expect(source.chineseFrom).toEqual(chinese ? ['文件名 C 标记'] : []);
    expect(source.tags).toContain(ltx ? 'LTX破解' : '未识别 LTX');
    if (chinese) {
      expect(source.subtitleKnown).toBe(true);
      expect(source.tags).toContain('中字（文件名 C 标记）');
      expect(source.info).not.toContain('未报告字幕');
      expect(upgradeSignals('中文字幕', [source]).subtitles).toBe(false);
    }
  });

  it('retains track detection and all positive evidence without duplicate badges', () => {
    const source = first({Tags:['LTX破解'], Path:'/media/ABC-123-LTX破解-C.mkv',
      MediaStreams:[{Type:'Subtitle', Language:'zh-CN', DisplayTitle:'简体中文'}]});
    expect(source.ltxFrom).toEqual(['Emby 标签', '文件名']);
    expect(source.chineseFrom).toEqual(['字幕轨', '文件名 C 标记']);
    expect(source.tags.filter(tag => tag === 'LTX破解')).toHaveLength(1);
    expect(source.tags).toContain('字幕 简体中文');
  });

  it('does not spread merged item labels, paths or streams between files', () => {
    const sources = describeSources({Tags:['LTX破解'], Path:'/fallback-LTX破解-C.mkv',
      MediaStreams:[{Type:'Subtitle', Language:'chi'}],
      MediaSources:[{Path:'/media/ABC-123-LTX破解-C.mkv'}, {Path:'/media/ABC-123.mkv'}, {}]});
    expect(sources.map(({ltx,chinese,itemLtx}) => [ltx,chinese,itemLtx])).toEqual([
      [true,true,true], [false,false,true], [false,false,true]
    ]);
    expect(sources[0].ltxFrom).toEqual(['文件名']);
    expect(sources[2].path).toBe('');
  });

  it('handles missing and malformed optional metadata as unknown', () => {
    const source = first({Tags:'LTX破解', TagItems:{Name:'LTX破解'}, MediaSources:[null], Name:'LTX破解-C'});
    expect(source).toMatchObject({ltx:false, chinese:false, subtitleKnown:false});
    expect(source.tags).toContain('未识别 LTX');
    expect(source.tags).not.toContain('非 LTX');
  });
});
