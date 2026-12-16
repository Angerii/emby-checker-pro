// ==UserScript==
// @name         JavBus / JavDB / Sehuatang Emby Checker Pro
// @namespace    https://github.com/jcjyxjs/javbus_emby_checker
// @version      1.12.1
// @description  检测 JavBus、JavDB、色花堂页面中的番号是否已存在于 Emby 库中
// @author       Angerii (based on jcjyxjs/javbus_emby_checker)
// @license      MIT
// @homepageURL  https://github.com/Angerii/emby-checker-pro
// @supportURL   https://github.com/Angerii/emby-checker-pro/issues
// @updateURL    https://github.com/Angerii/emby-checker-pro/releases/latest/download/content.meta.js
// @downloadURL  https://github.com/Angerii/emby-checker-pro/releases/latest/download/content.user.js
// @match        https://javbus.com/*
// @match        https://www.javbus.com/*
// @match        https://javdb.com/*
// @match        https://www.javdb.com/*
// @match        https://www.sehuatang.net/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @connect      127.0.0.1
// @connect      *
// @noframes
// @run-at       document-idle
// ==/UserScript==
(() => {
  // src/core/matcher.js
  var TOKEN = /(?:^|[^a-z0-9])(?:(FC2(?:[-\s_]?PPV)?)[-\s_]?(\d{5,8})|(HEYZO)[-\s_]?(\d{3,6})|([a-z]{2,10})([-\s_]*)(\d{1,6}))(?![a-z0-9])/gi;
  var BLOCKED = /* @__PURE__ */ new Set(["HD", "FHD", "UHD", "SD", "VR", "HDR", "HEVC", "AV", "PPV", "HEYZO", "MP", "GB", "FPS", "STAGE", "MOVIE", "PART", "VOL", "YEAR", "EPISODE", "DISC", "CD"]);
  var CONTAINS_SCAN_MAX_SIZE = 5e3;
  function extractAllCodes(text, generic = true) {
    const result = /* @__PURE__ */ new Map();
    for (const m of normalizeText(text).matchAll(TOKEN)) {
      const prefix = m[1] ? "FC2-PPV" : m[3] || m[5];
      if (m[5] && (BLOCKED.has(prefix.toUpperCase()) || !m[6] && m[7].length < 2 || generic && !/[-_]/.test(m[6]) && prefix !== prefix.toUpperCase())) continue;
      const code = buildCode(prefix, m[2] || m[4] || m[7]);
      result.set(code.full, code);
    }
    return [...result.values()];
  }
  function extractLeadingCode(text) {
    const value = normalizeText(text);
    const first = value.matchAll(TOKEN).next().value;
    return first?.index === 0 ? extractCode(first[0])?.full ?? null : null;
  }
  function extractCode(title) {
    return extractAllCodes(title, false)[0] || null;
  }
  function buildCode(prefix, number) {
    const normalizedPrefix = normalizeCodePrefix(prefix);
    const rawNumber = String(number).replace(/\D/g, "");
    if (!normalizedPrefix || !rawNumber) {
      return null;
    }
    const canonicalNumber = rawNumber.replace(/^0+/, "") || "0";
    const paddedNumber = canonicalNumber.length < 3 ? canonicalNumber.padStart(3, "0") : canonicalNumber;
    return {
      prefix: normalizedPrefix,
      number: rawNumber,
      canonicalNumber,
      full: `${normalizedPrefix}-${paddedNumber}`,
      variants: buildCodeVariants(normalizedPrefix, rawNumber)
    };
  }
  function normalizeCodePrefix(prefix) {
    return String(prefix).toUpperCase().replace(/[_\s]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  }
  function buildCodeVariants(prefix, number) {
    const canonicalNumber = number.replace(/^0+/, "") || "0";
    const paddedNumber = canonicalNumber.length < 3 ? canonicalNumber.padStart(3, "0") : canonicalNumber;
    const compactPrefix = prefix.replace(/[^A-Z0-9]/g, "");
    const variants = /* @__PURE__ */ new Set([
      `${prefix}-${number}`,
      `${prefix}-${canonicalNumber}`,
      `${prefix}-${paddedNumber}`,
      `${compactPrefix}${number}`,
      `${compactPrefix}${canonicalNumber}`,
      `${compactPrefix}${paddedNumber}`
    ]);
    return Array.from(variants);
  }
  function addCodeIndexEntries(codeIndex, code, itemInfo) {
    if (!code) {
      return;
    }
    for (const key of code.variants) {
      const versions = codeIndex.get(key) || [];
      if (!versions.some((item) => item.id === itemInfo.id)) versions.push(itemInfo);
      codeIndex.set(key, versions);
    }
  }
  function findCodeIndexMatch(codeIndex, code) {
    if (!code || !codeIndex) return null;
    for (const key of [code.full, ...code.variants]) {
      const versions = codeIndex.get(key);
      if (versions?.length) return {
        item: versions[0],
        versions,
        code: code.full,
        matchType: key === code.full ? "code_exact" : "code_normalized"
      };
    }
    return null;
  }
  function normalizeText(text) {
    if (!text) return "";
    return text.replace(/\u00A0/g, " ").replace(/[【】《》「」『』]/g, " ").replace(/[()（）[\]［］]/g, " ").replace(/\s+/g, " ").trim();
  }
  function normalizeLookupKey(title) {
    const code = extractCode(title);
    return code ? code.full : cleanTitleForMatch(title);
  }
  function cleanTitleForMatch(title) {
    if (!title) {
      return "";
    }
    return normalizeText(title).toLowerCase().replace(/(^|\s)((?:19|20)\d{2})(?=\s|[:：]|$)/g, (match, gap, year, offset, value) => {
      const previous = value.slice(0, offset).match(/(?:^|[^a-z0-9])([a-z]{2,10})$/i)?.[1];
      return previous && extractCode(previous + " " + year) ? match : " ";
    }).replace(/[:：]/g, "").replace(/\s+/g, " ").trim();
  }
  function checkMovieExists(embyCache, title, options = {}) {
    const hasIndex = Boolean(
      embyCache?.exactIndex?.size || embyCache?.cleanIndex?.size || embyCache?.codeIndex?.size
    );
    const cacheExpired = Date.now() - embyCache.lastUpdate > embyCache.cacheDuration;
    if (!hasIndex || !options.allowStale && cacheExpired) {
      return { exists: false, needRefresh: true };
    }
    const searchTitle = normalizeText(title);
    const lowerSearch = searchTitle.toLowerCase();
    const searchCode = extractCode(searchTitle);
    if (searchCode) {
      const match = findCodeIndexMatch(embyCache.codeIndex, searchCode);
      if (match) return { exists: true, ...match, needRefresh: false };
      const exact2 = embyCache.exactIndex.get(lowerSearch);
      if (exact2 && extractCode(exact2.name)?.full === searchCode.full) {
        return { exists: true, item: exact2, needRefresh: false, matchType: "exact" };
      }
      return { exists: false, needRefresh: Boolean(options.allowStale && cacheExpired) };
    }
    const cleanSearch = cleanTitleForMatch(searchTitle);
    const exact = embyCache.exactIndex.get(lowerSearch);
    const item = exact || embyCache.cleanIndex.get(cleanSearch);
    if (item) return { exists: true, item, needRefresh: false, matchType: exact ? "exact" : "clean" };
    const containsScanMaxSize = options.containsScanMaxSize ?? CONTAINS_SCAN_MAX_SIZE;
    if (embyCache.cleanIndex.size > containsScanMaxSize && !options.forceContainsScan) {
      if (options.allowStale && cacheExpired) {
        return { exists: false, needRefresh: true };
      }
      return { exists: false, needRefresh: false };
    }
    for (const [key, value] of embyCache.cleanIndex) {
      if (cleanSearch.length >= 4 && key.includes(cleanSearch)) {
        return { exists: true, item: value, needRefresh: false, matchType: "contains" };
      }
    }
    if (options.allowStale && cacheExpired) {
      return { exists: false, needRefresh: true };
    }
    return { exists: false, needRefresh: false };
  }

  // src/core/media.js
  function hasLtx(value) {
    return typeof value === "string" && /ltx\s*破解/i.test(value.normalize("NFKC"));
  }
  function itemHasLtx(item) {
    const tags = Array.isArray(item.Tags) ? item.Tags : [];
    const names = Array.isArray(item.TagItems) ? item.TagItems.map((tag) => tag?.Name) : [];
    return [...tags, ...names].some(hasLtx);
  }
  function filenameMarkers(path) {
    const filename = String(path).split(/[\\/]/).pop().normalize("NFKC").replace(/[‐‑‒–—−]/g, "-");
    return { ltx: hasLtx(filename), chinese: /(?:^|[-_.\s()[\]【】（）])c(?=$|[-_.\s()[\]【】（）])/i.test(filename) };
  }
  function describeSources(item) {
    const media = Array.isArray(item.MediaSources) ? item.MediaSources.filter(Boolean) : [];
    const sources = media.length ? media : [item];
    const itemLtx = itemHasLtx(item);
    return sources.map((source) => {
      const reported = source.MediaStreams || (sources.length === 1 ? item.MediaStreams : null);
      const streams = Array.isArray(reported) ? reported.filter(Boolean) : [];
      const video = streams.find((stream) => stream.Type === "Video" && !stream.IsExternal) || {};
      const fallback = sources.length === 1 ? item : {};
      const height = Number(video.Height || source.Height || fallback.Height) || 0;
      const width = Number(video.Width || source.Width || fallback.Width) || 0;
      const size = Number(source.Size || fallback.Size) || 0;
      const subtitles = streams.filter((stream) => stream.Type === "Subtitle");
      const labels = subtitles.map((stream) => stream.DisplayTitle || stream.Language || "未知语言");
      const rate = Number(source.Bitrate || video.BitRate || fallback.Bitrate);
      const path = source.Path || fallback.Path || "";
      const markers = filenameMarkers(path);
      const ltxFrom = [sources.length === 1 && itemLtx && "Emby 标签", markers.ltx && "文件名"].filter(Boolean);
      const ltx = ltxFrom.length > 0;
      const trackChinese = subtitles.some((s) => /^(zh|chi|zho)(-|_|$)/i.test(s.Language || "") || /中文|简体|繁体|簡體|繁體|中字|Chinese/i.test(s.DisplayTitle || ""));
      const chineseFrom = [trackChinese && "字幕轨", markers.chinese && "文件名 C 标记"].filter(Boolean);
      const chinese = chineseFrom.length > 0;
      const labelsByType = [
        ltx ? "LTX破解" : "未识别 LTX",
        width && height ? width + "×" + height : height ? height + "p" : "分辨率未知",
        String(video.Codec || "").toUpperCase() || "编码未知",
        size > 0 ? (size / 2 ** 30).toFixed(2) + " GiB" : "大小未知",
        rate > 0 ? (rate / 1e6).toFixed(1) + " Mbps" : "",
        labels.length ? "字幕 " + labels.join(" / ") : markers.chinese ? "" : "未报告字幕",
        markers.chinese && !trackChinese ? "中字（文件名 C 标记）" : ""
      ].filter(Boolean);
      const pixels = height >= 2160 || width >= 3840 ? 2160 : height >= 1080 || width >= 1920 ? 1080 : height || (width >= 1280 ? 720 : 0);
      const quality = pixels === 2160 ? "4K" : pixels ? pixels + "P" : "";
      const tags = [...quality ? [quality] : [], ...labelsByType];
      return {
        info: labelsByType.join(" · "),
        tags,
        height,
        width,
        pixels,
        quality,
        size,
        ltx,
        ltxFrom,
        itemLtx,
        chinese,
        chineseFrom,
        subtitleKnown: chinese || Array.isArray(reported) && streams.length > 0,
        path
      };
    });
  }
  function upgradeSignals(text, sources) {
    const target = /(?:^|[^a-z0-9])(?:4k|2160p|uhd)(?![a-z0-9])/i.test(text) ? 2160 : /(?:^|[^a-z0-9])1080p(?![a-z0-9])/i.test(text) ? 1080 : 0;
    const upgrade = !!target && sources.length > 0 && sources.every((s) => s.pixels > 0 && s.pixels < target);
    const subtitles = /中字|中文(?:字|硬|软|軟)幕|简体|繁体|簡體|繁體/.test(text) && sources.length > 0 && sources.every((s) => s.subtitleKnown && !s.chinese);
    const higher = !!target && sources.some((source) => source.pixels > target);
    return { target, upgrade, subtitles, higher };
  }
  function qualityHint(text, sources) {
    const { target, upgrade, subtitles, higher } = upgradeSignals(text, sources);
    const hints = [];
    if (upgrade) hints.push("页面标注 " + target + "p，可能可升级");
    if (higher) hints.push("本地已有更高分辨率版本");
    if (subtitles) hints.push("页面标注中字，可核对字幕");
    return hints.join(" · ");
  }
  async function deleteLibraryItem({ itemId, serverId, check, getServer, remove }) {
    const denied = () => {
      throw new Error("服务器或选中的条目已变化，请刷新后重新确认。");
    };
    if (!itemId || !serverId || !check()) denied();
    const server = await getServer();
    if (!check() || server?.Id !== serverId) denied();
    const status = await remove(itemId);
    if (status === 401 || status === 403) throw new Error("删除被拒绝（HTTP " + status + "），请核对密钥和删除权限。");
    if (status !== 200 && status !== 204) throw new Error("删除未确认（HTTP " + status + "），请在 Emby 中核对。");
    return check();
  }

  // src/core/library.js
  var modes = { all: "全部", exists: "已入库", missing: "未入库", upgrade: "可洗版", duplicates: "重复版本" };
  function normalizeView(value = {}) {
    const mode = Object.keys(modes).includes(value.mode) ? value.mode : "all";
    return {
      mode,
      fourK: mode !== "missing" && !!value.fourK,
      chinese: mode !== "missing" && !!value.chinese,
      fields: ["quality", "subtitles", "size"].filter((key) => !Array.isArray(value.fields) || value.fields.includes(key))
    };
  }
  function summarize(items, text, incomplete = false) {
    const sources = items.flatMap(describeSources);
    const best = [...sources].sort((a, b) => b.pixels - a.pixels || Number(b.chinese) - Number(a.chinese) || b.size - a.size)[0];
    const signals = upgradeSignals(text, incomplete ? [] : sources);
    const date = items.length === 1 && items[0].DateCreated?.match?.(/^\d{4}-\d{2}-\d{2}/)?.[0];
    return { sources, best, date, incomplete, ...signals };
  }
  function needsMedia(view) {
    return view.mode === "upgrade" || view.fourK || view.chinese;
  }
  function matchesView(action, view) {
    if (action.kind === "missing") return !needsMedia(view) && ["missing", "all"].includes(view.mode);
    if (!action.strong) return true;
    if (view.mode === "missing" || view.mode === "duplicates" && action.result.versions.length < 2) return false;
    const media = action.media;
    if (!media || media.incomplete) return true;
    if (view.mode === "upgrade" && !media.upgrade && !media.subtitles) return false;
    return media.sources.some((s) => (!view.fourK || s.pixels >= 2160) && (!view.chinese || s.chinese));
  }
  function duplicateGroups(index) {
    const groups = [];
    for (const [code, versions] of index) {
      if (versions.length < 2 || !code.includes("-") || extractCode(code)?.full !== code) continue;
      groups.push({ code, versions });
    }
    return groups.sort((a, b) => b.versions.length - a.versions.length || a.code.localeCompare(b.code));
  }
  function gib(bytes) {
    return (bytes / 2 ** 30).toFixed(2) + " GiB";
  }
  function estimateSpace(groups, records) {
    const seenIds = /* @__PURE__ */ new Set(), seenPaths = /* @__PURE__ */ new Set(), conflicts = /* @__PURE__ */ new Set();
    const rows = groups.map(({ versions }) => versions.map(({ id, type }) => {
      const item = records.get(id);
      const sources = item ? describeSources(item) : [];
      for (const { path } of sources) {
        if (seenPaths.has(path)) conflicts.add(path);
        seenPaths.add(path);
      }
      const [file] = sources;
      if (type !== "Movie" || item?.IsMultiPart || item?.PartCount > 1 || sources.length !== 1 || !file.path || !(file.size > 0) || seenIds.has(id)) return null;
      seenIds.add(id);
      return file;
    }));
    let bytes = 0, counted = 0;
    for (const row of rows) {
      if (row.some((file) => !file || conflicts.has(file.path))) continue;
      const sizes = row.map((file) => file.size);
      bytes += sizes.reduce((a, b) => a + b, 0) - Math.max(...sizes);
      counted++;
    }
    return { bytes, counted };
  }
  function detailQueue(load, limit = 4) {
    const cache = /* @__PURE__ */ new Map(), queue = [];
    let active = 0, generation = 0;
    function pump() {
      while (active < limit && queue.length) {
        const { id, resolve, reject, epoch } = queue.shift();
        active++;
        Promise.resolve().then(() => epoch === generation ? load(id) : null).then((item) => {
          if (epoch !== generation) return resolve(null);
          if (item?.Id !== id) throw new Error("条目信息已变化，请刷新索引");
          resolve(item);
        }).catch((error) => {
          if (epoch === generation) cache.delete(id);
          reject(error);
        }).finally(() => {
          active--;
          pump();
        });
      }
    }
    return {
      get(id, priority = false) {
        if (!cache.has(id)) {
          const promise = new Promise((resolve, reject) => queue.push({ id, resolve, reject, epoch: generation }));
          cache.set(id, promise);
        }
        if (priority) {
          const at = queue.findIndex((job) => job.id === id);
          if (at > 0) queue.unshift(...queue.splice(at, 1));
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

  // src/ui/elements.js
  var paths = {
    play: "M5 5v14l12-7z M18 5l4 7-4 7",
    close: "M6 6l12 12M6 18 18 6",
    check: "M4 12l5 5L20 6",
    circle: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
    warn: "M12 3 2 20h20z M12 9v4m0 3v.2",
    info: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 11v5m0-9v.2",
    trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7",
    settings: "M3 7h4m4 0h10M3 17h10m4 0h4 M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    dock: "M3 4h18v16H3zM15 4v16M7 9l3 3-3 3",
    down: "m6 9 6 6 6-6",
    fold: "M5 12h14",
    expand: "M5 12h14M12 5v14",
    refresh: "M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6m-5 5a8 8 0 0 0 14 4l3-3m0 6v-6h-6",
    copy: "M9 8h11v13H9zM5 16H4V3h11v2",
    scan: "M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M2 12h20",
    hide: "M3 3l18 18M9 5.5Q16 4 22 12l-3 4M6 7l-4 5q6 9 14 6M10 10a3 3 0 0 0 4 4",
    eye: "M2 12Q12-2 22 12 12 26 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    layers: "M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5",
    open: "M13 4h7v7M20 4 10 14M9 5H4v15h15v-5"
  };
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    for (const [attr, value] of Object.entries({
      viewBox: "0 0 24 24",
      width: 16,
      height: 16,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true"
    })) svg.setAttribute(attr, value);
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", paths[name]);
    svg.append(path);
    return svg;
  }

  // src/ui/library-view.js
  function mediaLine(media, fields) {
    const line = el("span", "ec-summary");
    const source = media.best;
    if (source) {
      if (fields.includes("quality")) line.append(el("span", "", source.quality || "画质未知"));
      if (source.ltx || source.itemLtx) {
        const ltx = el("span", "", source.ltx ? "LTX破解" : "LTX 标记（条目）");
        ltx.title = source.ltx ? "识别依据：" + source.ltxFrom.join("、") : "Emby 条目标签含 LTX破解，合并媒体源的具体文件尚不明确";
        line.append(ltx);
      }
      if (fields.includes("subtitles")) {
        const subtitles = el("span", "", source.chinese ? "中字" : "未报中字");
        subtitles.title = source.chinese ? "识别依据：" + source.chineseFrom.join("、") : "未识别到中文字幕轨或文件名的独立 C 标记，可能仍有硬字幕";
        line.append(subtitles);
      }
      if (fields.includes("size") && source.size > 0) line.append(el("span", "", gib(source.size)));
    }
    if (media.incomplete) line.append(el("span", "ec-signal", "详情不全"));
    if (media.upgrade) line.append(el("span", "ec-signal", "可升级"));
    if (media.higher) line.append(el("span", "", "本地更高清"));
    if (media.subtitles) line.append(el("span", "ec-signal", "可补中字"));
    return line;
  }
  function viewControls({ view, change, button, duplicates }) {
    const root = el("div", "ec-library-tools");
    const filters = el("details", "ec-filters");
    const label = el("summary");
    const caption = el("span");
    label.append(icon("settings"), "列表筛选", caption, icon("down"));
    const choices = el("div", "ec-choices");
    const modesUI = Object.entries(modes).map(([key, name]) => {
      const control = button(name, () => change({ ...view, mode: key }));
      control.dataset.mode = key;
      choices.append(control);
      return control;
    });
    const toggles = [];
    function options(title, entries, fields) {
      const row = el("div", "ec-options");
      row.append(el("span", "ec-muted", title));
      for (const [key, name] of entries) {
        const wrapper = el("label");
        const input = el("input");
        input.type = "checkbox";
        input.name = key;
        input.onchange = () => {
          const next = normalizeView(view);
          if (fields) next.fields = input.checked ? [...next.fields, key] : next.fields.filter((f) => f !== key);
          else next[key] = input.checked;
          change(next);
        };
        toggles.push(() => {
          input.disabled = !fields && view.mode === "missing";
          input.checked = fields ? view.fields.includes(key) : view[key];
        });
        wrapper.append(input, name);
        row.append(wrapper);
      }
      return row;
    }
    const note = el("div", "ec-muted");
    note.setAttribute("aria-live", "polite");
    filters.append(
      label,
      choices,
      options("本地版本", [["fourK", "4K"], ["chinese", "中字"]], false),
      options("徽章显示", [["quality", "画质"], ["subtitles", "字幕"], ["size", "大小"]], true),
      note
    );
    const manage = button("重复管理", duplicates, "", "layers");
    root.append(filters, manage);
    function sync() {
      caption.textContent = [modes[view.mode], view.fourK && "4K", view.chinese && "中字"].filter(Boolean).join(" · ");
      for (const control of modesUI) control.setAttribute("aria-pressed", String(view.mode === control.dataset.mode));
      toggles.forEach((update) => update());
    }
    sync();
    return { root, filters, note, sync, manage };
  }
  function duplicateCenter({ box, groups, load, active, button, show }) {
    box.classList.add("ec-center");
    if (!groups.length) {
      box.append(el("p", "ec-hint", "当前媒体库范围内没有同番号的重复条目。"));
      return;
    }
    const ids = [...new Set(groups.flatMap((group) => group.versions.map((v) => v.id)))];
    const records = /* @__PURE__ */ new Map();
    const stats = el("div", "ec-stats");
    function metric(label, value) {
      const cell = el("div"), number = el("strong", "", value);
      cell.append(el("span", "", label), number);
      stats.append(cell);
      return number;
    }
    metric("重复番号", groups.length);
    metric("涉及条目", ids.length);
    const estimate = metric("预计可释放", "—");
    const toolbar = el("div", "ec-center-bar");
    const search = el("input", "ec-settings-input");
    search.type = "search";
    search.placeholder = "搜索番号";
    search.setAttribute("aria-label", "搜索番号");
    const sort = el("select");
    sort.setAttribute("aria-label", "排序方式");
    const sorts = ["版本最多", "番号排序", "文件最大", "画质最高"];
    for (const title of sorts) sort.append(el("option", "", title));
    const help = el("div", "ec-muted", "同番号的独立条目分为一组。合并媒体源仍算一个条目。");
    const list = el("div", "ec-group-list");
    const pager = el("div", "ec-pager");
    const pageSize = 8;
    let page = 0, scanning = false, scanned = false;
    function draw() {
      const query = search.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
      const filtered = groups.filter((g) => g.code.replaceAll("-", "").includes(query));
      if (sort.selectedIndex === 1) filtered.sort((a, b) => a.code.localeCompare(b.code));
      if (sort.selectedIndex >= 2) {
        const key = sort.selectedIndex === 2 ? "size" : "pixels";
        filtered.sort((a, b) => (b[key] || 0) - (a[key] || 0));
      }
      list.replaceChildren();
      for (const group of filtered.slice(page * pageSize, (page + 1) * pageSize)) {
        const row = button("", () => show(group), "ec-group");
        const info = [group.pixels ? group.pixels === 2160 ? "4K" : group.pixels + "P" : "", group.size ? gib(group.size) : ""].filter(Boolean);
        row.append(
          el("strong", "", group.code),
          el("span", "ec-muted", info.join(" · ")),
          el("span", "ec-amount", group.versions.length + " 个版本"),
          icon("down")
        );
        list.append(row);
      }
      if (!filtered.length) list.append(el("p", "ec-muted", "没有匹配的番号"));
      const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
      const prev = button("上一页", () => {
        page--;
        draw();
      });
      const next = button("下一页", () => {
        page++;
        draw();
      });
      prev.disabled = !page;
      next.disabled = page + 1 >= pages;
      pager.replaceChildren(prev, el("span", "ec-muted", page + 1 + " / " + pages), next);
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
            if (item) records.set(id, item);
          } catch {
          }
          if (!active()) return;
          analyze.textContent = ++done + " / " + ids.length;
        }
      }
      await Promise.all(Array.from({ length: 3 }, worker));
      if (!active()) return;
      for (const group of groups) {
        const sources = group.versions.flatMap((v) => records.has(v.id) ? describeSources(records.get(v.id)) : []);
        group.size = Math.max(0, ...sources.map((s) => s.size));
        group.pixels = Math.max(0, ...sources.map((s) => s.pixels));
      }
      const result = estimateSpace(groups, records);
      estimate.textContent = result.counted ? gib(result.bytes) : "—";
      help.textContent = "估算覆盖 " + result.counted + "/" + groups.length + " 组，按每组保留最大文件计算。排除路径重复、资料不全、剧集及多源条目。";
      analyze.textContent = "分析完成";
      scanned = true;
      draw();
    }
    const analyze = button("分析容量", scan, "", "scan");
    search.oninput = () => {
      page = 0;
      draw();
    };
    sort.onchange = () => {
      page = 0;
      draw();
      if (sort.selectedIndex >= 2) void scan();
    };
    toolbar.append(search, sort, analyze);
    box.append(stats, toolbar, help, list, pager);
    draw();
  }

  // src/ui/panel.css
  var panel_default = ":host {\n  all:initial; color-scheme:light dark;\n  --bg:#fff; --soft:#f3f7f7; --fg:#172b30; --muted:#596e75; --line:#dfe8e9;\n  --accent:#0d9488; --teal:#086b62; --tint:#e4f7f3; --green:#14835d; --orange:#ae580b;\n  --red:#b63a45; --pink:#fff0f1; --shadow:0 14px 42px #122d3821,0 2px 8px #122d380d;\n  font:13px/1.5 'Segoe UI',system-ui,'Microsoft YaHei',sans-serif; color:var(--fg);\n  font-variant-numeric:tabular-nums; text-align:left; overflow-wrap:anywhere;\n}\n@media(prefers-color-scheme:dark) {\n  :host { --bg:#171c21; --soft:#222a30; --fg:#eff6f7; --muted:#afbec5; --line:#344047;\n    --teal:#63dece; --tint:#143932; --green:#61dfad; --orange:#ffb66c;\n    --red:#ff959c; --pink:#43252c; --shadow:0 14px 44px #0006 }\n}\n* { box-sizing:border-box; scrollbar-width:thin; scrollbar-color:var(--line) transparent }\n[hidden] { display:none !important }\nsvg { display:block; flex:none; pointer-events:none }\nbutton, input, textarea { font:inherit; color:inherit; min-width:0 }\nbutton, summary { cursor:pointer; user-select:none }\nbutton { background:var(--bg); border:1px solid var(--line); border-radius:8px; display:inline-flex;\n  align-items:center; justify-content:center; gap:6px; min-height:34px; padding:6px 9px;\n  font-size:12px; font-weight:600; transition:color .16s, background .16s, border-color .16s }\nbutton:disabled { opacity:.5; cursor:not-allowed }\nbutton:not(:disabled):hover,button[aria-pressed=true] { background:var(--tint); color:var(--teal); border-color:var(--accent) }\nbutton.primary, .ec-reopen-btn { color:white; background:#087e73; border-color:transparent }\nbutton.primary:not(:disabled):hover,.ec-reopen-btn:not(:disabled):hover { color:white; background:#07685f }\nbutton.danger-soft { color:var(--red); border-color:transparent; background:var(--pink) }\nbutton.danger,button.danger-soft:not(:disabled):hover { background:#c53241; color:white; border-color:transparent }\nbutton.danger:not(:disabled):hover { background:#ac2031; color:white; border-color:transparent }\n:focus-visible { outline:2px solid var(--accent); outline-offset:2px }\n.ec-panel,.ec-confirm,.ec-toast { background:var(--bg); color:var(--fg); border:1px solid var(--line);\n  border-radius:16px; box-shadow:var(--shadow); animation:appear .18s ease }\n.ec-panel,.ec-reopen-btn,.ec-toast-container { position:fixed; z-index:2147483647 }\n.ec-panel { overflow:auto; overscroll-behavior:contain; max-height:calc(100dvh - 16px); max-width:calc(100vw - 16px) }\n.ec-panel-header,.ec-dialog-head,.ec-panel-header-left,.ec-panel-header-tools,.ec-status,.ec-settings-input-row,.ec-warning,.ec-toast,summary { display:flex; align-items:center; gap:8px }\n.ec-panel-header,.ec-dialog-head { justify-content:space-between; font-size:15px; font-weight:650 }\n.ec-panel-header { padding:12px 12px 10px 15px; cursor:grab; user-select:none; touch-action:none; background:var(--bg) }\n.ec-panel-header:active { cursor:grabbing }\n.ec-panel-header-tools { gap:1px }\n.ec-brand { display:grid; place-items:center; background:var(--accent); color:white; width:26px; height:26px; border-radius:8px }\n.ec-icon-btn { border:0; color:var(--muted); min-height:28px; width:28px; padding:5px; background:transparent }\n.ec-panel-body,.ec-panel-footer { padding:0 15px }\n.ec-status { color:var(--muted); font-size:12px; margin:0 0 12px }\n.ec-status::before { content:''; width:7px; height:7px; border-radius:50%; background:currentColor; margin-left:2px; flex:none }\n.ec-status svg,.ec-panel-footer button:disabled.ec-loading svg { animation:spin .9s linear infinite }\n.success,.ec-status-value-success { color:var(--green) }\n.warn,.ec-note,.ec-status-value-warn { color:var(--orange) }\n.error,.ec-status-value-error { color:var(--red) }\n.ec-stats { padding:10px 0; display:grid; grid-template-columns:repeat(3,1fr); background:var(--soft); border-radius:11px; margin-bottom:10px }\n.ec-stats div { display:grid; gap:2px; text-align:center; color:var(--muted); font-size:12px }\n.ec-stats div+div { border-left:1px solid var(--line) }\n.ec-stats strong { color:var(--fg); font:650 22px/1.25 'Segoe UI',system-ui,sans-serif }\n.ec-stats div:first-child strong { color:var(--green) }\n.ec-stats div:nth-child(2) strong { color:var(--orange) }\n.ec-status-row-wrapper { display:flex; align-items:baseline; justify-content:space-between; gap:10px; font-size:12px; padding:3px 0 }\n.ec-status-row-label { flex:none; color:var(--muted) }\n.ec-status-row-value { text-align:right; font-weight:550 }\n.ec-panel-footer,.ec-settings-actions,.ec-import-actions { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px }\n.ec-panel-footer { margin:12px 0 14px }\n.ec-library-tools { margin:10px 15px; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; align-items:start }\n.ec-filters { min-width:0; background:var(--soft); border-radius:9px }\n.ec-filters summary { padding:8px; gap:4px; font-weight:600; color:var(--fg); min-height:34px }\n.ec-filters summary span { color:var(--teal); text-align:right }\n.ec-filters[open] { grid-column:1/-1; padding:0 3px 9px }\n.ec-filters[open]+button { grid-column:1/-1 }\n.ec-filters>.ec-muted { padding:5px 8px 0; font-size:11px }\n.ec-choices { display:flex; flex-wrap:wrap; gap:5px; padding:2px 7px 6px }\n.ec-choices button { min-height:27px; padding:4px 7px; flex:auto }\n.ec-options { display:flex; flex-wrap:wrap; align-items:center; gap:5px 10px; padding:4px 8px; font-size:12px }\n.ec-options label { display:inline-flex; align-items:center; gap:4px; cursor:pointer }\n.ec-options input { margin:0; accent-color:var(--accent); cursor:pointer }\n.ec-hover { position:fixed; z-index:2147483647; padding:14px; width:min(330px,calc(100vw - 16px));\n  max-height:calc(100dvh - 16px); overflow:auto; background:var(--bg); border-radius:14px; box-shadow:var(--shadow); border:1px solid var(--line) }\n.ec-hover strong { font-size:15px }\n.ec-hover p { margin:7px 0 }\n.ec-hover .ec-dialog-actions button { padding:6px 8px; flex:auto }\n.ec-confirm.ec-center { width:min(550px,calc(100vw - 24px)) }\n.ec-center .ec-stats strong { font-size:18px }\n.ec-center-bar { display:flex; gap:6px; margin:12px 0; flex-wrap:wrap }\n.ec-center-bar input { flex:1 0 110px }\n.ec-center-bar select { background:var(--soft); color:var(--fg); font:inherit; border:1px solid var(--line); padding:6px; border-radius:8px; cursor:pointer }\n.ec-group-list { margin-top:12px; display:grid; gap:6px }\n.ec-group { display:flex; justify-content:flex-start; padding:10px 12px; gap:8px; flex-wrap:wrap; text-align:left }\n.ec-group strong { font-size:14px; flex:1 }\n.ec-group svg { transform:rotate(-90deg) }\n.ec-amount { padding:3px 7px; color:var(--teal); background:var(--tint); border-radius:5px }\n.ec-pager { display:flex; justify-content:space-between; align-items:center; margin-top:12px }\n.ec-panel-branding { margin:0 15px; border-top:1px solid var(--line) }\nsummary { padding:10px 0; font-size:12px; color:var(--muted); list-style:none }\nsummary span { margin-left:auto; font-size:11px }\nsummary:hover { color:var(--teal) }\nsummary svg { width:14px; transform:rotate(-90deg); transition:transform .16s }\ndetails[open] summary svg { transform:none }\n.ec-details { padding-bottom:10px }\n.ec-docked[data-side=left] { border-radius:0 16px 16px 0 }\n.ec-docked[data-side=right] { border-radius:16px 0 0 16px }\n.ec-mini .ec-panel-header { padding:12px 10px; cursor:pointer }\n.ec-reopen-btn { top:16px; width:42px; height:42px; border-radius:14px; box-shadow:var(--shadow) }\n.ec-reopen-btn svg { width:22px; height:22px }\n.ec-settings-panel { padding:0 14px; animation:appear .16s ease }\n.ec-settings-title,.ec-import-title { font-size:16px; font-weight:650; margin-bottom:10px }\n.ec-settings-form,.ec-settings-section>div:last-child,.ec-settings-field { display:grid; gap:10px; min-width:0 }\n.ec-settings-section { padding:12px; border-radius:12px; border:1px solid var(--line); min-width:0 }\n.ec-settings-section-title { font-weight:650; color:var(--teal); margin-bottom:8px }\n.ec-settings-field { gap:4px; font-size:12px }\n.ec-settings-input,.ec-import-textarea { width:100%; background:var(--soft); padding:8px 10px; border-radius:8px; border:1px solid var(--line); resize:vertical }\n.ec-settings-hint,.ec-field-hint,.ec-muted,.ec-import-hint { font-size:12px; color:var(--muted) }\n.ec-toggle-btn { flex:none }\n.ec-import-box { display:none; padding-bottom:15px }\n.ec-import-textarea { margin:10px 0; font-family:monospace }\n.ec-settings-actions { position:sticky; bottom:0; background:var(--bg); padding:12px 0; margin-top:8px; border-top:1px solid var(--line) }\n.ec-import-actions button:nth-child(3) { grid-column:1/-1 }\n.importing .ec-settings-actions { display:none }\n.ec-confirm { margin:auto; width:min(426px,calc(100vw - 24px)); padding:18px; max-height:calc(100dvh - 32px); overflow:auto; overscroll-behavior:contain; font:inherit; color:var(--fg) }\n.ec-confirm::backdrop { background:#061e2a66; backdrop-filter:blur(3px) }\n.ec-dialog-head { margin-bottom:14px }\n.ec-code { display:block; font-size:21px; letter-spacing:.3px }\n.ec-version { padding:13px; border-radius:12px; border:1px solid var(--line); margin-top:10px }\n.ec-version strong { font-size:14px }\n.ec-tags,.ec-dialog-actions { display:flex; flex-wrap:wrap; gap:6px; margin-top:12px }\n.ec-tags span { background:var(--soft); color:var(--fg); border-radius:6px; padding:4px 7px; font-size:12px; font-weight:550 }\n.ec-tags span:first-child,.ec-tags .ec-tag-ltx,.ec-hint { color:var(--teal); background:var(--tint) }\n.ec-hint,.ec-warning,.ec-note { font-size:12px; padding:9px; margin-top:10px; border-radius:8px }\n.ec-warning { background:var(--pink); color:var(--red) }\n.ec-dialog-actions { justify-content:flex-end; gap:8px; margin-top:14px }\n.ec-dialog-actions button { padding:7px 14px }\n.ec-file { display:grid; grid-template-columns:auto minmax(0,1fr); gap:7px 14px; font-size:12px; padding:12px 0; border-block:1px solid var(--line); margin:14px 0 0 }\n.ec-file dt { color:var(--muted) }\n.ec-file dd { margin:0; white-space:pre-wrap }\n.ec-temp summary { display:list-item; list-style:disclosure-closed inside }\n.ec-temp[open] summary { list-style-type:disclosure-open }\n.ec-toast-container { bottom:20px; left:50%; transform:translateX(-50%); pointer-events:none; display:grid; justify-items:center; gap:8px; width:min(420px,92vw) }\n.ec-toast { border-radius:12px; padding:11px 15px; transition:opacity .18s, transform .18s }\n.ec-toast svg { color:var(--teal) }\n.ec-toast--warn svg { color:var(--orange) }\n.ec-toast--error svg { color:var(--red) }\n@keyframes appear { from { opacity:0; transform:translateY(5px) } }\n@keyframes spin { to { transform:rotate(360deg) } }\n@media(max-width:310px) {\n  .ec-panel-header,.ec-panel-footer,.ec-panel-body { padding-inline:8px }\n  .ec-panel-header-left,.ec-panel-header { gap:4px; font-size:12px }\n  .ec-panel-footer button { padding-inline:3px; gap:3px }\n}\n@media(prefers-reduced-motion:reduce) { * { animation:none !important; transition:none !important } }\n";

  // src/ui/badge.css
  var badge_default = ".ec-filtered { display:none !important }\n.ec-badge {\n  --chip:#e0f6ed; --ink:#087352; --remove:#aa414a; --hover:#ffe4e6;\n  display:inline-flex; flex-wrap:wrap; max-width:100%; align-items:center; vertical-align:middle;\n  border-radius:8px; overflow:hidden; background:var(--chip); color:var(--ink);\n  margin:2px 3px; font:600 12px/1.3 system-ui,'Microsoft YaHei',sans-serif; text-indent:0;\n}\n.ec-badge--missing { --chip:#fff1dc; --ink:#9a4b09 }\n.ec-badge--failed { --chip:#ffebeb; --ink:#b3343b }\n.ec-badge--pending { --chip:#ebf0f5; --ink:#465e74 }\n.ec-badge .ec-badge-main,.ec-badge button {\n  all:unset; display:inline-flex; align-items:center; gap:3px; padding:5px 6px;\n  font:inherit; color:inherit; box-sizing:border-box; max-width:100%; transition:background .16s;\n}\n.ec-badge .ec-label { overflow-wrap:anywhere }\n.ec-badge .ec-summary { display:flex; flex:1 0 100%; flex-wrap:wrap; gap:3px 7px; align-items:center;\n  border-top:1px solid #73908938; padding:4px 6px; font-size:11px; font-weight:550; cursor:pointer }\n.ec-badge .ec-summary span { white-space:nowrap }\n.ec-badge .ec-signal { border-radius:4px; background:#ffebc1; color:#854205; padding:1px 4px }\n.ec-badge button:not(:disabled) { cursor:pointer }\n.ec-badge button:disabled { opacity:.45; cursor:not-allowed }\n.ec-badge button:not(:first-child) { border-left:1px solid #73908938 }\n.ec-badge button:not(:disabled):hover { background:#70989126 }\n.ec-badge button.ec-delete { color:var(--remove) }\n.ec-badge button.ec-delete:not(:disabled):hover { background:var(--hover) }\n.ec-badge button:focus-visible { outline:2px solid currentColor; outline-offset:-2px }\n.ec-badge svg { display:block; flex:none; width:13px; height:13px; stroke:currentColor; fill:none; pointer-events:none }\n@media(prefers-color-scheme:dark) {\n  .ec-badge { --chip:#163d35; --ink:#87eac2; --remove:#ffa2a6; --hover:#57282f }\n  .ec-badge--missing { --chip:#432e1d; --ink:#ffc985 }\n  .ec-badge--failed { --chip:#52282f; --ink:#ffa2a6 }\n  .ec-badge--pending { --chip:#273542; --ink:#bee1fb }\n}\n@media(prefers-reduced-motion:no-preference) {\n  .ec-badge--pending svg { animation:ec-spin 1s linear infinite }\n  @keyframes ec-spin { to { transform:rotate(360deg) } }\n}\n@media(pointer:coarse) { .ec-badge button { min-height:32px } }\n";

  // src/core/settings.js
  function normalizeServerUrl(serverUrl) {
    let url = (serverUrl || "").trim();
    if (url && !/^https?:\/\//i.test(url)) {
      url = "http://" + url;
    }
    return url.replace(/\/+$/, "");
  }
  function normalizeLibraryIds(value) {
    const rawValues = Array.isArray(value) ? value : String(value || "").split(/[\s,，;；]+/);
    const seen = /* @__PURE__ */ new Set();
    const ids = [];
    rawValues.forEach((rawValue) => {
      const id = String(rawValue || "").trim();
      if (!id || seen.has(id)) {
        return;
      }
      seen.add(id);
      ids.push(id);
    });
    return ids;
  }
  function formatLibraryIdsForInput(value) {
    return normalizeLibraryIds(value).join("\n");
  }

  // src/core/emby-links.js
  function buildEmbyDirectLink({ serverUrl, itemId, serverId }) {
    if (!itemId || !serverId) {
      return null;
    }
    const normalizedServerUrl = normalizeServerUrl(serverUrl);
    return `${normalizedServerUrl}/web/index.html#!/item?id=${encodeURIComponent(itemId)}&serverId=${encodeURIComponent(serverId)}`;
  }
  function buildEmbySearchLink({ serverUrl, query }) {
    if (!query) {
      return null;
    }
    const normalizedServerUrl = normalizeServerUrl(serverUrl);
    return `${normalizedServerUrl}/web/search.html?searchtext=${encodeURIComponent(query)}`;
  }

  // src/core/indexer.js
  function indexEmbyItems(items, exactIndex, cleanIndex, codeIndex) {
    items.forEach((item) => {
      const itemInfo = {
        id: item.Id,
        name: item.Name,
        year: item.ProductionYear,
        type: item.Type
      };
      [item.Name, item.OriginalTitle].filter(Boolean).forEach((title) => {
        const normalizedTitle = normalizeText(title).toLowerCase();
        if (normalizedTitle && !exactIndex.has(normalizedTitle)) {
          exactIndex.set(normalizedTitle, itemInfo);
        }
        const cleanedTitle = cleanTitleForMatch(title);
        if (cleanedTitle && !cleanIndex.has(cleanedTitle)) {
          cleanIndex.set(cleanedTitle, itemInfo);
        }
        const code = extractCode(title);
        addCodeIndexEntries(codeIndex, code, itemInfo);
      });
    });
  }
  async function indexEmbyItemsChunked(items, exactIndex, cleanIndex, codeIndex, options = {}) {
    const chunkSize = Math.max(1, Number(options.chunkSize) || 200);
    const yieldControl = typeof options.yieldControl === "function" ? options.yieldControl : () => new Promise((resolve) => setTimeout(resolve, 0));
    for (let index = 0; index < items.length; index += chunkSize) {
      indexEmbyItems(items.slice(index, index + chunkSize), exactIndex, cleanIndex, codeIndex);
      if (index + chunkSize < items.length) {
        await yieldControl();
      }
    }
  }

  // src/core/emby-query.js
  var EMBY_ITEMS_PAGE_SIZE = 300;
  function buildItemsUrl(serverUrl, userId, apiKey, itemType, startIndex, libraryId) {
    const params = new URLSearchParams({
      IncludeItemTypes: itemType,
      Fields: "Name,OriginalTitle,ProductionYear",
      Recursive: "true",
      EnableTotalRecordCount: "true",
      StartIndex: String(startIndex),
      Limit: String(EMBY_ITEMS_PAGE_SIZE)
    });
    if (libraryId) {
      params.set("ParentId", libraryId);
    }
    return `${serverUrl}/Users/${encodeURIComponent(userId)}/Items?${params.toString()}`;
  }
  function buildSearchItemsUrl(serverUrl, userId, apiKey, searchTerm, libraryId) {
    const params = new URLSearchParams({
      searchTerm,
      IncludeItemTypes: "Movie,Series",
      Fields: "Name,OriginalTitle,ProductionYear",
      Recursive: "true",
      Limit: "10"
    });
    if (libraryId) {
      params.set("ParentId", libraryId);
    }
    return `${serverUrl}/Users/${encodeURIComponent(userId)}/Items?${params.toString()}`;
  }

  // src/core/emby-client.js
  var EMBY_ITEM_TYPES = ["Movie", "Series"];
  var EMBY_SYSTEM_INFO_TIMEOUT_MS = 15e3;
  function createEmbyClientCore(options) {
    const { requestJson } = options || {};
    if (typeof requestJson !== "function") {
      throw new Error("requestJson is required");
    }
    async function fetchLibraryItems({ serverUrl, apiKey, userId, libraryIds, onProgress, onItems }) {
      onProgress?.({ phase: "system" });
      const systemInfoData = await requestJson(`${serverUrl}/System/Info`, {
        apiKey,
        timeout: EMBY_SYSTEM_INFO_TIMEOUT_MS,
        retryDelays: [800]
      });
      if (!systemInfoData?.Id) throw new Error("无法验证 Emby 服务器身份");
      let count = 0;
      const scopedLibraryIds = normalizeLibraryIds(libraryIds);
      const libraryScopes = scopedLibraryIds.length ? scopedLibraryIds : [null];
      for (const itemType of EMBY_ITEM_TYPES) {
        for (const libraryId of libraryScopes) {
          count += await fetchItemsByType(serverUrl, userId, apiKey, itemType, libraryId, {
            onProgress,
            onItems
          });
        }
      }
      return {
        serverId: systemInfoData.Id,
        count
      };
    }
    async function fetchItemsByType(serverUrl, userId, apiKey, itemType, libraryId, callbacks = {}) {
      const { onProgress, onItems } = callbacks;
      let loaded = 0;
      let startIndex = 0;
      let totalRecordCount = null;
      onProgress?.({ phase: "start", itemType, libraryId, loaded: 0, total: null });
      const seen = /* @__PURE__ */ new Set();
      while (true) {
        const data = await requestJson(buildItemsUrl(serverUrl, userId, apiKey, itemType, startIndex, libraryId), { apiKey });
        if (!Array.isArray(data?.Items)) throw new Error("无效的分页响应");
        const pageItems = data.Items;
        for (const item of pageItems) {
          if (!item?.Id || seen.has(item.Id)) throw new Error("分页数据重复或缺少条目 ID");
          seen.add(item.Id);
        }
        loaded += pageItems.length;
        if (pageItems.length) {
          await onItems?.(pageItems, itemType);
        }
        if (data.TotalRecordCount != null) {
          const reportedTotal = Number(data.TotalRecordCount);
          if (!Number.isSafeInteger(reportedTotal) || reportedTotal < loaded || totalRecordCount !== null && reportedTotal !== totalRecordCount) {
            throw new Error("刷新期间媒体库发生变化，请重试");
          }
          totalRecordCount = reportedTotal;
        }
        if (totalRecordCount !== null && loaded > totalRecordCount) throw new Error("分页条目数超过总数");
        onProgress?.({
          phase: "page",
          itemType,
          libraryId,
          loaded,
          total: totalRecordCount
        });
        if (!pageItems.length) {
          if (loaded < totalRecordCount) throw new Error("分页提前结束，保留旧索引");
          break;
        }
        startIndex += pageItems.length;
        if (startIndex === totalRecordCount) break;
      }
      onProgress?.({
        phase: "done",
        itemType,
        libraryId,
        loaded,
        total: totalRecordCount
      });
      return loaded;
    }
    async function searchItemByTitle({ serverUrl, apiKey, userId, libraryIds, searchTerm }) {
      const scopedLibraryIds = normalizeLibraryIds(libraryIds);
      const libraryScopes = scopedLibraryIds.length ? scopedLibraryIds : [null];
      for (const libraryId of libraryScopes) {
        const data = await requestJson(
          buildSearchItemsUrl(serverUrl, userId, apiKey, searchTerm, libraryId),
          { apiKey, timeout: 15e3 }
        );
        const items = Array.isArray(data.Items) ? data.Items : [];
        if (items.length) {
          return items;
        }
      }
      return [];
    }
    return {
      fetchItemsByType,
      fetchLibraryItems,
      searchItemByTitle
    };
  }

  // src/userscript/http.js
  function createUserscriptHttp(runtime) {
    const {
      GM_xmlhttpRequest: GM_xmlhttpRequest2,
      wait = defaultWait,
      defaultTimeout = 45e3,
      defaultRetryDelays = [800, 1600]
    } = runtime || {};
    if (typeof GM_xmlhttpRequest2 !== "function") {
      throw new Error("GM_xmlhttpRequest API is unavailable");
    }
    function requestJsonOnce(url, timeout, apiKey) {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest2({
          method: "GET",
          url,
          timeout,
          ...apiKey ? { redirect: "error", anonymous: true } : {},
          headers: {
            ...apiKey ? { "X-Emby-Token": apiKey } : {},
            Accept: "application/json"
          },
          onload: (response) => {
            if (response.status < 200 || response.status >= 300) {
              reject(createRequestError(
                `请求失败 (${response.status})`,
                response.status === 408 || response.status === 429 || response.status >= 500
              ));
              return;
            }
            try {
              resolve(JSON.parse(response.responseText));
            } catch (error) {
              reject(new Error("服务器返回了无效的数据"));
            }
          },
          onerror: () => {
            reject(createRequestError("连接 Emby 时网络错误，请检查服务器地址和网络", true));
          },
          ontimeout: () => {
            reject(createRequestError("Emby 请求超时，请检查服务器是否可达", true));
          }
        });
      });
    }
    async function requestJson(url, options = {}) {
      const retryDelays = Array.isArray(options.retryDelays) ? options.retryDelays : defaultRetryDelays;
      const maxAttempts = retryDelays.length + 1;
      let lastError = null;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          return await requestJsonOnce(url, options.timeout || defaultTimeout, options.apiKey);
        } catch (error) {
          lastError = error;
          if (!error.retryable || attempt >= retryDelays.length) {
            break;
          }
          await wait(retryDelays[attempt]);
        }
      }
      throw lastError || new Error("请求 Emby 失败");
    }
    return {
      requestJson,
      requestJsonOnce
    };
  }
  function createRequestError(message, retryable) {
    const error = new Error(message);
    error.retryable = Boolean(retryable);
    return error;
  }
  function defaultWait(ms) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  // src/ui/badge-model.js
  var MATCH_TYPE_LABELS = {
    exact: "标题完全匹配",
    clean: "标题清洗后匹配",
    contains: "标题包含匹配",
    code_exact: "番号精确匹配",
    code_normalized: "番号归一化匹配",
    code_contains: "番号一致且标题包含匹配"
  };
  function getMatchTypeLabel(matchType) {
    return MATCH_TYPE_LABELS[matchType] || matchType || "";
  }
  function buildExistsBadgeTitle({ item, matchType } = {}) {
    const matchLabel = getMatchTypeLabel(matchType);
    return `${item.name}${item.year ? ` (${item.year})` : ""}${matchLabel ? `
匹配方式：${matchLabel}` : ""}
点击在 Emby 中查看`;
  }
  function buildExistsBadgeModel(item, matchType) {
    return {
      variant: "exists",
      icon: "✔",
      text: "已入库",
      title: buildExistsBadgeTitle({ item, matchType }),
      clickable: true
    };
  }
  function buildMissingBadgeModel(searchQuery) {
    return {
      variant: "missing",
      icon: "✗",
      text: "未入库",
      title: buildMissingBadgeTitle(searchQuery),
      clickable: Boolean(searchQuery)
    };
  }
  function buildMissingBadgeTitle(searchQuery) {
    return searchQuery ? `Emby 库中不存在
点击打开 Emby 搜索
右键复制番号：${searchQuery}` : "Emby 库中不存在";
  }
  function getMissingBadgeCopyTitle(copied, searchQuery) {
    return copied ? `已复制番号：${searchQuery}
点击打开 Emby 搜索` : `复制失败，请手动复制：${searchQuery}`;
  }
  function buildMissingBadgeCopyToastMessage(copied, searchQuery) {
    return copied ? `已复制番号：${searchQuery}` : `复制失败：${searchQuery}`;
  }
  function getMissingBadgeCopyToastType(copied) {
    return copied ? "success" : "error";
  }
  function buildMissingBadgeCopyFeedback(copied, searchQuery) {
    return {
      title: getMissingBadgeCopyTitle(copied, searchQuery),
      toastMessage: buildMissingBadgeCopyToastMessage(copied, searchQuery),
      toastType: getMissingBadgeCopyToastType(copied)
    };
  }
  function buildFailedBadgeTitle(errorMessage) {
    return errorMessage || "Emby 暂时不可用";
  }
  function buildFailedBadgeModel(errorMessage) {
    return {
      variant: "failed",
      icon: "⚠",
      text: "检测失败",
      title: buildFailedBadgeTitle(errorMessage),
      clickable: false
    };
  }
  function buildPendingBadgeModel() {
    return {
      variant: "pending",
      icon: "⟳",
      text: "检测中",
      title: "正在从 Emby 加载索引，结果将逐步更新",
      clickable: false
    };
  }

  // src/userscript/main.js
  (function() {
    "use strict";
    if (typeof GM_setValue === "undefined" || typeof GM_getValue === "undefined") {
      console.warn("[EmbyChecker] 检测到非油猴环境，GM_* API 不可用。");
      console.warn("[EmbyChecker] 本项目仅支持 Tampermonkey/Violentmonkey；Chrome 扩展线已冻结。");
      return;
    }
    const SCRIPT_VERSION = "1.12.1";
    const EMBY_INDEX_CACHE_SCHEMA_VERSION = 6;
    const SETTINGS_EXPORT_SCHEMA_VERSION = 1;
    const STORAGE_KEYS = {
      settings: "emby_checker_enhanced_settings",
      indexCache: "emby_checker_enhanced_index_cache",
      lookupCache: "emby_checker_enhanced_lookup_cache",
      lastRefreshFailure: "emby_checker_enhanced_last_refresh_failure",
      debugEnabled: "emby_checker_enhanced_debug_enabled",
      panelState: "emby_checker_enhanced_panel_state"
    };
    const DEFAULT_SETTINGS = {
      emby: {
        serverUrl: "http://127.0.0.1:8096",
        apiKey: "",
        userId: "",
        libraryIds: []
      },
      cacheDuration: 20 * 60 * 1e3,
      failureCooldown: 60 * 1e3,
      debug: false,
      selectors: {
        javbus: {
          photoInfoDate: ".photo-info date:first-of-type",
          allPhotoInfoDates: ".photo-info date",
          // JavBus 改版后的番号元素（如 <savdiv class="sav-id" data-av="VENX-377">VENX-377</savdiv>）
          avId: "savdiv.sav-id",
          xpathSpan: "/html/body/div[5]/div[1]/div[2]/p[1]/span[2]"
        },
        javdb: {
          preferredCandidates: [
            "[data-clipboard-text]",
            ".video-meta-panel .first-block .value",
            ".video-meta-panel .panel-block .value",
            ".movie-panel-info .panel-block .value",
            ".panel-block .value",
            ".uid"
          ],
          candidates: [
            "h2.title strong",
            "h2.title",
            "strong.current-title",
            ".current-title",
            ".video-title strong",
            ".video-title",
            ".uid",
            ".first-block .value",
            ".panel-block .value",
            "[data-clipboard-text]"
          ]
        },
        sehuatang: {
          titleLinks: 'a.s.xst, a.xst, li.pbw h3 a[href*="viewthread"]',
          threadSubject: "span#thread_subject"
        }
      }
    };
    const EMBY_SYSTEM_INFO_TIMEOUT_MS2 = 15e3;
    const EMBY_STALE_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1e3;
    const EMBY_ITEM_TYPE_LABELS = {
      Movie: "电影",
      Series: "剧集"
    };
    const INTERNAL_ELEMENT_SELECTOR = ".ec-panel, .ec-badge, .ec-toast, .ec-toast-container, .ec-reopen-btn, .ec-confirm";
    const settings = (() => {
      try {
        return loadSettings();
      } catch (e) {
        console.error("[EmbyChecker] loadSettings failed:", e.message);
        return cloneObject(DEFAULT_SETTINGS);
      }
    })();
    const debugEnabled = (() => {
      try {
        return settings.debug || Boolean(GM_getValue(STORAGE_KEYS.debugEnabled, false));
      } catch (e) {
        return false;
      }
    })();
    const embyCache = {
      entries: /* @__PURE__ */ new Map(),
      itemCount: 0,
      serverId: null,
      exactIndex: /* @__PURE__ */ new Map(),
      cleanIndex: /* @__PURE__ */ new Map(),
      codeIndex: /* @__PURE__ */ new Map(),
      lastUpdate: 0,
      cacheDuration: settings.cacheDuration,
      refreshInProgress: false,
      activeRefreshId: 0,
      activeRefreshSourceKey: "",
      lastRefreshFailedAt: 0,
      lastRefreshError: "",
      failureCooldown: settings.failureCooldown,
      sourceKey: getCurrentEmbySourceKey(),
      staleRefreshError: "",
      refreshProgress: null
    };
    const http = createUserscriptHttp({ GM_xmlhttpRequest });
    const lookupCache = /* @__PURE__ */ new Map();
    let revision = 0;
    let scanTimer = null;
    let viewKey, view, toolsUI, visibility, filterTimer;
    let privateRoot;
    let filterButton;
    let moreInfo;
    let refreshButton;
    let submitting = false;
    let refreshRequestSequence = 0;
    let isProcessing = false;
    const details = detailQueue((id) => {
      const config = settings.emby;
      return http.requestJsonOnce(itemUrl(config, id), 12e3, config.apiKey);
    });
    const hiddenCards = /* @__PURE__ */ new Set();
    const badgeActions = /* @__PURE__ */ new WeakMap();
    const deletingItemIds = /* @__PURE__ */ new Set();
    let deleteConfirmElement = null;
    let deleteConfirmCleanup = null;
    let tabSyncChannel = null;
    let statusPanel = null;
    let statusPanelBody = null;
    let statusPanelFooter = null;
    let statusPanelTimer = null;
    let statusPanelCollapsed = false;
    let statusPanelDocked = false;
    let statusPanelPreviewActive = false;
    let statusPanelPreviewTimer = null;
    let foldButton;
    let statusPanelHeaderTitle = null;
    let statusPanelHeaderTools = null;
    let statusPanelBranding = null;
    let statusPanelSettings = null;
    let statusPanelSettingsVisible = false;
    let statusPanelSettingsInputs = null;
    let statusPanelImportBox = null;
    let statusPanelImportTextarea = null;
    let reopenButton = null;
    let toastContainer = null;
    const panelState = (() => {
      try {
        return loadPanelState();
      } catch (e) {
        console.error("[EmbyChecker] loadPanelState failed:", e.message);
        return { top: 16, right: 16, left: null, docked: false, side: "right", hidden: false };
      }
    })();
    function init() {
      if (!isSupportedHost()) return;
      window.addEventListener("pagehide", closeDeleteConfirmPopover);
      const host = document.createElement("div");
      host.className = "ec-private";
      privateRoot = host.attachShadow({ mode: "closed" });
      document.body.appendChild(host);
      injectStyles();
      hydratePersistentIndexCache();
      hydrateFailureState();
      registerMenuCommands();
      mountToastContainer();
      viewKey = "emby_checker_library_view_" + detectSiteLabel();
      try {
        view = normalizeView(GM_getValue(viewKey, {}));
      } catch {
        view = normalizeView();
      }
      installBadgeDelegation();
      installHover();
      if (typeof IntersectionObserver === "function") {
        visibility = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const action = bindings.get(entry.target);
            if (entry.isIntersecting && action) loadSummary(action);
          }
        }, { rootMargin: "180px" });
      }
      mountStatusPanel();
      initTabSyncChannel();
      startDetection();
    }
    function injectStyles() {
      const local = el("style", "", panel_default);
      privateRoot.append(local);
      const style = el("style", "", badge_default);
      style.id = "ec-injected-styles";
      (document.head || document.documentElement).append(style);
    }
    function loadSettings() {
      const savedSettings = GM_getValue(STORAGE_KEYS.settings, null);
      if (!savedSettings || typeof savedSettings !== "object") {
        return cloneObject(DEFAULT_SETTINGS);
      }
      if (savedSettings.emby?.serverUrl) {
        try {
          savedSettings.emby.serverUrl = validBase(savedSettings.emby.serverUrl);
        } catch {
          return cloneObject(DEFAULT_SETTINGS);
        }
      }
      const mergedSettings = cloneObject(DEFAULT_SETTINGS);
      mergedSettings.emby = {
        ...mergedSettings.emby,
        ...savedSettings.emby || {},
        libraryIds: normalizeLibraryIds(savedSettings.emby?.libraryIds)
      };
      mergedSettings.cacheDuration = Number(savedSettings.cacheDuration) || mergedSettings.cacheDuration;
      mergedSettings.failureCooldown = Number(savedSettings.failureCooldown) || mergedSettings.failureCooldown;
      mergedSettings.debug = Boolean(savedSettings.debug);
      mergedSettings.selectors = {
        javbus: {
          ...mergedSettings.selectors.javbus,
          ...savedSettings.selectors?.javbus || {}
        },
        javdb: {
          ...mergedSettings.selectors.javdb,
          candidates: Array.isArray(savedSettings.selectors?.javdb?.candidates) ? savedSettings.selectors.javdb.candidates : mergedSettings.selectors.javdb.candidates
        },
        sehuatang: {
          ...mergedSettings.selectors.sehuatang,
          ...savedSettings.selectors?.sehuatang || {}
        }
      };
      return mergedSettings;
    }
    function cloneObject(value) {
      return JSON.parse(JSON.stringify(value));
    }
    function applySettingsToRuntime(nextSettings) {
      const previousSourceKey = getCurrentEmbySourceKey();
      const keyChanged = settings.emby.apiKey !== nextSettings.emby.apiKey;
      closeDeleteConfirmPopover();
      resetPageDetectionState();
      settings.emby.serverUrl = nextSettings.emby.serverUrl;
      settings.emby.apiKey = nextSettings.emby.apiKey;
      settings.emby.userId = nextSettings.emby.userId;
      settings.emby.libraryIds = normalizeLibraryIds(nextSettings.emby.libraryIds);
      settings.cacheDuration = nextSettings.cacheDuration;
      settings.failureCooldown = nextSettings.failureCooldown;
      settings.debug = nextSettings.debug;
      settings.selectors = cloneObject(nextSettings.selectors);
      embyCache.cacheDuration = settings.cacheDuration;
      embyCache.failureCooldown = settings.failureCooldown;
      embyCache.sourceKey = getCurrentEmbySourceKey();
      invalidateRefreshContext();
      if (embyCache.sourceKey !== previousSourceKey || keyChanged) {
        resetEmbyIndexData();
        GM_setValue(STORAGE_KEYS.indexCache, null);
        embyCache.lastRefreshFailedAt = 0;
        embyCache.lastRefreshError = "";
        embyCache.staleRefreshError = "";
      }
    }
    function buildUpdatedSettingsFromValues(values) {
      const updatedSettings = cloneObject(settings);
      updatedSettings.emby.serverUrl = values.serverUrl.trim();
      updatedSettings.emby.apiKey = resolveKey(values);
      updatedSettings.emby.userId = values.userId.trim();
      updatedSettings.emby.libraryIds = normalizeLibraryIds(values.libraryIds);
      updatedSettings.cacheDuration = Math.max(1, Number(values.cacheMinutes) || 20) * 60 * 1e3;
      updatedSettings.failureCooldown = Math.max(10, Number(values.cooldownSeconds) || 60) * 1e3;
      return updatedSettings;
    }
    function getSettingsFormValues() {
      if (!statusPanelSettingsInputs) {
        return null;
      }
      return {
        serverUrl: statusPanelSettingsInputs.serverUrl.value,
        apiKey: statusPanelSettingsInputs.apiKey.value,
        userId: statusPanelSettingsInputs.userId.value,
        libraryIds: statusPanelSettingsInputs.libraryIds.value,
        cacheMinutes: statusPanelSettingsInputs.cacheMinutes.value,
        cooldownSeconds: statusPanelSettingsInputs.cooldownSeconds.value
      };
    }
    function validBase(value) {
      if (!value?.trim() || /^[a-z]+:\/\//i.test(value.trim()) && !/^https?:/i.test(value.trim())) {
        throw new Error("请检查服务器地址");
      }
      const url = new URL(normalizeServerUrl(value));
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error("请使用不含凭据、参数或锚点的 Emby 地址");
      }
      return url.href.replace(/\/+$/, "");
    }
    function resolveKey(values) {
      if (!values.serverUrl.trim()) return "";
      const url = validBase(values.serverUrl);
      if (values.apiKey.trim()) return values.apiKey.trim();
      if (settings.emby.serverUrl && url === validBase(settings.emby.serverUrl)) return settings.emby.apiKey;
      return "";
    }
    function buildSettingsExportPayload(candidateSettings) {
      return {
        app: "javbus-emby-checker-ultra",
        schemaVersion: SETTINGS_EXPORT_SCHEMA_VERSION,
        exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
        settings: { ...candidateSettings, emby: {
          serverUrl: validBase(candidateSettings.emby.serverUrl),
          userId: candidateSettings.emby.userId,
          libraryIds: candidateSettings.emby.libraryIds
        } }
      };
    }
    function normalizeImportedSettings(payload) {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error("配置格式无效");
      }
      const rawSettings = payload.settings && typeof payload.settings === "object" ? payload.settings : payload;
      const mergedSettings = cloneObject(settings);
      mergedSettings.emby = {
        ...mergedSettings.emby,
        ...rawSettings.emby || {},
        libraryIds: normalizeLibraryIds(rawSettings.emby?.libraryIds)
      };
      mergedSettings.cacheDuration = resolveImportedCacheDuration(rawSettings, mergedSettings.cacheDuration);
      mergedSettings.failureCooldown = resolveImportedFailureCooldown(rawSettings, mergedSettings.failureCooldown);
      mergedSettings.debug = typeof rawSettings.debug === "boolean" ? rawSettings.debug : mergedSettings.debug;
      mergedSettings.selectors = {
        javbus: {
          ...mergedSettings.selectors.javbus,
          ...rawSettings.selectors?.javbus || {}
        },
        javdb: {
          ...mergedSettings.selectors.javdb,
          candidates: Array.isArray(rawSettings.selectors?.javdb?.candidates) ? rawSettings.selectors.javdb.candidates : mergedSettings.selectors.javdb.candidates
        },
        sehuatang: {
          ...mergedSettings.selectors.sehuatang,
          ...rawSettings.selectors?.sehuatang || {}
        }
      };
      return mergedSettings;
    }
    function resolveImportedCacheDuration(rawSettings, fallbackDuration) {
      const cacheDuration = Number(rawSettings.cacheDuration);
      if (Number.isFinite(cacheDuration) && cacheDuration > 0) {
        return cacheDuration >= 1e3 ? cacheDuration : cacheDuration * 60 * 1e3;
      }
      const cacheMinutes = Number(rawSettings.cacheMinutes);
      if (Number.isFinite(cacheMinutes) && cacheMinutes > 0) {
        return cacheMinutes * 60 * 1e3;
      }
      return fallbackDuration;
    }
    function resolveImportedFailureCooldown(rawSettings, fallbackCooldown) {
      const failureCooldown = Number(rawSettings.failureCooldown);
      if (Number.isFinite(failureCooldown) && failureCooldown > 0) {
        return failureCooldown >= 1e3 ? failureCooldown : failureCooldown * 1e3;
      }
      const cooldownSeconds = Number(rawSettings.cooldownSeconds);
      if (Number.isFinite(cooldownSeconds) && cooldownSeconds > 0) {
        return cooldownSeconds * 1e3;
      }
      return fallbackCooldown;
    }
    function handleClearCache(showAlert) {
      clearPersistentCaches();
      showToast("本地缓存已清空。", "info");
    }
    function configureEmbySettings() {
      closeDeleteConfirmPopover();
      const shouldOpen = panelState.hidden || statusPanelDocked || statusPanelCollapsed || !statusPanelSettingsVisible;
      panelState.hidden = false;
      statusPanelPreviewActive = false;
      statusPanelCollapsed = false;
      statusPanelDocked = false;
      panelState.docked = false;
      statusPanelSettingsVisible = shouldOpen;
      syncSettingsFormValues();
      persistPanelState();
      applyPanelMode();
      showToast(statusPanelSettingsVisible ? "已展开面板设置。" : "已收起面板设置。", "info");
    }
    function clearPersistentCaches() {
      closeDeleteConfirmPopover();
      invalidateRefreshContext();
      resetEmbyIndexData();
      embyCache.lastRefreshFailedAt = 0;
      embyCache.lastRefreshError = "";
      embyCache.sourceKey = getCurrentEmbySourceKey();
      embyCache.staleRefreshError = "";
      embyCache.refreshProgress = null;
      lookupCache.clear();
      GM_setValue(STORAGE_KEYS.indexCache, null);
      GM_setValue(STORAGE_KEYS.lookupCache, {});
      GM_setValue(STORAGE_KEYS.lastRefreshFailure, null);
      persistFailureState();
      resetPageDetectionState();
      updateStatusPanel();
    }
    function resetEmbyIndexData() {
      embyCache.entries = /* @__PURE__ */ new Map();
      embyCache.itemCount = 0;
      embyCache.serverId = null;
      embyCache.exactIndex = /* @__PURE__ */ new Map();
      embyCache.cleanIndex = /* @__PURE__ */ new Map();
      embyCache.codeIndex = /* @__PURE__ */ new Map();
      embyCache.lastUpdate = 0;
    }
    function hasValidEmbyConfig(candidateSettings = settings) {
      const { serverUrl, apiKey, userId } = candidateSettings.emby;
      const invalidValues = ["YOUR_EMBY_API_KEY", "YOUR_EMBY_USER_ID"];
      return Boolean(
        serverUrl && apiKey && userId && !invalidValues.includes(apiKey) && !invalidValues.includes(userId)
      );
    }
    function hydratePersistentIndexCache() {
      let saved;
      try {
        saved = GM_getValue(STORAGE_KEYS.indexCache, null);
      } catch (e) {
        return;
      }
      if (!saved || typeof saved !== "object") {
        return;
      }
      const now = Date.now();
      const sourceKey = getCurrentEmbySourceKey();
      const cacheMatchesRuntime = saved.schemaVersion === EMBY_INDEX_CACHE_SCHEMA_VERSION && saved.sourceKey === sourceKey;
      if (!cacheMatchesRuntime || !saved.lastUpdate || now - saved.lastUpdate > EMBY_STALE_CACHE_MAX_AGE_MS) {
        return;
      }
      if (!saved.serverId || !Array.isArray(saved.entries) || saved.entries.length !== saved.itemCount || saved.entries.some((item) => !item?.Id || !item.Name?.trim?.())) return;
      try {
        const entries = new Map(saved.entries.map((item) => [item.Id, item]));
        if (entries.size !== saved.itemCount) return;
        const restored = { entries, exactIndex: /* @__PURE__ */ new Map(), cleanIndex: /* @__PURE__ */ new Map(), codeIndex: /* @__PURE__ */ new Map() };
        indexEmbyItems(saved.entries, restored.exactIndex, restored.cleanIndex, restored.codeIndex);
        Object.assign(embyCache, restored, { serverId: saved.serverId, lastUpdate: saved.lastUpdate });
      } catch {
        return;
      }
      embyCache.itemCount = Number(saved.itemCount) || 0;
      embyCache.sourceKey = sourceKey;
      logDebug("Loaded persistent Emby index cache.", {
        itemCount: embyCache.itemCount,
        updatedAt: embyCache.lastUpdate
      });
      updateStatusPanel();
    }
    function hydrateFailureState() {
      let saved;
      try {
        saved = GM_getValue(STORAGE_KEYS.lastRefreshFailure, null);
      } catch (e) {
        return;
      }
      if (!saved || typeof saved !== "object") {
        return;
      }
      if (saved.schemaVersion !== EMBY_INDEX_CACHE_SCHEMA_VERSION || saved.sourceKey !== getCurrentEmbySourceKey()) {
        return;
      }
      embyCache.lastRefreshFailedAt = Number(saved.at) || 0;
      embyCache.lastRefreshError = saved.error || "";
      updateStatusPanel();
    }
    function persistFailureState() {
      try {
        GM_setValue(STORAGE_KEYS.lastRefreshFailure, {
          schemaVersion: EMBY_INDEX_CACHE_SCHEMA_VERSION,
          sourceKey: getCurrentEmbySourceKey(),
          at: embyCache.lastRefreshFailedAt,
          error: embyCache.lastRefreshError
        });
      } catch (error) {
        console.warn("[EmbyChecker] 失败状态写入失败:", error.message);
      }
      updateStatusPanel();
    }
    function persistIndexCache() {
      try {
        GM_setValue(STORAGE_KEYS.indexCache, {
          schemaVersion: EMBY_INDEX_CACHE_SCHEMA_VERSION,
          sourceKey: getCurrentEmbySourceKey(),
          itemCount: embyCache.itemCount,
          serverId: embyCache.serverId,
          lastUpdate: embyCache.lastUpdate,
          entries: Array.from(embyCache.entries.values())
        });
      } catch (error) {
        console.warn("[EmbyChecker] 索引缓存写入失败:", error.message);
      }
    }
    function isCacheExpired() {
      return !embyCache.lastUpdate || Date.now() - embyCache.lastUpdate > embyCache.cacheDuration;
    }
    function hasUsableEmbyIndex() {
      return Boolean(embyCache.lastUpdate && embyCache.serverId && embyCache.sourceKey === getCurrentEmbySourceKey());
    }
    function getCurrentEmbySourceKey() {
      const serverUrl = settings?.emby?.serverUrl ? validBase(settings.emby.serverUrl) : "";
      const userId = settings?.emby?.userId ? settings.emby.userId.trim() : "";
      const libraryIds = normalizeLibraryIds(settings?.emby?.libraryIds).slice().sort().join(",");
      return `${serverUrl}::${userId}::${libraryIds}`;
    }
    function createRefreshContext() {
      return {
        id: ++refreshRequestSequence,
        sourceKey: getCurrentEmbySourceKey()
      };
    }
    function activateRefreshContext(context) {
      embyCache.activeRefreshId = context.id;
      embyCache.activeRefreshSourceKey = context.sourceKey;
    }
    function isRefreshContextCurrent(context) {
      return Boolean(
        context && embyCache.activeRefreshId === context.id && embyCache.activeRefreshSourceKey === context.sourceKey
      );
    }
    function invalidateRefreshContext() {
      embyCache.activeRefreshId = 0;
      embyCache.activeRefreshSourceKey = "";
      embyCache.refreshInProgress = false;
      embyCache.refreshProgress = null;
      updateStatusPanel();
    }
    function createRefreshProgressUpdater(context) {
      return (progress) => {
        if (!isRefreshContextCurrent(context)) {
          return;
        }
        embyCache.refreshProgress = progress ? { ...progress } : null;
        updateStatusPanel();
      };
    }
    function commitRefreshSuccess(serverId, count, sourceKey) {
      embyCache.serverId = serverId;
      embyCache.itemCount = count;
      embyCache.lastUpdate = Date.now();
      embyCache.sourceKey = sourceKey;
      embyCache.lastRefreshFailedAt = 0;
      embyCache.lastRefreshError = "";
      embyCache.staleRefreshError = "";
      embyCache.refreshInProgress = false;
      embyCache.refreshProgress = null;
      persistIndexCache();
      persistFailureState();
    }
    function commitRefreshFailure(errorMessage) {
      embyCache.lastRefreshFailedAt = Date.now();
      embyCache.lastRefreshError = errorMessage;
      embyCache.refreshInProgress = false;
      embyCache.refreshProgress = null;
      persistFailureState();
    }
    async function refresh(force = false) {
      if (!hasValidEmbyConfig()) return;
      if (!force && (embyCache.refreshInProgress || !isCacheExpired() || Date.now() - embyCache.lastRefreshFailedAt < embyCache.failureCooldown)) return;
      if (deletingItemIds.size) return showToast("正在处理删除，请稍后刷新。", "warn");
      const context = createRefreshContext();
      const config = { ...settings.emby, serverUrl: validBase(settings.emby.serverUrl) };
      const guard = () => {
        if (!isRefreshContextCurrent(context)) throw new Error("已取消");
      };
      const client = createEmbyClientCore({ requestJson: (url, options) => {
        guard();
        return http.requestJson(url, options);
      } });
      activateRefreshContext(context);
      embyCache.refreshInProgress = true;
      closeDeleteConfirmPopover();
      updateStatusPanel();
      const next = { exactIndex: /* @__PURE__ */ new Map(), cleanIndex: /* @__PURE__ */ new Map(), codeIndex: /* @__PURE__ */ new Map() };
      updateFilters();
      next.entries = /* @__PURE__ */ new Map();
      try {
        const result = await client.fetchLibraryItems({
          ...config,
          onProgress: createRefreshProgressUpdater(context),
          onItems: async (items) => {
            guard();
            const unique = items.filter((item) => {
              if (!item.Name?.trim?.()) throw new Error("条目缺少名称，无法构建完整索引");
              if (next.entries.has(item.Id)) return false;
              const { Id, Name, OriginalTitle, ProductionYear, Type } = item;
              next.entries.set(Id, { Id, Name, OriginalTitle, ProductionYear, Type });
              return true;
            });
            await indexEmbyItemsChunked(unique, next.exactIndex, next.cleanIndex, next.codeIndex, {
              yieldControl: async () => {
                await new Promise((resolve) => window.setTimeout(resolve, 0));
                guard();
              }
            });
          }
        });
        guard();
        if (embyCache.serverId && embyCache.serverId !== result.serverId) closeDeleteConfirmPopover();
        Object.assign(embyCache, next);
        commitRefreshSuccess(result.serverId, next.entries.size, context.sourceKey);
        if (force) showToast("索引已更新，共 " + next.entries.size + " 条。", "success");
      } catch (error) {
        if (!isRefreshContextCurrent(context)) return;
        commitRefreshFailure(error.message);
        closeDeleteConfirmPopover();
        if (force) showToast(error.message + (hasUsableEmbyIndex() ? "，仍在使用上次完整索引。" : ""), "warn");
      }
      resetPageDetectionState();
      scanCurrentPage();
    }
    function getEmbyDirectLink(itemId) {
      return buildEmbyDirectLink({ serverUrl: settings.emby.serverUrl, itemId, serverId: embyCache.serverId });
    }
    function getEmbySearchLink(query) {
      return buildEmbySearchLink({ serverUrl: settings.emby.serverUrl, query });
    }
    function isSupportedHost() {
      return [
        "javbus.com",
        "www.javbus.com",
        "javdb.com",
        "www.javdb.com",
        "www.sehuatang.net"
      ].includes(window.location.hostname);
    }
    function detectSiteLabel() {
      if (isJavBusPage()) {
        return "JavBus";
      }
      if (isJavDbPage()) {
        return "JavDB";
      }
      if (isSehuatangPage()) {
        return "Sehuatang";
      }
      return window.location.hostname;
    }
    let siteScannersCache = null;
    function getActiveSiteScanner() {
      if (!siteScannersCache) {
        siteScannersCache = buildSiteScanners();
      }
      const siteScanners = siteScannersCache;
      if (isJavBusPage()) {
        return siteScanners.javbus;
      }
      if (isJavDbPage()) {
        return siteScanners.javdb;
      }
      if (isSehuatangPage()) {
        return siteScanners.sehuatang;
      }
      return null;
    }
    function createJavBusScanner() {
      return {
        collectCandidates(root, pushCandidate) {
          const localCandidates = [];
          const pushLocal = (element, type) => {
            if (element) {
              localCandidates.push({ element, type });
            }
          };
          collectMatchingElements(root, settings.selectors.javbus.avId, (element) => {
            pushLocal(element, "javbus-av-id");
          });
          const hasAvId = localCandidates.some((candidate) => candidate.type === "javbus-av-id");
          if (!hasAvId) {
            collectMatchingElements(root, settings.selectors.javbus.allPhotoInfoDates, (element) => {
              pushLocal(element, "javbus-date");
            });
            if (root === document) {
              const xpathNode = document.evaluate(
                settings.selectors.javbus.xpathSpan,
                document,
                null,
                XPathResult.FIRST_ORDERED_NODE_TYPE,
                null
              ).singleNodeValue;
              pushLocal(xpathNode, "javbus-xpath");
            }
          }
          for (const { element, type } of localCandidates) pushCandidate(element, type);
        },
        inferElementType(element) {
          return getJavBusElementType(element);
        },
        getLookupTitle(element) {
          return getJavBusLookupTitle(element);
        }
      };
    }
    function createJavDbScanner() {
      return {
        collectCandidates(root, pushCandidate) {
          const javdbRoots = collectJavDbRoots(root);
          javdbRoots.forEach((element) => {
            pushCandidate(element, "javdb-candidate");
          });
          const candidateElements = [];
          settings.selectors.javdb.candidates.forEach((selector) => {
            collectMatchingElements(root, selector, (element) => {
              candidateElements.push(element);
            });
          });
          const usedInsertTargets = /* @__PURE__ */ new Set();
          candidateElements.forEach((element) => {
            if (!element || isInternalElement(element)) {
              return;
            }
            if (usedInsertTargets.has(element)) {
              return;
            }
            const insertTarget = getInsertTarget(element);
            if (insertTarget) {
              usedInsertTargets.add(insertTarget);
            }
            pushCandidate(element, "javdb-candidate");
          });
        },
        inferElementType() {
          return "javdb-candidate";
        },
        getLookupTitle(element) {
          return getJavDbLookupTitle(element);
        }
      };
    }
    function createSehuatangScanner() {
      return {
        collectCandidates(root, pushCandidate) {
          const titleLinkSelectors = Array.from(new Set([
            settings.selectors.sehuatang.titleLinks,
            "a.xst",
            'li.pbw h3 a[href*="viewthread"]'
          ].filter(Boolean)));
          titleLinkSelectors.forEach((selector) => {
            collectMatchingElements(root, selector, (element) => {
              pushCandidate(element, "sehuatang-title-link");
            });
          });
          if (root === document) {
            pushCandidate(
              document.querySelector(settings.selectors.sehuatang.threadSubject),
              "sehuatang-thread-subject"
            );
          } else {
            collectMatchingElements(root, settings.selectors.sehuatang.threadSubject, (element) => {
              pushCandidate(element, "sehuatang-thread-subject");
            });
          }
          collectMatchingElements(root, "td.t_f, div.t_f", (element) => {
            if (extractCode(element.textContent || "")) {
              pushCandidate(element, "sehuatang-post");
            }
          });
        },
        inferElementType(element) {
          return getSehuatangElementType(element, settings.selectors.sehuatang.threadSubject);
        },
        getLookupTitle(element) {
          return getSehuatangLookupTitle(element);
        }
      };
    }
    function buildSiteScanners() {
      return {
        javbus: createJavBusScanner(),
        javdb: createJavDbScanner(),
        sehuatang: createSehuatangScanner()
      };
    }
    function collectJavDbRoots(root = document) {
      const roots = [];
      const seen = /* @__PURE__ */ new Set();
      settings.selectors.javdb.preferredCandidates.forEach((selector) => {
        collectMatchingElements(root, selector, (element) => {
          if (shouldKeepJavDbRootElement(element)) {
            addJavDbRootIfEligible({
              element,
              seen,
              roots,
              isInternal: isInternalElement(element)
            });
          }
        });
      });
      return roots;
    }
    function shouldKeepJavDbRootCandidate({ textContent = "", clipboardText = "" } = {}) {
      return Boolean(extractCode(clipboardText || textContent));
    }
    function shouldKeepJavDbRootElement(element) {
      const { textContent, clipboardText } = getCandidateTextSources(element);
      return shouldKeepJavDbRootCandidate({ textContent, clipboardText });
    }
    function shouldPushJavDbRoot({ element, seen, isInternal = false } = {}) {
      return Boolean(element && !seen?.has(element) && !isInternal);
    }
    function addJavDbRootIfEligible({ element, seen, roots, isInternal = false } = {}) {
      if (!shouldPushJavDbRoot({ element, seen, isInternal })) {
        return false;
      }
      seen.add(element);
      roots.push(element);
      return true;
    }
    function isJavBusPage() {
      return ["javbus.com", "www.javbus.com"].includes(window.location.hostname);
    }
    function isJavDbPage() {
      return ["javdb.com", "www.javdb.com"].includes(window.location.hostname);
    }
    function isSehuatangPage() {
      return window.location.hostname === "www.sehuatang.net";
    }
    const cards = '.movie-box, .movie-list .item, .movie-list .box, .movie-list .movie-item, li.pbw, tbody[id^="normalthread_"], tr[id^="normalthread_"]';
    const bindings = /* @__PURE__ */ new Map();
    let observer;
    const dirtyRoots = /* @__PURE__ */ new Set();
    function resetPageDetectionState() {
      revision++;
      closeDeleteConfirmPopover();
      details.clear();
      visibility?.disconnect();
      closeHover();
      window.clearTimeout(filterTimer);
      filterTimer = null;
      dirtyRoots.clear();
      window.clearTimeout(scanTimer);
      lookupCache.clear();
      for (const badge of bindings.keys()) badge.remove();
      bindings.clear();
      restoreHiddenCards();
    }
    function startDetection() {
      observer = new MutationObserver((records) => {
        if (!window.document?.body) return;
        for (const record of records) {
          const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
          if (!target || isInternalElement(target)) continue;
          const nodes = [...record.addedNodes, ...record.removedNodes];
          if (nodes.length && nodes.every((n) => badgeActions.has(n) || isInternalElement(n))) continue;
          if (target === document.body && nodes.length) {
            for (const node of record.addedNodes) if (node.nodeType === 1) dirtyRoots.add(node);
          } else dirtyRoots.add(target.closest(cards + ", td.t_f, div.t_f, h2.title, .video-title, .panel-block") || target);
        }
        if (!dirtyRoots.size && ![...bindings.keys()].some((b) => !b.isConnected)) return;
        window.clearTimeout(scanTimer);
        scanTimer = window.setTimeout(() => {
          const roots = [...dirtyRoots].filter((root) => root.isConnected);
          dirtyRoots.clear();
          for (const [badge, action] of bindings) {
            if (!badge.isConnected || !action.anchor.isConnected || roots.some((root) => root.contains(action.anchor))) {
              badge.remove();
              visibility?.unobserve(badge);
              if (hovering === action) closeHover();
              bindings.delete(badge);
            }
          }
          for (const root of roots) if (!roots.some((other) => other !== root && other.contains(root))) scanCurrentPage(root, false);
          updateFilters();
          updateStatusPanel();
          void refresh();
        }, 180);
      });
      observer.observe(document.body, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-clipboard-text", "data-av"]
      });
      void refresh();
      scanCurrentPage();
    }
    function reliable() {
      return hasUsableEmbyIndex() && !embyCache.lastRefreshFailedAt && !embyCache.refreshInProgress && !isCacheExpired();
    }
    function lookup(title) {
      if (!hasValidEmbyConfig()) return { error: "请先配置 Emby" };
      if (!hasUsableEmbyIndex()) return { pending: embyCache.refreshInProgress, error: embyCache.lastRefreshError || "请刷新索引" };
      const key = normalizeLookupKey(title);
      if (!lookupCache.has(key)) {
        if (lookupCache.size >= 800) lookupCache.delete(lookupCache.keys().next().value);
        lookupCache.set(key, embyCache.itemCount === 0 ? { exists: false } : checkMovieExists(embyCache, title, { allowStale: true }));
      }
      const result = lookupCache.get(key);
      if (!result.exists && !reliable()) return { pending: embyCache.refreshInProgress, error: "旧索引未命中，请刷新" };
      return result;
    }
    function scanCurrentPage(root = document, updateUi = true) {
      isProcessing = true;
      try {
        for (const { element, type } of collectCandidates(root)) {
          const title = getLookupTitle(element, type);
          if (title && extractCode(title)) renderBadge(element, title, false);
        }
        if (root !== document && root.closest("script,style,textarea,select,option,noscript")) return;
        for (const { anchor, code } of collectGenericCodeOccurrences(root)) renderBadge(anchor, code.full, true);
      } finally {
        isProcessing = false;
        if (updateUi) {
          updateFilters();
          updateStatusPanel();
        }
      }
    }
    function renderBadge(anchor, title, generic) {
      const query = normalizeLookupKey(title);
      const result = lookup(title);
      const strong = result.code === query && !!result.versions;
      let model;
      if (result.exists) {
        model = buildExistsBadgeModel(result.item, result.matchType);
        if (!strong) model.text = "疑似入库";
        if (result.versions?.length > 1) model.text += " ×" + result.versions.length;
        if (!reliable()) model.text += " · 旧";
      } else if (result.pending) model = buildPendingBadgeModel();
      else if (result.error) model = buildFailedBadgeModel(result.error);
      else model = buildMissingBadgeModel(query);
      const badge = createBadge(model);
      if (generic) {
        badge.title = query + "\n" + badge.title;
        if (extractAllCodes(anchor.textContent).length > 1) badge.querySelector(".ec-label").textContent = query + " · " + model.text;
      }
      badge.dataset.code = query;
      const action = {
        anchor,
        badge,
        query,
        generic,
        strong,
        result,
        revision,
        source: getCurrentEmbySourceKey(),
        serverId: embyCache.serverId,
        kind: model.variant
      };
      if (strong) action.pageText = pageDescription(anchor);
      badgeActions.set(badge, action);
      if (result.exists) {
        const versions = document.createElement("button");
        versions.className = "ec-versions";
        versions.type = "button";
        versions.textContent = "版本";
        versions.title = "查看 LTX 标记、画质、字幕与版本管理";
        versions.prepend(icon("layers"));
        badge.appendChild(versions);
        if (strong) {
          const remove = el("button", "ec-delete", "删除");
          remove.type = "button";
          remove.prepend(icon("trash"));
          remove.disabled = !reliable();
          remove.title = remove.disabled ? "请先刷新索引" : "核对并删除 " + query;
          action.removeButton = remove;
          badge.append(remove);
        }
      }
      if (generic) {
        badge.dataset.ecGeneric = "true";
        badge.dataset.ecGenericCode = query;
        anchor.appendChild(badge);
      } else insertBadge(anchor, badge);
      if (badge.isConnected) {
        bindings.set(badge, action);
        if (strong && reliable()) {
          badge.removeAttribute("title");
          if (visibility) visibility.observe(badge);
          else if (badge.getClientRects().length) loadSummary(action);
        }
      }
    }
    function restoreHiddenCards() {
      for (const node of hiddenCards) node.classList.remove("ec-filtered");
      hiddenCards.clear();
    }
    function pageDescription(anchor) {
      const area = anchor.closest(cards + ", .video-meta-panel, .photo-info, .video-title, h2.title, h3") || anchor;
      const words = [];
      const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.parentElement.closest(".ec-badge,script,style")) words.push(node.nodeValue);
      }
      return words.join(" ");
    }
    function changeView(next) {
      Object.assign(view, normalizeView(next));
      try {
        GM_setValue(viewKey, view);
      } catch {
        showToast("筛选设置未能保存", "warn");
      }
      syncControls();
      for (const action of bindings.values()) if (action.media) paintSummary(action);
      updateFilters();
      applyPanelMode();
    }
    function syncControls() {
      toolsUI.sync();
      const active = view.mode !== "all" || needsMedia(view);
      filterButton.replaceChildren(icon(active ? "eye" : "hide"), active ? "显示全部" : "隐藏已入库");
      filterButton.setAttribute("aria-pressed", String(active));
    }
    function paintSummary(action) {
      const line = mediaLine(action.media, view.fields);
      action.badge.querySelector(".ec-summary")?.remove();
      if (line.childElementCount) action.badge.append(line);
    }
    function loadSummary(action, priority = false) {
      if (!action.strong || !current(action) || !reliable()) return;
      if (action.loading && !(priority && action.media?.incomplete)) return action.loading;
      visibility?.unobserve(action.badge);
      action.loading = Promise.allSettled(action.result.versions.map((item) => details.get(item.id, priority))).then((results) => {
        if (!current(action) || !reliable()) return;
        const items = results.map((r) => r.value).filter(Boolean);
        action.media = summarize(items, action.pageText, items.length !== results.length);
        paintSummary(action);
        if (needsMedia(view) && !filterTimer) filterTimer = window.setTimeout(() => {
          filterTimer = null;
          updateFilters();
        }, 40);
      });
      return action.loading;
    }
    function updateFilters() {
      if (!toolsUI) return;
      const ready = reliable();
      const groups = /* @__PURE__ */ new Map();
      let pending = 0, failed = 0;
      for (const [badge, action] of bindings) {
        if (!badge.isConnected) continue;
        const card = action.anchor.closest(cards);
        if (!card) continue;
        if (ready && action.strong && needsMedia(view)) {
          if (!action.media) {
            pending++;
            loadSummary(action);
          } else if (action.media.incomplete) failed++;
        }
        groups.set(card, !ready || groups.get(card) || matchesView(action, view));
      }
      for (const node of hiddenCards) if (groups.get(node) !== false) {
        node.classList.remove("ec-filtered");
        hiddenCards.delete(node);
      }
      for (const [node, visible] of groups) if (!visible && !hiddenCards.has(node)) {
        node.classList.add("ec-filtered");
        hiddenCards.add(node);
      }
      toolsUI.note.textContent = !ready ? "索引就绪后自动应用" : !groups.size ? "仅筛选列表卡片" : [
        "显示 " + (groups.size - hiddenCards.size) + " / " + groups.size + " 张卡片",
        pending && "读取中 " + pending,
        failed && "详情不全保留 " + failed
      ].filter(Boolean).join(" · ");
    }
    function openDuplicates() {
      if (!reliable()) return showToast("请先刷新索引。", "warn");
      const box = openBox("重复影片管理");
      const groups = duplicateGroups(embyCache.codeIndex);
      const active = () => box === deleteConfirmElement && reliable();
      duplicateCenter({
        box,
        groups,
        active,
        load: (id) => details.get(id),
        button: createStatusActionButton,
        show: (group) => {
          if (!active()) return;
          showVersions({
            library: true,
            strong: true,
            revision,
            serverId: embyCache.serverId,
            source: getCurrentEmbySourceKey(),
            query: group.code,
            result: { versions: group.versions, item: group.versions[0] }
          });
        }
      });
    }
    let hoverTimer, hoverCard, hovering;
    function closeHover() {
      window.clearTimeout(hoverTimer);
      hoverCard?.remove();
      hovering = hoverCard = null;
    }
    function placeHover(action) {
      const rect = action.badge.getBoundingClientRect();
      const top = rect.bottom + 6;
      const { offsetWidth: w, offsetHeight: h } = hoverCard;
      hoverCard.style.left = clamp(rect.left, 8, window.innerWidth - w - 8) + "px";
      hoverCard.style.top = clamp(top + h < window.innerHeight ? top : rect.top - h - 6, 8, window.innerHeight - h - 8) + "px";
    }
    async function previewHover(action) {
      if (deleteConfirmElement || !current(action) || !reliable()) return;
      hovering = action;
      const pop = el("div", "ec-hover");
      hoverCard = pop;
      pop.setAttribute("role", "region");
      pop.setAttribute("aria-label", action.query + " 媒体详情");
      const title = el("strong", "", action.query);
      const body = el("div", "ec-muted", "正在读取媒体信息…");
      pop.append(title, body);
      pop.onmouseenter = () => window.clearTimeout(hoverTimer);
      pop.onmouseleave = deferClose;
      pop.onfocusin = () => window.clearTimeout(hoverTimer);
      pop.onfocusout = deferClose;
      privateRoot.append(pop);
      placeHover(action);
      await loadSummary(action, true);
      if (hoverCard !== pop) return;
      if (!current(action) || !action.media) return closeHover();
      body.replaceChildren();
      for (const source of action.media.sources.slice(0, 3)) body.append(el("p", "", source.info));
      if (action.media.date) body.append(el("p", "", "入库时间 " + action.media.date));
      if (action.media.incomplete) body.append(el("p", "", "部分详情不可用"));
      if (action.media.sources.length > 3) body.append(el("p", "", "共 " + action.media.sources.length + " 个媒体源"));
      const hint = qualityHint(action.pageText, action.media.incomplete ? [] : action.media.sources);
      if (hint) body.append(el("div", "ec-hint", hint));
      const controls = el("div", "ec-dialog-actions");
      controls.append(
        createStatusActionButton("打开 Emby", () => {
          if (current(action)) window.open(getEmbyDirectLink(action.result.item.id), "_blank", "noopener");
        }, "", "open"),
        createStatusActionButton("版本详情", () => showVersions(action), "", "layers"),
        createStatusActionButton("删除", () => requestRemoval(action), "danger-soft", "trash")
      );
      pop.append(controls);
      placeHover(action);
    }
    function deferClose() {
      window.clearTimeout(hoverTimer);
      hoverTimer = window.setTimeout(closeHover, 180);
    }
    function installHover() {
      function enter(event) {
        if (event.pointerType === "touch") return;
        const action = badgeActions.get(event.target.closest?.(".ec-badge"));
        if (!action?.strong) return;
        window.clearTimeout(hoverTimer);
        if (hovering === action) return;
        closeHover();
        hoverTimer = window.setTimeout(() => void previewHover(action), 320);
      }
      function leave(event) {
        const badge = event.target.closest?.(".ec-badge");
        if (badge && !badge.contains(event.relatedTarget)) deferClose();
      }
      for (const type of ["pointerover", "focusin"]) document.addEventListener(type, enter, true);
      for (const type of ["pointerout", "focusout"]) document.addEventListener(type, leave, true);
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeHover();
      });
      window.addEventListener("scroll", closeHover, { passive: true });
      window.addEventListener("resize", closeHover);
    }
    function requestRemoval(action) {
      if (!reliable()) return showToast("请刷新索引后再删除。", "warn");
      if (action.result.versions.length > 1) return showVersions(action, true);
      return confirmRemoval(action, action.result.item);
    }
    async function copyMissing() {
      if (!reliable()) return showToast("请先完成索引刷新。", "warn");
      const codes = /* @__PURE__ */ new Set();
      for (const badge of document.querySelectorAll(".ec-badge")) {
        const action = bindings.get(badge);
        if (action?.kind === "missing" && current(action) && extractCode(action.query)) codes.add(action.query);
      }
      if (!codes.size) return showToast("本页没有未入库番号。");
      const ok = await copyToClipboard([...codes].join("\n"));
      showToast(ok ? "已复制 " + codes.size + " 个未入库番号。" : "复制失败", ok ? "success" : "error");
    }
    function findGenericCodeAnchor(textNode, code) {
      let anchor = textNode?.parentElement;
      if (!anchor || anchor === document.body || anchor === document.documentElement) {
        return null;
      }
      const nextText = (textNode.nextSibling?.nodeValue || "").trim();
      if (/^[】\]）)]/.test(nextText) && anchor.parentElement && anchor.parentElement !== document.body) {
        if (normalizeText(anchor.parentElement.textContent || "").includes(code.full)) {
          anchor = anchor.parentElement;
        }
      }
      return anchor;
    }
    function canUseGenericCodeAnchor(anchor, code) {
      if (!anchor || isInternalElement(anchor)) return false;
      const scope = anchor.closest(cards + ", td.t_f, div.t_f, h2.title, li.pbw, h3, th.common, td.common, .photo-info, .video-title") || anchor;
      if (anchor.nextElementSibling?.dataset.code === code.full && badgeActions.has(anchor.nextElementSibling)) return false;
      return ![...scope.querySelectorAll(".ec-badge")].some((b) => badgeActions.get(b)?.query === code.full);
    }
    function collectGenericCodeOccurrences(root = document) {
      const occurrences = [];
      const seen = /* @__PURE__ */ new Map();
      const body = root === document ? document.body : root;
      if (!body) {
        return occurrences;
      }
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.matches("script, style, noscript, textarea, select, option") || isInternalElement(node)) {
              return NodeFilter.FILTER_REJECT;
            }
            return NodeFilter.FILTER_SKIP;
          }
          const parent = node.parentElement;
          if (!parent || !node.nodeValue || !node.nodeValue.trim()) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      while (walker.nextNode()) {
        const node = walker.currentNode;
        extractAllCodes(node.nodeValue).forEach((code) => {
          const anchor = findGenericCodeAnchor(node, code);
          if (!canUseGenericCodeAnchor(anchor, code)) {
            return;
          }
          if (!seen.has(anchor)) {
            seen.set(anchor, /* @__PURE__ */ new Set());
          }
          if (seen.get(anchor).has(code.full)) {
            return;
          }
          seen.get(anchor).add(code.full);
          occurrences.push({ anchor, code });
        });
      }
      return occurrences;
    }
    function collectCandidates(root = document) {
      const candidates = [];
      const seen = /* @__PURE__ */ new Set();
      const activeScanner = getActiveSiteScanner();
      function pushCandidate(element, type) {
        if (!element || seen.has(element) || isInternalElement(element)) {
          return;
        }
        seen.add(element);
        candidates.push({ element, type });
      }
      if (activeScanner) {
        activeScanner.collectCandidates(root, pushCandidate);
      }
      return candidates;
    }
    function collectMatchingElements(root, selector, callback) {
      if (!root || !selector) {
        return;
      }
      if (root.nodeType === Node.ELEMENT_NODE && root.matches(selector)) {
        callback(root);
      }
      if (typeof root.querySelectorAll === "function") {
        root.querySelectorAll(selector).forEach(callback);
      }
    }
    function isInternalElement(element, elementNodeType = Node.ELEMENT_NODE) {
      if (!element || element.nodeType !== elementNodeType) {
        return false;
      }
      return Boolean(element.closest(INTERNAL_ELEMENT_SELECTOR));
    }
    function getLookupTitle(element, type) {
      const activeScanner = getActiveSiteScanner();
      if (!activeScanner) {
        return null;
      }
      return activeScanner.getLookupTitle(element, type);
    }
    function getCandidateTextSources(element) {
      return {
        textContent: element?.textContent ? element.textContent.trim() : "",
        clipboardText: element?.getAttribute ? element.getAttribute("data-clipboard-text") : ""
      };
    }
    function getDefaultLookupText(element) {
      const { textContent, clipboardText } = getCandidateTextSources(element);
      if (clipboardText && extractCode(clipboardText)) {
        return clipboardText.trim();
      }
      return textContent;
    }
    function getJavBusElementType(element) {
      if (element?.tagName && element.tagName.toLowerCase() === "date") {
        return "javbus-date";
      }
      if (element?.matches && element.matches("savdiv.sav-id, .sav-id")) {
        return "javbus-av-id";
      }
      return "javbus-xpath";
    }
    function getJavBusLookupTitle(element) {
      if (!element) {
        return null;
      }
      if (element.matches && element.matches("savdiv.sav-id, .sav-id")) {
        const avValue = element.getAttribute("data-av");
        if (avValue && avValue.trim()) {
          return avValue.trim();
        }
        const text2 = element.textContent ? element.textContent.trim() : "";
        return text2 || null;
      }
      const text = getDefaultLookupText(element) || "";
      if (/^\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?$/.test(text)) {
        return null;
      }
      return text || null;
    }
    function getJavDbLookupText(element) {
      const { textContent, clipboardText } = getCandidateTextSources(element);
      if (clipboardText && extractCode(clipboardText)) {
        return clipboardText.trim();
      }
      const panelCodeValue = getJavDbPanelCodeValue(
        element?.closest ? element.closest(".panel-block, .first-block") : null
      );
      if (panelCodeValue) {
        return panelCodeValue;
      }
      return textContent;
    }
    function getJavDbPanelCodeValue(panelBlock) {
      if (!panelBlock?.querySelector) {
        return "";
      }
      const label = panelBlock.querySelector("strong, .label");
      const value = panelBlock.querySelector(".value");
      const labelText = label?.textContent ? label.textContent.trim().toLowerCase() : "";
      if (value && /(id|番号识别码|code|uid)/i.test(labelText)) {
        return value.textContent.trim();
      }
      return "";
    }
    function getJavDbLookupTitle(element) {
      const rawText = getJavDbLookupText(element);
      if (!rawText) {
        return null;
      }
      const code = extractCode(rawText);
      return code ? code.full : rawText;
    }
    function getSehuatangElementType(element, threadSubjectSelector) {
      if (element?.matches && element.matches(threadSubjectSelector)) {
        return "sehuatang-thread-subject";
      }
      return "sehuatang-title-link";
    }
    function getSehuatangLookupTitle(element) {
      const rawText = element?.matches && element.matches("td.t_f, div.t_f") ? (element.textContent || "").trim() : getDefaultLookupText(element);
      if (!rawText) {
        return null;
      }
      const code = extractCode(rawText);
      return code ? code.full : extractLeadingCode(rawText);
    }
    function findSehuatangPostCodeAnchor(postBody) {
      const code = extractCode(postBody.textContent || "");
      if (!code) {
        return null;
      }
      const aliases = /* @__PURE__ */ new Set([
        code.full,
        `${code.prefix}-${code.canonicalNumber}`,
        `${code.prefix}${code.canonicalNumber}`,
        `${code.prefix}-${code.number}`,
        `${code.prefix}${code.number}`
      ]);
      const aliasTexts = Array.from(aliases, (alias) => alias.replace(/\s+/g, ""));
      let best = null;
      postBody.querySelectorAll("strong, b, font, span, p, div").forEach((node) => {
        if (node.closest(".ec-badge")) {
          return;
        }
        const text = normalizeText(node.textContent || "").replace(/\s+/g, "");
        if (!text) {
          return;
        }
        const hit = aliasTexts.some((alias) => text.includes(alias));
        if (!hit) {
          return;
        }
        if (!best || text.length < best.textLength) {
          best = { node, textLength: text.length };
        }
      });
      if (!best) {
        return null;
      }
      return best.node;
    }
    function getInsertTarget(element) {
      if (isSehuatangPage() && element?.matches && element.matches("td.t_f, div.t_f")) {
        return findSehuatangPostCodeAnchor(element) || element;
      }
      if (element?.tagName?.toLowerCase() === "date") {
        const photoInfo = element.closest ? element.closest(".photo-info") : null;
        if (photoInfo) {
          return photoInfo.querySelector(".item-tag");
        }
      }
      if (element?.parentElement && element.parentElement.matches("h2.title")) {
        return element.parentElement;
      }
      if (isSehuatangPage() && element?.matches && element.matches('a[href*="viewthread"]')) {
        const titleHeading = element.closest ? element.closest("h3") : null;
        if (titleHeading) {
          return titleHeading;
        }
        const titleCell = element.closest ? element.closest("th.common, td.common") : null;
        if (titleCell) {
          return titleCell;
        }
        const listItem = element.closest ? element.closest("li.pbw") : null;
        if (listItem) {
          return listItem;
        }
      }
      return null;
    }
    function findExistingBadge(element, insertTarget) {
      if (!element) {
        return null;
      }
      const target = insertTarget === void 0 ? getInsertTarget(element) : insertTarget;
      if (target) {
        return target.querySelector(".ec-badge");
      }
      if (element.nextElementSibling && element.nextElementSibling.classList.contains("ec-badge")) {
        return element.nextElementSibling;
      }
      return null;
    }
    function initTabSyncChannel() {
      if (typeof BroadcastChannel !== "function") return;
      try {
        tabSyncChannel = new BroadcastChannel("emby-checker-refresh");
        tabSyncChannel.onmessage = (event) => {
          if (event.data === "refresh" && !deletingItemIds.size) {
            closeDeleteConfirmPopover();
            void refresh(true);
          }
        };
      } catch {
      }
    }
    function closeDeleteConfirmPopover() {
      if (deleteConfirmCleanup) {
        deleteConfirmCleanup();
        deleteConfirmCleanup = null;
      }
      if (deleteConfirmElement) {
        deleteConfirmElement.remove();
        deleteConfirmElement = null;
      }
    }
    function current(action) {
      if (!action || action.revision !== revision || action.source !== getCurrentEmbySourceKey() || action.serverId !== embyCache.serverId) return false;
      if (action.library) return embyCache.codeIndex.get(action.query) === action.result.versions;
      return action.badge.isConnected && action.anchor.isConnected && bindings.get(action.badge) === action;
    }
    function openBox(title) {
      closeHover();
      closeDeleteConfirmPopover();
      const box = el("dialog", "ec-confirm");
      box.setAttribute("aria-label", title);
      const header = el("div", "ec-dialog-head");
      const close = createPanelIconButton("关闭", "close", closeDeleteConfirmPopover);
      header.append(el("strong", "", title), close);
      box.append(header);
      privateRoot.appendChild(box);
      deleteConfirmElement = box;
      const escape = (event) => {
        if (event.key !== "Escape" && event.type !== "cancel") return;
        event.preventDefault();
        if (!submitting) closeDeleteConfirmPopover();
      };
      box.addEventListener("cancel", escape);
      document.addEventListener("keydown", escape);
      deleteConfirmCleanup = () => {
        document.removeEventListener("keydown", escape);
        const field = box.querySelector("input");
        if (field) field.value = "";
        box.close?.();
      };
      if (box.showModal) box.showModal();
      else box.setAttribute("open", "");
      return box;
    }
    function itemUrl(config, id) {
      return validBase(config.serverUrl) + "/Users/" + encodeURIComponent(config.userId) + "/Items/" + encodeURIComponent(id) + "?Fields=MediaSources,MediaStreams,Path,OriginalTitle,DateCreated,Tags";
    }
    function canRemove(action, item) {
      return current(action) && action.strong && reliable() && !!item.id && embyCache.entries.has(item.id) && action.result.versions.some((v) => v.id === item.id);
    }
    function itemLabel(item) {
      const type = item.type === "Series" ? "剧集" : item.type === "Movie" ? "电影" : "条目";
      return type + " · ID " + item.id;
    }
    function renderMedia(parent, preview, action) {
      const sources = describeSources(preview);
      if (sources.length > 1 && sources.some((source) => source.itemLtx)) {
        parent.append(el("div", "ec-note", "条目标签含 LTX破解，合并媒体源请以各文件名标记为准。"));
      }
      for (const source of sources) {
        const tags = el("div", "ec-tags");
        for (const text of source.tags) {
          const tag = el("span", text === "LTX破解" ? "ec-tag-ltx" : "", text);
          if (text === "LTX破解") tag.title = "识别依据：" + source.ltxFrom.join("、");
          if (text === "未识别 LTX") tag.title = "未识别到此媒体源的 LTX破解 标记，不代表确定非 LTX";
          if (source.chinese && (text.startsWith("字幕 ") || text.startsWith("中字"))) tag.title = "中字识别依据：" + source.chineseFrom.join("、");
          tags.append(tag);
        }
        parent.append(tags);
      }
      if (sources.length > 1) parent.append(el("div", "ec-note", "合并条目 · " + sources.length + " 个媒体源"));
      if (action.library || action.result.versions?.length > 1) return;
      const hint = qualityHint(action.pageText || "", sources);
      if (hint) parent.append(el("div", "ec-hint", hint));
    }
    function showVersions(action, choosing = false) {
      if (!current(action) || deletingItemIds.size) return;
      const box = openBox(action.query + (choosing ? " · 选择要删除的版本" : " · 版本与画质"));
      if (action.library) box.append(createStatusActionButton("返回重复管理", openDuplicates, "", "layers"));
      else if (action.strong && action.result.versions.length > 1) {
        const hints = el("div");
        box.append(hints);
        Promise.resolve(loadSummary(action, true)).then(() => {
          if (deleteConfirmElement !== box || !action.media || action.media.incomplete) return;
          const message = qualityHint(action.pageText, action.media.sources);
          if (message) hints.append(el("div", "ec-hint", message));
        });
      }
      for (const item of action.result.versions || [action.result.item]) {
        if (deleteConfirmElement !== box || !current(action)) return;
        const row = el("div", "ec-version");
        const description = el("div", "ec-muted", "读取媒体信息…");
        const actions = el("div", "ec-dialog-actions");
        actions.append(createStatusActionButton("打开 Emby", () => {
          if (current(action)) window.open(getEmbyDirectLink(item.id), "_blank", "noopener");
        }, "", "open"));
        if (canRemove(action, item)) {
          actions.append(createStatusActionButton("删除", () => {
            if (deleteConfirmElement === box) return confirmRemoval(action, item);
          }, "danger-soft", "trash"));
        }
        row.append(el("strong", "", item.name), el("div", "ec-muted", itemLabel(item)), description, actions);
        box.append(row);
        void loadVersionDetails(box, action, item, description);
      }
    }
    async function loadVersionDetails(box, action, item, description) {
      try {
        const preview = await details.get(item.id, true);
        if (deleteConfirmElement !== box || !current(action)) return;
        if (preview?.Id !== item.id) throw new Error("未获取到此条目的媒体信息");
        description.replaceChildren();
        renderMedia(description, preview, action);
      } catch (err) {
        description.textContent = "读取失败，" + err.message;
      }
    }
    async function displayItemDetails(box, target, action, item, config) {
      try {
        const preview = await http.requestJsonOnce(itemUrl(config, item.id), 8e3, config.apiKey);
        if (box !== deleteConfirmElement || !current(action) || deletingItemIds.size) return;
        if (preview?.Id !== item.id) throw new Error("未获取到此条目的媒体信息");
        target.replaceChildren();
        const sources = Array.isArray(preview.MediaSources) ? preview.MediaSources : [];
        const paths2 = [...new Set([preview.Path, ...sources.map((source) => source?.Path)].filter(Boolean))];
        if (sources.length > 1 || preview.IsMultiPart || preview.PartCount > 1) {
          target.append(el("div", "ec-note", "此条目包含多个媒体源或分段，删除将影响整个条目。"));
        }
        renderMedia(target, preview, action);
        if (paths2.length) {
          const files = el("dl", "ec-file");
          files.append(el("dt", "", "文件路径"), el("dd", "", paths2.join("\n")));
          target.append(files);
        }
      } catch {
        target.textContent = "媒体详情不可用，将按上方条目 ID 删除。";
      }
    }
    function confirmRemoval(action, item) {
      if (deletingItemIds.size || !canRemove(action, item)) return showToast("请刷新索引后重试。", "warn");
      const series = item.type === "Series";
      const box = openBox(series ? "确认删除整部剧集" : "确认删除条目");
      const config = { ...settings.emby };
      const base = validBase(config.serverUrl);
      const meta = el("dl", "ec-file");
      meta.append(el("dt", "", "服务器"), el("dd", "", base), el("dt", "", "删除对象"), el("dd", "", itemLabel(item)));
      const media = el("div", "ec-muted", "读取媒体详情…");
      box.append(el("strong", "ec-code", action.query), el("div", "", item.name), meta, media);
      const extra = el("details", "ec-temp");
      const input = el("input", "ec-settings-input");
      input.type = "password";
      input.autocomplete = "new-password";
      input.placeholder = "留空使用当前密钥，仅本次有效";
      input.setAttribute("aria-label", "临时删除密钥");
      extra.append(el("summary", "", "临时删除密钥（可选）"), input);
      const warning = el("div", "ec-warning", series ? "将永久删除整部剧集，可能同时移除所有季、集及关联文件，无法撤销。" : "将永久删除该 Emby 条目，可能同时移除其全部媒体源和关联文件，无法撤销。");
      warning.prepend(icon("warn"));
      const buttons = el("div", "ec-dialog-actions");
      const cancel = createStatusActionButton("取消", closeDeleteConfirmPopover);
      const submit = createStatusActionButton("永久删除", async () => {
        const check = () => {
          const saved = GM_getValue(STORAGE_KEYS.settings, null)?.emby;
          return box === deleteConfirmElement && box.isConnected && saved && validBase(saved.serverUrl) === base && saved.userId === config.userId && saved.apiKey === config.apiKey && normalizeLibraryIds(saved.libraryIds).sort().join(",") === normalizeLibraryIds(config.libraryIds).sort().join(",") && canRemove(action, item);
        };
        if (deletingItemIds.size || box !== deleteConfirmElement) return;
        deletingItemIds.add(item.id);
        submit.disabled = true;
        submit.textContent = "核对中…";
        const key = input.value.trim() || config.apiKey;
        input.value = "";
        input.disabled = true;
        try {
          const stillCurrent = await deleteLibraryItem({
            itemId: item.id,
            serverId: action.serverId,
            check,
            getServer: () => http.requestJsonOnce(base + "/System/Info", 15e3, key),
            remove: (id) => new Promise((resolve, reject) => {
              submitting = true;
              cancel.disabled = true;
              box.querySelector(".ec-icon-btn").disabled = true;
              submit.textContent = "正在删除…";
              GM_xmlhttpRequest({
                method: "DELETE",
                url: base + "/Items/" + encodeURIComponent(id),
                timeout: 45e3,
                anonymous: true,
                redirect: "error",
                headers: { "X-Emby-Token": key },
                onload: (r) => resolve(r.status),
                onerror: () => reject(new Error("删除结果未知，请在 Emby 核对。")),
                onabort: () => reject(new Error("删除请求中断，请在 Emby 核对。")),
                ontimeout: () => reject(new Error("删除超时，请在 Emby 核对。"))
              });
            })
          });
          if (stillCurrent && action.source === getCurrentEmbySourceKey() && action.serverId === embyCache.serverId) {
            applyDeletedItem(item.id);
            showToast("已删除选定版本。", "success");
          } else {
            showToast("删除请求已完成，页面已变化，正在核对索引。", "warn");
            window.setTimeout(() => void refresh(true), 0);
          }
          tabSyncChannel?.postMessage("refresh");
        } catch (error) {
          if (box === deleteConfirmElement || submitting) showToast(error.message, "error");
        } finally {
          deletingItemIds.delete(item.id);
          submitting = false;
          if (box === deleteConfirmElement) closeDeleteConfirmPopover();
        }
      }, "danger", "trash");
      buttons.append(cancel, submit);
      box.append(extra, warning, buttons);
      void displayItemDetails(box, media, action, item, config);
      cancel.focus();
    }
    function applyDeletedItem(id) {
      invalidateRefreshContext();
      if (!embyCache.entries.delete(id)) return;
      for (const index of [embyCache.exactIndex, embyCache.cleanIndex]) {
        for (const [key, value] of index) if (value.id === id) index.delete(key);
      }
      const siblings = /* @__PURE__ */ new Set();
      for (const [code, versions] of embyCache.codeIndex) {
        if (!versions.some((v) => v.id === id)) continue;
        const remaining = versions.filter((v) => v.id !== id);
        remaining.forEach((v) => siblings.add(embyCache.entries.get(v.id)));
        if (remaining.length) embyCache.codeIndex.set(code, remaining);
        else embyCache.codeIndex.delete(code);
      }
      indexEmbyItems([...siblings], embyCache.exactIndex, embyCache.cleanIndex, embyCache.codeIndex);
      embyCache.itemCount = embyCache.entries.size;
      persistIndexCache();
      resetPageDetectionState();
      scanCurrentPage();
    }
    function installBadgeDelegation() {
      document.addEventListener("click", (event) => {
        const badge = event.target.closest?.(".ec-badge");
        const action = badgeActions.get(badge);
        if (!current(action)) return;
        event.preventDefault();
        event.stopPropagation();
        if (action.kind === "exists") {
          if (event.target.closest(".ec-delete")) return requestRemoval(action);
          if (event.target.closest(".ec-versions,.ec-summary")) return void showVersions(action);
        }
        const url = action.kind === "exists" ? getEmbyDirectLink(action.result.item.id) : action.kind === "missing" ? getEmbySearchLink(action.query) : null;
        if (url) window.open(url, "_blank", "noopener");
      }, true);
      document.addEventListener("contextmenu", async (event) => {
        const badge = event.target.closest?.(".ec-badge");
        const action = badgeActions.get(badge);
        if (!current(action) || action.kind !== "missing") return;
        event.preventDefault();
        event.stopPropagation();
        const feedback = buildMissingBadgeCopyFeedback(await copyToClipboard(action.query), action.query);
        badge.title = feedback.title;
        showToast(feedback.toastMessage, feedback.toastType);
      }, true);
    }
    function loadPanelState() {
      const saved = GM_getValue(STORAGE_KEYS.panelState, null);
      if (!saved || typeof saved !== "object") {
        return {
          top: 16,
          right: 16,
          left: null,
          docked: false,
          side: "right",
          hidden: false
        };
      }
      return {
        top: Number.isFinite(saved.top) ? saved.top : 16,
        right: Number.isFinite(saved.right) ? saved.right : 16,
        left: Number.isFinite(saved.left) ? saved.left : null,
        docked: Boolean(saved.docked),
        side: saved.side === "left" ? "left" : "right",
        hidden: Boolean(saved.hidden)
      };
    }
    function persistPanelState() {
      GM_setValue(STORAGE_KEYS.panelState, {
        top: panelState.top,
        right: panelState.right,
        left: panelState.left,
        docked: panelState.docked,
        side: panelState.side,
        hidden: panelState.hidden
      });
    }
    function clamp(value, min, max) {
      return Math.min(max, Math.max(min, value));
    }
    async function handleForceRefresh() {
      if (!hasValidEmbyConfig()) return showToast("请先配置 Emby。", "warn");
      await refresh(true);
    }
    function handleRecheckPage() {
      resetPageDetectionState();
      void refresh();
      scanCurrentPage();
    }
    function registerMenuCommands() {
      try {
        GM_registerMenuCommand("配置 Emby 连接", configureEmbySettings);
        GM_registerMenuCommand("强制刷新 Emby 缓存", () => {
          void handleForceRefresh(true);
        });
        GM_registerMenuCommand("清空本地缓存", () => {
          handleClearCache(true);
        });
        GM_registerMenuCommand("重新检测当前页面", () => {
          void handleRecheckPage(true);
        });
        GM_registerMenuCommand(`调试日志: ${debugEnabled ? "关闭" : "开启"}`, () => {
          GM_setValue(STORAGE_KEYS.debugEnabled, !debugEnabled);
          showToast(`调试日志已${debugEnabled ? "关闭" : "开启"}，刷新页面后生效。`, "info");
        });
      } catch (error) {
        console.warn("[EmbyChecker] GM_registerMenuCommand 不可用，菜单命令已跳过:", error.message);
      }
    }
    function mountStatusPanel() {
      if (statusPanel || !document.body) {
        return;
      }
      statusPanelDocked = panelState.docked;
      statusPanel = document.createElement("div");
      statusPanel.className = "ec-panel";
      statusPanel.style.top = `${panelState.top}px`;
      statusPanel.style.right = panelState.left === null ? `${panelState.right}px` : "auto";
      statusPanel.style.left = panelState.left !== null ? `${panelState.left}px` : "auto";
      const header = document.createElement("div");
      header.className = "ec-panel-header";
      const headerLeft = document.createElement("div");
      headerLeft.className = "ec-panel-header-left";
      const brand = document.createElement("span");
      brand.className = "ec-brand";
      brand.append(icon("play"));
      brand.setAttribute("aria-hidden", "true");
      statusPanelHeaderTitle = document.createElement("span");
      statusPanelHeaderTitle.textContent = "Emby Checker";
      statusPanelHeaderTitle.className = "ec-panel-header-title";
      statusPanelHeaderTitle.title = "Emby Checker · JavBus / JavDB / Sehuatang";
      headerLeft.append(brand, statusPanelHeaderTitle);
      statusPanelHeaderTools = el("div", "ec-panel-header-tools");
      foldButton = createPanelIconButton("折叠面板", "fold", togglePanelCollapsed);
      statusPanelHeaderTools.append(
        createPanelIconButton("设置", "settings", configureEmbySettings),
        foldButton,
        createPanelIconButton("停靠 / 展开面板", "dock", togglePanelDocked),
        createPanelIconButton("隐藏面板", "close", () => setPanelHidden(true))
      );
      header.appendChild(headerLeft);
      header.appendChild(statusPanelHeaderTools);
      statusPanelBody = document.createElement("div");
      statusPanelBody.className = "ec-panel-body";
      statusPanelSettings = createSettingsPanel();
      statusPanelFooter = document.createElement("div");
      statusPanelFooter.className = "ec-panel-footer";
      refreshButton = createStatusActionButton("刷新索引", handleForceRefresh, "", "refresh");
      filterButton = createStatusActionButton("隐藏已入库", () => {
        changeView({ mode: view.mode !== "all" || needsMedia(view) ? "all" : "missing", fields: view.fields });
      }, "", "hide");
      toolsUI = viewControls({ view, change: changeView, button: createStatusActionButton, duplicates: openDuplicates });
      toolsUI.filters.addEventListener("toggle", applyPanelMode);
      syncControls();
      statusPanelFooter.append(
        filterButton,
        createStatusActionButton("复制未入库", copyMissing, "primary", "copy"),
        refreshButton,
        createStatusActionButton("重新检测", handleRecheckPage, "", "scan")
      );
      statusPanelBranding = el("details", "ec-panel-branding");
      const summary = el("summary");
      summary.append(icon("down"), "更多信息", el("span", "", "v" + SCRIPT_VERSION));
      moreInfo = el("div", "ec-details");
      statusPanelBranding.append(summary, moreInfo);
      statusPanelBranding.addEventListener("toggle", applyPanelMode);
      let clickTimer = null;
      header.addEventListener("click", () => {
        if (statusPanelDocked) return togglePanelDocked();
        if (clickTimer) {
          window.clearTimeout(clickTimer);
          clickTimer = null;
          togglePanelDocked();
          return;
        }
        clickTimer = window.setTimeout(() => {
          clickTimer = null;
          togglePanelCollapsed();
        }, 180);
      });
      statusPanel.addEventListener("mouseenter", () => {
        if (!statusPanelDocked) {
          return;
        }
        if (statusPanelPreviewTimer) {
          window.clearTimeout(statusPanelPreviewTimer);
        }
        statusPanelPreviewTimer = window.setTimeout(() => {
          statusPanelPreviewActive = true;
          applyPanelMode();
        }, 120);
      });
      statusPanel.addEventListener("mouseleave", () => {
        if (statusPanelPreviewTimer) {
          window.clearTimeout(statusPanelPreviewTimer);
          statusPanelPreviewTimer = null;
        }
        if (!statusPanelDocked) {
          return;
        }
        statusPanelPreviewActive = false;
        applyPanelMode();
      });
      statusPanel.appendChild(header);
      statusPanel.appendChild(statusPanelBody);
      statusPanel.appendChild(statusPanelSettings);
      statusPanel.append(toolsUI.root, statusPanelFooter);
      statusPanel.appendChild(statusPanelBranding);
      privateRoot.appendChild(statusPanel);
      mountReopenButton();
      attachPanelDrag(header);
      window.addEventListener("resize", () => {
        if (statusPanelDocked) {
          panelState.top = clamp(panelState.top, 12, Math.max(12, window.innerHeight - 84));
        } else if (statusPanel) {
          const width = statusPanel.offsetWidth || 286;
          const height = statusPanel.offsetHeight || 220;
          if (panelState.left !== null) {
            panelState.left = clamp(panelState.left, 8, Math.max(8, window.innerWidth - width - 8));
          } else {
            panelState.right = clamp(panelState.right, 8, Math.max(8, window.innerWidth - width - 8));
          }
          panelState.top = clamp(panelState.top, 8, Math.max(8, window.innerHeight - height - 8));
        }
        persistPanelState();
        applyPanelMode();
      });
      if (!statusPanelTimer) {
        statusPanelTimer = window.setInterval(() => {
          updateStatusPanel();
          if ((embyCache.lastUpdate || embyCache.lastRefreshFailedAt) && isCacheExpired() && !document.hidden) void refresh();
        }, 1e3);
      }
      applyPanelMode();
      updateStatusPanel();
    }
    function mountReopenButton() {
      if (reopenButton || !document.body) {
        return;
      }
      reopenButton = document.createElement("button");
      reopenButton.type = "button";
      reopenButton.append(icon("play"));
      reopenButton.title = "重新打开 Emby Checker 面板";
      reopenButton.setAttribute("aria-label", "重新打开 Emby Checker 面板");
      reopenButton.className = "ec-reopen-btn";
      reopenButton.addEventListener("click", () => {
        setPanelHidden(false);
      });
      privateRoot.appendChild(reopenButton);
    }
    function createSettingsPanel() {
      const panel = document.createElement("div");
      panel.className = "ec-settings-panel";
      const title = document.createElement("div");
      title.textContent = "Emby 设置";
      title.className = "ec-settings-title";
      panel.appendChild(title);
      statusPanelSettingsInputs = {};
      const form = document.createElement("div");
      form.className = "ec-settings-form";
      const connectionSection = createSettingsSection("连接配置");
      const scopeSection = createSettingsSection("检测范围");
      const cacheSection = createSettingsSection("缓存管理");
      const serverUrlField = createSettingsField("服务器地址", "text", "http://127.0.0.1:8096");
      const apiKeyField = createSettingsField("API Key", "password", "同一服务器留空沿用已保存密钥", { revealable: true });
      const userIdField = createSettingsField("User ID", "password", "输入 Emby User ID", { revealable: true });
      const libraryIdsField = createSettingsField("媒体库 ID", "textarea", "可选，每行一个库 ID", {
        hint: "留空检测全库。填写后刷新和搜索只在这些库中进行。"
      });
      const cacheField = createSettingsField("缓存时长(分钟)", "number", "20");
      const cooldownField = createSettingsField("失败冷却(秒)", "number", "60");
      statusPanelSettingsInputs.serverUrl = serverUrlField.input;
      statusPanelSettingsInputs.apiKey = apiKeyField.input;
      statusPanelSettingsInputs.userId = userIdField.input;
      statusPanelSettingsInputs.libraryIds = libraryIdsField.input;
      statusPanelSettingsInputs.cacheMinutes = cacheField.input;
      statusPanelSettingsInputs.cooldownSeconds = cooldownField.input;
      connectionSection.body.appendChild(serverUrlField.wrapper);
      connectionSection.body.appendChild(apiKeyField.wrapper);
      connectionSection.body.appendChild(userIdField.wrapper);
      scopeSection.body.appendChild(libraryIdsField.wrapper);
      cacheSection.body.appendChild(cacheField.wrapper);
      cacheSection.body.append(cooldownField.wrapper, createStatusActionButton("清空缓存", () => handleClearCache(false), "danger-soft", "trash"));
      form.appendChild(connectionSection.wrapper);
      form.appendChild(scopeSection.wrapper);
      form.appendChild(cacheSection.wrapper);
      const hint = document.createElement("div");
      hint.textContent = "建议使用 HTTPS 和只读密钥。换服务器需重新输入密钥。导出不含密钥，导入旧配置也不会读取其中的密钥。";
      hint.className = "ec-settings-hint";
      form.appendChild(hint);
      panel.appendChild(form);
      const importBox = document.createElement("div");
      importBox.className = "ec-import-box";
      const importTitle = document.createElement("div");
      importTitle.textContent = "导入配置 JSON";
      importTitle.className = "ec-import-title";
      const importHint = document.createElement("div");
      importHint.textContent = "粘贴导出的 JSON 后，先点“应用导入”回填到表单，再决定是否保存。";
      importHint.className = "ec-import-hint";
      const importTextarea = document.createElement("textarea");
      importTextarea.placeholder = '{\n  "settings": {\n    "emby": {\n      "serverUrl": "http://127.0.0.1:8096"\n    }\n  }\n}';
      importTextarea.spellcheck = false;
      importTextarea.rows = 8;
      importTextarea.className = "ec-import-textarea";
      importTextarea.addEventListener("click", (event) => {
        event.stopPropagation();
      });
      importTextarea.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
      });
      const importActions = document.createElement("div");
      importActions.className = "ec-import-actions";
      const applyImportButton = createStatusActionButton("应用导入", async () => {
        await applyImportedSettingsFromPanel();
      });
      const dismissImportButton = createStatusActionButton("取消导入", () => {
        resetSettingsImportPanel();
      });
      importActions.appendChild(applyImportButton);
      importActions.appendChild(dismissImportButton);
      importBox.appendChild(importTitle);
      importBox.appendChild(importHint);
      importBox.appendChild(importTextarea);
      importBox.appendChild(importActions);
      panel.appendChild(importBox);
      statusPanelImportBox = importBox;
      statusPanelImportTextarea = importTextarea;
      const actions = document.createElement("div");
      actions.className = "ec-settings-actions";
      const saveButton = createStatusActionButton("保存设置", async () => {
        await saveSettingsFromPanel();
      }, "primary");
      const cancelButton = createStatusActionButton("取消", () => {
        syncSettingsFormValues();
        statusPanelSettingsVisible = false;
        applyPanelMode();
      });
      const testButton = createStatusActionButton("测试连接", async () => {
        await testConnectionFromPanel();
      }, "secondary");
      const exportButton = createStatusActionButton("导出配置", async () => {
        await exportSettingsFromPanel();
      });
      const importButton = createStatusActionButton("导入配置", async () => {
        await importSettingsFromPanel();
      });
      const resetButton = createStatusActionButton("恢复默认", () => {
        restoreDefaultSettingsForm();
      }, "secondary");
      connectionSection.body.append(testButton);
      const transfer = createSettingsSection("配置导入导出");
      transfer.body.className = "ec-import-actions";
      transfer.body.append(exportButton, importButton, resetButton);
      form.append(transfer.wrapper);
      actions.append(cancelButton, saveButton);
      saveButton.classList.add("primary");
      panel.appendChild(actions);
      syncSettingsFormValues();
      return panel;
    }
    function createSettingsSection(titleText) {
      const wrapper = document.createElement("div");
      wrapper.className = "ec-settings-section";
      const title = document.createElement("div");
      title.textContent = titleText;
      title.className = "ec-settings-section-title";
      wrapper.appendChild(title);
      const body = document.createElement("div");
      wrapper.appendChild(body);
      return { wrapper, body };
    }
    function createSettingsField(labelText, inputType, placeholder, options = {}) {
      const wrapper = document.createElement("div");
      wrapper.className = "ec-settings-field";
      const label = document.createElement("div");
      label.textContent = labelText;
      label.className = "ec-settings-label";
      wrapper.appendChild(label);
      let inputElement = null;
      if (inputType === "password-toggle" || options.revealable) {
        const inputRow = document.createElement("div");
        inputRow.className = "ec-settings-input-row";
        inputElement = document.createElement("input");
        inputElement.type = inputType === "password" || options.revealable ? "password" : inputType || "password";
        inputElement.placeholder = placeholder || "";
        inputElement.className = "ec-settings-input";
        inputElement.addEventListener("click", (event) => {
          event.stopPropagation();
        });
        inputElement.addEventListener("pointerdown", (event) => {
          event.stopPropagation();
        });
        inputRow.appendChild(inputElement);
        const toggleButton = document.createElement("button");
        toggleButton.type = "button";
        toggleButton.textContent = "显示";
        toggleButton.className = "ec-toggle-btn";
        let visible = false;
        toggleButton.addEventListener("click", () => {
          visible = !visible;
          inputElement.type = visible ? "text" : "password";
          toggleButton.textContent = visible ? "隐藏" : "显示";
        });
        inputElement._setSensitiveVisibility = (nextVisible) => {
          visible = Boolean(nextVisible);
          inputElement.type = visible ? "text" : "password";
          toggleButton.textContent = visible ? "隐藏" : "显示";
        };
        inputRow.appendChild(toggleButton);
        wrapper.appendChild(inputRow);
      } else {
        inputElement = document.createElement(inputType === "textarea" ? "textarea" : "input");
        if (inputElement.tagName === "TEXTAREA") {
          inputElement.rows = options.rows || 3;
          inputElement.spellcheck = false;
        } else {
          inputElement.type = inputType || "text";
        }
        inputElement.placeholder = placeholder || "";
        inputElement.className = "ec-settings-input";
        inputElement.addEventListener("click", (event) => {
          event.stopPropagation();
        });
        inputElement.addEventListener("pointerdown", (event) => {
          event.stopPropagation();
        });
        wrapper.appendChild(inputElement);
      }
      inputElement.setAttribute("aria-label", labelText);
      if (options.hint) {
        const hint = document.createElement("div");
        hint.textContent = options.hint;
        hint.className = "ec-field-hint";
        wrapper.appendChild(hint);
      }
      return { wrapper, input: inputElement };
    }
    function syncSettingsFormValues() {
      fillSettingsFormValues(settings);
    }
    function fillSettingsFormValues(candidateSettings) {
      if (!statusPanelSettingsInputs) {
        return;
      }
      resetSettingsImportPanel();
      statusPanelSettingsInputs.serverUrl.value = candidateSettings.emby.serverUrl || "";
      statusPanelSettingsInputs.apiKey.value = "";
      statusPanelSettingsInputs.apiKey.autocomplete = "new-password";
      statusPanelSettingsInputs.userId.value = candidateSettings.emby.userId || "";
      statusPanelSettingsInputs.libraryIds.value = formatLibraryIdsForInput(candidateSettings.emby.libraryIds);
      const cacheMinutes = Number((candidateSettings.cacheDuration / 6e4).toFixed(2));
      const cooldownSeconds = Number((candidateSettings.failureCooldown / 1e3).toFixed(2));
      statusPanelSettingsInputs.cacheMinutes.value = String(Math.max(1, cacheMinutes));
      statusPanelSettingsInputs.cooldownSeconds.value = String(Math.max(10, cooldownSeconds));
      if (statusPanelSettingsInputs.apiKey._setSensitiveVisibility) {
        statusPanelSettingsInputs.apiKey._setSensitiveVisibility(false);
      }
      if (statusPanelSettingsInputs.userId._setSensitiveVisibility) {
        statusPanelSettingsInputs.userId._setSensitiveVisibility(false);
      }
    }
    function restoreDefaultSettingsForm() {
      fillSettingsFormValues(DEFAULT_SETTINGS);
      showToast("已填入默认配置，点击保存后生效。", "info");
    }
    function setSettingsImportPanelVisible(visible, options = {}) {
      if (!statusPanelSettings || !statusPanelImportBox) {
        return;
      }
      const clearValue = Boolean(options.clearValue);
      statusPanelSettings.classList.toggle("importing", visible);
      if (visible) {
        statusPanelImportBox.style.display = "block";
        if (clearValue && statusPanelImportTextarea) {
          statusPanelImportTextarea.value = "";
        }
        statusPanelSettings.querySelector(".ec-settings-form")?.style.setProperty("display", "none", "important");
      } else {
        statusPanelImportBox.style.display = "none";
        statusPanelSettings.querySelector(".ec-settings-form")?.style.removeProperty("display");
        if (clearValue && statusPanelImportTextarea) {
          statusPanelImportTextarea.value = "";
        }
      }
    }
    function resetSettingsImportPanel() {
      setSettingsImportPanelVisible(false, { clearValue: true });
    }
    async function applyImportedSettingsFromPanel() {
      if (!statusPanelImportTextarea) {
        return;
      }
      const rawValue = statusPanelImportTextarea.value.trim();
      if (!rawValue) {
        showToast("请先粘贴配置内容。", "error");
        return;
      }
      try {
        const payload = JSON.parse(rawValue);
        const importedSettings = normalizeImportedSettings(payload);
        fillSettingsFormValues(importedSettings);
        resetSettingsImportPanel();
        showToast("配置已导入面板，请检查后点击保存。", "success");
      } catch (error) {
        showToast(`导入失败：${error.message || "JSON 格式无效"}`, "error");
      }
    }
    async function saveSettingsFromPanel() {
      try {
        if (deletingItemIds.size) throw new Error("请等待删除操作结束再修改设置。");
        const next = buildUpdatedSettingsFromValues(getSettingsFormValues());
        next.emby.serverUrl = validBase(next.emby.serverUrl);
        if (!hasValidEmbyConfig(next)) throw new Error("请填写有效配置。切换服务器需重新输入密钥。");
        GM_setValue(STORAGE_KEYS.settings, cloneObject(next));
        applySettingsToRuntime(next);
        syncSettingsFormValues();
        statusPanelSettingsVisible = false;
        applyPanelMode();
        const done = refresh(true);
        scanCurrentPage();
        await done;
      } catch (error) {
        showToast(error.message, "error");
      }
    }
    async function testConnectionFromPanel() {
      try {
        const config = buildUpdatedSettingsFromValues(getSettingsFormValues());
        if (!hasValidEmbyConfig(config)) throw new Error("请填写完整连接信息，换服务器需重新输入密钥。");
        const { serverUrl, apiKey, userId } = config.emby;
        const url = validBase(serverUrl);
        await http.requestJsonOnce(url + "/System/Info", EMBY_SYSTEM_INFO_TIMEOUT_MS2, apiKey);
        await http.requestJsonOnce(url + "/Users/" + encodeURIComponent(userId) + "/Items?Limit=1&Recursive=false", EMBY_SYSTEM_INFO_TIMEOUT_MS2, apiKey);
        showToast("Emby 连接测试成功！", "success");
      } catch (error) {
        showToast(error.message, "error");
      }
    }
    async function exportSettingsFromPanel() {
      try {
        const formValues = getSettingsFormValues();
        const candidateSettings = formValues ? buildUpdatedSettingsFromValues(formValues) : settings;
        const payload = buildSettingsExportPayload(candidateSettings);
        const jsonText = JSON.stringify(payload, null, 2);
        await GM_setClipboard(jsonText);
        showToast("配置已复制，不含密钥。", "success");
      } catch (error) {
        showToast(`导出失败：${error.message || "无法写入剪贴板"}`, "error");
      }
    }
    async function importSettingsFromPanel() {
      setSettingsImportPanelVisible(true, { clearValue: true });
      showToast('请粘贴之前导出的 JSON 配置，然后点击"应用导入"。', "info");
    }
    async function copyToClipboard(text) {
      try {
        await GM_setClipboard(text);
        return true;
      } catch (error) {
        return false;
      }
    }
    function createStatusActionButton(label, onClick, variant = "", symbol) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      if (symbol) button.prepend(icon(symbol));
      button.className = variant ? `ec-action-btn ${variant}` : "ec-action-btn";
      button.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
      });
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        try {
          await onClick();
        } catch (error) {
          console.warn("[EmbyChecker] 面板操作失败:", error);
        }
      });
      return button;
    }
    function createPanelIconButton(title, glyph, onClick) {
      const button = document.createElement("button");
      button.type = "button";
      button.title = title;
      button.setAttribute("aria-label", title);
      button.append(icon(glyph));
      button.className = "ec-icon-btn";
      button.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
      });
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      });
      return button;
    }
    function setPanelHidden(hidden) {
      panelState.hidden = Boolean(hidden);
      statusPanelPreviewActive = false;
      persistPanelState();
      applyPanelMode();
      if (hidden) {
        showToast("面板已隐藏，可通过侧边图标重新打开。", "info");
      } else {
        showToast("面板已恢复显示。", "success");
      }
    }
    function togglePanelCollapsed() {
      if (statusPanelDocked) {
        return;
      }
      statusPanelCollapsed = !statusPanelCollapsed;
      applyPanelMode();
    }
    function togglePanelDocked() {
      if (!statusPanelDocked && statusPanel) {
        const centerX = statusPanel.offsetLeft + statusPanel.offsetWidth / 2;
        panelState.side = centerX < window.innerWidth / 2 ? "left" : "right";
      }
      statusPanelPreviewActive = false;
      statusPanelDocked = !statusPanelDocked;
      panelState.docked = statusPanelDocked;
      persistPanelState();
      applyPanelMode();
      showToast(statusPanelDocked ? "面板已缩到侧边，点击图标可恢复。" : "面板已恢复展开。", "info");
    }
    function applyPanelMode() {
      if (!statusPanel) return;
      statusPanel.hidden = panelState.hidden;
      reopenButton.hidden = !panelState.hidden;
      reopenButton.style.left = panelState.side === "left" ? "12px" : "auto";
      reopenButton.style.right = panelState.side === "right" ? "12px" : "auto";
      if (panelState.hidden) return;
      const dock = statusPanelDocked;
      const mini = dock && !statusPanelPreviewActive;
      const collapsed = !dock && statusPanelCollapsed;
      const settingsMode = !dock && !collapsed && statusPanelSettingsVisible;
      statusPanel.classList.toggle("ec-mini", mini);
      statusPanel.classList.toggle("ec-docked", dock);
      statusPanel.classList.toggle("ec-settings", settingsMode);
      statusPanel.dataset.side = panelState.side;
      statusPanelSettings.hidden = !settingsMode;
      statusPanelHeaderTitle.hidden = statusPanelHeaderTools.hidden = mini;
      statusPanelBody.hidden = statusPanelBranding.hidden = mini || collapsed || settingsMode;
      toolsUI.root.hidden = statusPanelFooter.hidden = dock || collapsed || settingsMode;
      foldButton.hidden = dock;
      foldButton.replaceChildren(icon(collapsed ? "expand" : "fold"));
      foldButton.title = collapsed ? "展开面板" : "折叠面板";
      foldButton.setAttribute("aria-label", foldButton.title);
      const width = Math.min(window.innerWidth - 16, mini ? 48 : settingsMode ? 360 : 300);
      const left = dock ? panelState.side === "left" : panelState.left !== null;
      const gap = dock ? 0 : clamp(left ? panelState.left : panelState.right, 8, Math.max(8, window.innerWidth - width - 8));
      statusPanel.style.width = width + "px";
      statusPanel.style.left = left ? gap + "px" : "auto";
      statusPanel.style.right = left ? "auto" : gap + "px";
      statusPanel.style.top = clamp(panelState.top, 8, Math.max(8, window.innerHeight - statusPanel.offsetHeight - 8)) + "px";
    }
    function attachPanelDrag(handle) {
      let dragging = false;
      let moved = false;
      let startX = 0;
      let startY = 0;
      let startTop = 0;
      let startLeft = 0;
      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || statusPanelDocked) {
          return;
        }
        dragging = true;
        moved = false;
        startX = event.clientX;
        startY = event.clientY;
        startTop = statusPanel.offsetTop;
        startLeft = statusPanel.offsetLeft;
        handle.setPointerCapture(event.pointerId);
      });
      handle.addEventListener("pointermove", (event) => {
        if (!dragging || statusPanelDocked) {
          return;
        }
        if (Math.abs(event.clientX - startX) > 3 || Math.abs(event.clientY - startY) > 3) {
          moved = true;
        }
        const nextLeft = clamp(
          startLeft + (event.clientX - startX),
          8,
          Math.max(8, window.innerWidth - statusPanel.offsetWidth - 8)
        );
        const nextTop = clamp(
          startTop + (event.clientY - startY),
          8,
          Math.max(8, window.innerHeight - statusPanel.offsetHeight - 8)
        );
        panelState.left = nextLeft;
        panelState.right = Math.max(8, window.innerWidth - nextLeft - statusPanel.offsetWidth);
        panelState.top = nextTop;
        panelState.side = nextLeft + statusPanel.offsetWidth / 2 < window.innerWidth / 2 ? "left" : "right";
        statusPanel.style.left = `${nextLeft}px`;
        statusPanel.style.right = "auto";
        statusPanel.style.top = `${nextTop}px`;
      });
      function endDrag(pointerId) {
        if (!dragging) {
          return;
        }
        dragging = false;
        if (pointerId !== void 0) {
          try {
            handle.releasePointerCapture(pointerId);
          } catch (error) {
            logDebug("releasePointerCapture failed.", error);
          }
        }
        persistPanelState();
      }
      handle.addEventListener("pointerup", (event) => {
        endDrag(event.pointerId);
      });
      handle.addEventListener("pointercancel", (event) => {
        endDrag(event.pointerId);
      });
      handle.addEventListener("click", (event) => {
        if (moved) {
          event.preventDefault();
          event.stopPropagation();
          moved = false;
        }
      }, true);
    }
    let lastStatusRowsSignature = "";
    function updateStatusPanel() {
      if (!statusPanelBody || !moreInfo) return;
      const snapshot = getStatusSnapshot();
      const rows = buildStatusRows(snapshot);
      const counts = { exists: 0, missing: 0, failed: 0, pending: 0 };
      const unique = /* @__PURE__ */ new Set();
      const ready = reliable();
      for (const { kind, query, badge, removeButton: remove } of bindings.values()) {
        if (!badge.isConnected) continue;
        if (remove && remove.disabled === ready) {
          remove.disabled = !ready;
          remove.title = ready ? "核对并删除 " + query : "请先刷新索引";
        }
        if (unique.has(query)) continue;
        unique.add(query);
        counts[kind]++;
      }
      const minutes = Math.floor((Date.now() - embyCache.lastUpdate) / 6e4);
      const age = !embyCache.lastUpdate ? "从未" : minutes < 1 ? "刚刚" : minutes < 60 ? minutes + " 分钟前" : snapshot.updatedAt;
      const signature = JSON.stringify([rows, counts, age, ready]);
      if (signature === lastStatusRowsSignature) return;
      lastStatusRowsSignature = signature;
      refreshButton.disabled = embyCache.refreshInProgress;
      refreshButton.classList.toggle("ec-loading", embyCache.refreshInProgress);
      toolsUI.manage.disabled = filterButton.disabled = !ready;
      const state = !hasValidEmbyConfig() ? "请先配置 Emby" : ready ? "索引正常" : snapshot.state === "可用" ? "索引已过期，请刷新" : snapshot.state;
      const status = el("div", "ec-status " + (ready ? "success" : snapshot.stateTone), state);
      if (embyCache.refreshInProgress) status.prepend(icon("refresh"));
      const stats = el("div", "ec-stats");
      for (const [label, count] of [["已入库", counts.exists], ["未入库", counts.missing], ["总计", unique.size]]) {
        const cell = el("div");
        cell.append(el("span", "", label), el("strong", "", count));
        stats.append(cell);
      }
      statusPanelBody.replaceChildren(status, stats);
      if (counts.pending || counts.failed) statusPanelBody.append(el(
        "div",
        "ec-note",
        [counts.pending && "检测中 " + counts.pending, counts.failed && "检测失败 " + counts.failed].filter(Boolean).join(" · ")
      ));
      statusPanelBody.append(
        createStatusRow({ label: "媒体库", value: embyCache.lastUpdate ? embyCache.itemCount.toLocaleString("zh-CN") + " 部" : "—" }),
        createStatusRow({ label: "最近更新", value: age })
      );
      moreInfo.replaceChildren(...rows.filter((r) => !["状态", "最近更新"].includes(r.label)).map(createStatusRow));
    }
    function createStatusRow(row) {
      const wrapper = document.createElement("div");
      wrapper.className = "ec-status-row-wrapper";
      const label = document.createElement("span");
      label.textContent = row.label;
      label.className = "ec-status-row-label";
      const value = document.createElement("span");
      value.textContent = row.value;
      value.className = `ec-status-row-value ec-status-row-value-${row.tone || "neutral"}`;
      wrapper.appendChild(label);
      wrapper.appendChild(value);
      return wrapper;
    }
    function getStatusSnapshot() {
      const now = Date.now();
      const cooldownRemainingMs = embyCache.lastRefreshFailedAt ? Math.max(0, embyCache.lastRefreshFailedAt + embyCache.failureCooldown - now) : 0;
      return buildStatusSnapshotModel({
        site: detectSiteLabel(),
        hasValidConfig: hasValidEmbyConfig(),
        libraryIds: settings.emby.libraryIds,
        isProcessing,
        refreshInProgress: embyCache.refreshInProgress,
        refreshProgress: embyCache.refreshProgress,
        cooldownRemainingMs,
        hasUsableIndex: hasUsableEmbyIndex(),
        lastRefreshError: embyCache.lastRefreshError,
        staleRefreshError: embyCache.staleRefreshError,
        lastUpdate: embyCache.lastUpdate,
        itemCount: embyCache.itemCount,
        expired: isCacheExpired(),
        updatedAt: embyCache.lastUpdate ? formatStatusDateTime(embyCache.lastUpdate) : "从未",
        lookupCache,
        itemTypeLabels: EMBY_ITEM_TYPE_LABELS
      });
    }
    function buildStatusSnapshotModel({
      site,
      hasValidConfig = false,
      libraryIds = [],
      isProcessing: isProcessing2 = false,
      refreshInProgress = false,
      refreshProgress = null,
      cooldownRemainingMs = 0,
      hasUsableIndex = false,
      lastRefreshError = "",
      staleRefreshError = "",
      lastUpdate = 0,
      itemCount = 0,
      expired = false,
      updatedAt = "从未",
      lookupCache: lookupCache2 = {},
      itemTypeLabels = {}
    } = {}) {
      const normalizedCooldownRemainingMs = Number(cooldownRemainingMs) || 0;
      const panelStateStatus = formatPanelStateStatus({
        isProcessing: isProcessing2,
        refreshInProgress,
        refreshProgress,
        cooldownRemainingMs: normalizedCooldownRemainingMs,
        hasUsableIndex,
        lastRefreshError,
        staleRefreshError,
        lastUpdate,
        itemTypeLabels
      });
      return {
        site,
        config: hasValidConfig ? "已配置" : "未完成",
        libraryScope: formatLibraryScopeStatus(libraryIds),
        state: panelStateStatus.state,
        stateTone: panelStateStatus.stateTone,
        index: formatIndexStatus({
          lastUpdate,
          itemCount,
          expired
        }),
        updatedAt: updatedAt || "从未",
        cooldown: formatCooldownStatus(normalizedCooldownRemainingMs),
        lookupCache: formatLookupCacheStatus(lookupCache2)
      };
    }
    function buildStatusRows(snapshot = {}) {
      return [
        { label: "站点", value: snapshot.site, tone: "neutral" },
        { label: "配置", value: snapshot.config, tone: snapshot.config === "已配置" ? "success" : "warn" },
        { label: "媒体库", value: snapshot.libraryScope, tone: "neutral" },
        { label: "状态", value: snapshot.state, tone: snapshot.stateTone || "neutral" },
        { label: "索引", value: snapshot.index, tone: "neutral" },
        { label: "最近更新", value: snapshot.updatedAt, tone: "neutral" },
        { label: "冷却", value: snapshot.cooldown, tone: getCooldownTone(snapshot.cooldown) },
        { label: "页面缓存", value: snapshot.lookupCache, tone: "neutral" }
      ];
    }
    function buildPanelStateDecision(options = {}) {
      const lastRefreshError = options.lastRefreshError || "";
      const staleRefreshError = options.staleRefreshError || "";
      const hasUsableIndex = Boolean(options.hasUsableIndex);
      const cooldownRemainingMs = Number(options.cooldownRemainingMs) || 0;
      if (options.isProcessing) {
        return {
          state: "页面检测中",
          stateTone: "info"
        };
      }
      if (options.refreshInProgress) {
        return {
          state: formatRefreshProgress(options.refreshProgress, options.itemTypeLabels),
          stateTone: "info"
        };
      }
      if (cooldownRemainingMs > 0) {
        if (hasUsableIndex) {
          return {
            state: `旧缓存可用: ${trimStatusText(lastRefreshError || staleRefreshError)}`,
            stateTone: "warn"
          };
        }
        return {
          state: lastRefreshError ? `失败: ${trimStatusText(lastRefreshError)}` : "冷却中",
          stateTone: "error"
        };
      }
      if (lastRefreshError) {
        if (hasUsableIndex) {
          return {
            state: `旧缓存可用: ${trimStatusText(lastRefreshError)}`,
            stateTone: "warn"
          };
        }
        return {
          state: `上次失败: ${trimStatusText(lastRefreshError)}`,
          stateTone: "error"
        };
      }
      if (options.lastUpdate) {
        return {
          state: "可用",
          stateTone: "success"
        };
      }
      return {
        state: "空闲",
        stateTone: "neutral"
      };
    }
    function formatPanelStateStatus(options = {}) {
      return buildPanelStateDecision(options);
    }
    function getCooldownTone(value) {
      return value === "无" ? "success" : "warn";
    }
    function formatLibraryScopeStatus(libraryIdsValue = settings.emby.libraryIds) {
      const libraryIds = normalizeLibraryIds(libraryIdsValue);
      if (!libraryIds.length) {
        return "全库";
      }
      if (libraryIds.length === 1) {
        return libraryIds[0];
      }
      return `${libraryIds.length} 个库`;
    }
    function formatRefreshProgress(progress = embyCache.refreshProgress, itemTypeLabels = EMBY_ITEM_TYPE_LABELS) {
      if (!progress) {
        return "刷新中";
      }
      const itemTypeLabel = itemTypeLabels && itemTypeLabels[progress.itemType] || progress.itemType || "媒体";
      const scopeLabel = progress.libraryId ? ` [${String(progress.libraryId).slice(0, 8)}]` : "";
      if (progress.phase === "system") {
        return "读取服务器信息";
      }
      if (progress.phase === "start") {
        return `${itemTypeLabel}${scopeLabel} 准备中`;
      }
      if (progress.phase === "page") {
        const total = Number(progress.total);
        return Number.isFinite(total) && total > 0 ? `${itemTypeLabel}${scopeLabel} ${progress.loaded}/${total}` : `${itemTypeLabel}${scopeLabel} ${progress.loaded}`;
      }
      if (progress.phase === "done") {
        return `${itemTypeLabel}${scopeLabel} 完成 ${progress.loaded}`;
      }
      return "刷新中";
    }
    function formatStatusDateTime(timestamp) {
      const date = new Date(timestamp);
      return date.toLocaleString("zh-CN", {
        hour12: false,
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });
    }
    function formatIndexStatus({ lastUpdate, itemCount, expired }) {
      return lastUpdate ? `${itemCount} 条${expired ? " / 已过期" : " / 有效"}` : "未加载";
    }
    function formatCooldownStatus(cooldownRemainingMs) {
      return cooldownRemainingMs > 0 ? `${Math.ceil(cooldownRemainingMs / 1e3)} 秒` : "无";
    }
    function formatLookupCacheStatus(lookupCacheValue) {
      return `${lookupCacheValue?.size || 0} 条`;
    }
    function trimStatusText(text) {
      if (!text) {
        return "";
      }
      return text.length > 18 ? `${text.slice(0, 18)}...` : text;
    }
    function createBadge(options) {
      const badge = document.createElement("span");
      badge.className = `ec-badge ec-badge--${options.variant}${options.clickable ? " clickable" : ""}`;
      badge.dataset.variant = options.variant || "neutral";
      badge.title = options.title || "";
      const primary = el(options.clickable ? "button" : "span", "ec-badge-main");
      if (options.clickable) primary.type = "button";
      primary.append(
        icon({ exists: "check", missing: "circle", pending: "refresh", failed: "warn" }[options.variant] || "info"),
        el("span", "ec-label", options.text)
      );
      badge.append(primary);
      return badge;
    }
    function insertBadge(element, badge) {
      const card = element?.closest ? element.closest(".photo-info") : null;
      const targetVariant = badge.dataset.variant || "";
      if (card) {
        const existingCardBadge = card.querySelector(".ec-badge");
        if (existingCardBadge) {
          if ((existingCardBadge.dataset.variant || "") === targetVariant) {
            return;
          }
          existingCardBadge.remove();
        }
      }
      const insertTarget = getInsertTarget(element);
      const existingBadge = findExistingBadge(element, insertTarget);
      if (existingBadge) {
        existingBadge.replaceWith(badge);
        return;
      }
      if (insertTarget) {
        insertTarget.appendChild(badge);
        return;
      }
      if (!element.nextElementSibling || !element.nextElementSibling.classList.contains("ec-badge")) {
        element.insertAdjacentElement("afterend", badge);
      }
    }
    function mountToastContainer() {
      if (toastContainer || !document.body) {
        return;
      }
      toastContainer = document.createElement("div");
      toastContainer.className = "ec-toast-container";
      toastContainer.setAttribute("role", "status");
      toastContainer.setAttribute("aria-live", "polite");
      toastContainer.setAttribute("aria-atomic", "false");
      privateRoot.appendChild(toastContainer);
    }
    function showToast(message, type = "info") {
      if (!toastContainer || !message) {
        return;
      }
      const normalizedType = ["success", "error", "warn", "info"].includes(type) ? type : "info";
      const toast = el("div", "ec-toast ec-toast--" + normalizedType);
      const symbol = icon({ success: "check", error: "warn", warn: "warn", info: "info" }[normalizedType]);
      const text = document.createElement("span");
      text.className = "ec-toast-text";
      text.textContent = message;
      toast.append(symbol, text);
      toastContainer.appendChild(toast);
      window.setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.transform = "translateY(6px)";
        window.setTimeout(() => {
          toast.remove();
        }, 220);
      }, 2600);
    }
    function logDebug(message, payload) {
      if (!debugEnabled) {
        return;
      }
      console.log("[EmbyChecker]", message, payload || "");
    }
    try {
      init();
    } catch (error) {
      console.error("[EmbyChecker] 初始化失败:", error.message);
      console.error("[EmbyChecker] 请检查: 1) Tampermonkey/Violentmonkey 是否已安装 2) 脚本是否已启用 3) GM_* API 是否可用");
    }
  })();
})();
