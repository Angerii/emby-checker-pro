# JavBus Emby Checker — 深度审查：Bug 报告与优化建议

> 审查日期：2026-08-04
> 审查方法：静态代码阅读（content.js 3984 行 / background.js 700 行 / src/ 12 个模块 / tests/ 15 个测试文件）+ 并行子代理交叉审查 + 行号复核。未经浏览器运行时实测，以下结论为静态分析。
> 回归基线：Node v24.19.0 下 `npm test`（15 文件 124 通过）、`npm run check`、`npm run build` 三项全绿。

> **2026-11 复核**：本报告是 2026-08-04 的历史快照，行数/行号与当前已不同（当前 content.js 5123 行、background.js 767 行、tests 15 文件 132 it）；“已修复”表只代表当时状态，其中 L11 在 2026-11 审计中仍复现，L8 已在 2026-11 修复（导出改用表单当前值）。2026-11 的洗版/UI 重构与新增审计未回填进本文，本文保留作历史记录。

## 修复状态（2026-08-04）

以下条目已修复并通过回归（npm test / check / build 全绿，esbuild 升级至 0.27.7）：

| 编号 | 修复内容 |
|------|----------|
| H1 | 徽章生命周期：新增 `findExistingBadge` 统一插入/移除定位，`insertBadge` 改为替换语义，`recheckPendingElements` 纳入 refresh-pending |
| H2 | background.js：`checkMovieExists` 空库 hasIndex 判定 + allowStale 尾分支、`isCacheExpired` `.size`、`hasValidEmbyConfig` 占位符校验、exactIndex 建键用 `normalizeText` |
| H3 | manifest.json：`http://192.168.*.*/*`（非法）替换为 `http://*/*` |
| M1 | `applySettingsToRuntime` 检测 sourceKey 变化时 `resetEmbyIndexData` |
| M2 | 后台刷新 `.catch` 补 `isRefreshContextCurrent` 检查 |
| M3 | 后台刷新改为独立新索引构建后整体替换，已删条目不再残留 |
| M4 | JavDB 候选按插入目标去重，不再插双徽章 |
| M5+L5 | `detectionFailed` 用 30s 短缓存；`needRefresh`/pending 结果不入缓存，refresh-pending 纳入重检 |
| M6 | `formatStatusDateTime` 移除 `timeZone:'UTC'`（本地时区），测试同步更新 |
| M7 | `EMBY_SYSTEM_INFO_TIMEOUT_MS` 统一为 15000（src + 测试） |
| M8 | esbuild `^0.24.2` → `^0.27.0`，依赖树 ELSPROBLEMS 消除 |
| M9 | background.js 支持 ParentId 库过滤（无配置时全库）、libraryIds 归一化、直链 normalize |
| L1 | toast 新增 `warn` 配色 |
| L2 | 停靠状态单击标题不再翻转折叠状态 |
| 性能 | `checkMovieExists` contains 兜底加 `CONTAINS_SCAN_MAX_SIZE=5000` 规模上限：主路径 O(1) 跳过避免卡顿；大库 miss 元素进入**异步复查队列**（每帧一个，`forceContainsScan` 强制 contains 扫描），既保住弱匹配命中（已入库不误报未入库）又不阻塞主线程。基准（2 万条索引）：每次快速检测 42ms → 0.035ms；复查命中 `code_contains`/`contains` 恢复正常。另：后台刷新替换索引时合并保留非标准类型（非 Movie/Series）旧条目，防止替换丢失 |

未修复（有意保留）：L3-L11 其余低优先级项、M9 的 popup UI 媒体库输入框（按计划不动）。

---

## 一、Bug 清单

### 🔴 高严重性

#### H1. JavBus 列表页 pending 徽章永久残留，最终状态徽章被丢弃（状态与视觉永久不一致）

- **位置**：`content.js:2723-2740`（`recheckPendingElements`）、`content.js:3902-3915`（`insertBadge`）、`content.js:2568-2581`（`getInsertTarget`）
- **描述**：插入路径把徽章放进 `getInsertTarget(date)` 返回的 `.photo-info .item-tag` 容器；而 `recheckPendingElements` 清理旧徽章时用 `el.parentElement?.querySelector('.ec-badge')` 只查**直接父级**。JavBus 中 `<date>` 通常被 `<span>` 包裹，直接父级内查不到 `.item-tag` 里的徽章 → 旧"检测中"徽章不被移除。随后 `checkElement` 得出新结果，`markAsExists` 等先写入 `dataset.embyChecked`，但 `insertBadge` 发现 insertTarget 已有 `.ec-badge` 而**静默丢弃新徽章**。
- **触发条件**：JavBus 列表页 + 索引渐进刷新（分页 `onItems` 触发 `schedulePendingRecheck`）期间存在 pending 元素。
- **影响**：页面永久显示"检测中"，`dataset` 却已是 `exists`；旧徽章上绑定的 click/contextmenu 语义也已过时。
- **建议修法**：移除路径与插入路径共用同一"插入目标"定位逻辑；`insertBadge` 遇到 insertTarget 已有徽章时**替换**而非丢弃。

#### H2. background.js 与油猴主线（content.js / src）多处行为漂移

- **位置**：`background.js:504-547`（`checkMovieExists`）、`background.js:557-559`（`isCacheExpired`）、`background.js:549-555`（`hasValidEmbyConfig`）、`background.js:158`（exactIndex 建键）
- **描述**：
  1. `checkMovieExists` 开头只查 `!embyCache.exactIndex`（空 `Map` 为 truthy），空库（刷新成功但 0 条）不会触发刷新，直接走完整匹配返回 `{exists:false, needRefresh:false}`；content.js/src 用 `.size` 判定空库为过期需刷新。**空库场景两者输出不同。**
  2. exactIndex 建键是 `title.toLowerCase().trim()`，查询键是 `normalizeText(title).toLowerCase()` —— Emby 条目标题含 NBSP/全角括号时扩展的 exact 匹配必 miss（仅靠 clean/code 兜底）。
  3. 末尾缺失 `options.allowStale && cacheExpired → needRefresh:true` 尾分支，与 content.js/src 不一致。
  4. `isCacheExpired` 用 `!embyCache.exactIndex`（空 Map 视为未过期），与 `.size` 判定相反。
  5. `hasValidEmbyConfig` 只查 trim 后非空，不校验 `YOUR_EMBY_API_KEY`/`YOUR_EMBY_USER_ID` 占位符 → 默认占位符配置在扩展里被视为有效并发起无谓连接。
  6. `fetchEmbyItems`/`buildEmbyItemsUrl` 不支持 `libraryIds`/`ParentId`，库隔离场景下结果可能包含其他库条目。
- **建议修法**：将 `background.js` 的共享函数逐一回对齐 content.js/src 行为（hasIndex + allowStale 尾分支、`.size` 判定、normalizeText 建键、占位符校验），并按 roadmap P4 复用以 src/ 为准的模块。

#### H3. manifest.json host_permissions 含非法 match pattern

- **位置**：`manifest.json:14`
- **描述**：`"http://192.168.*.*/*"` —— match pattern 规范（Chrome/Firefox 一致，见 MDN Match_patterns）规定 host 部分的通配符**仅允许出现在开头**（`*` 或 `*.domain`），`192.168.*.*` 中 `*` 出现在中间，非法。Chrome 加载扩展时会因 `Invalid value for 'host_permissions'` 拒绝，**整个扩展可能无法加载**。
- **建议修法**：IP 段无法用通配符表达，可改为：具体 IP 字面量列表（如 `http://192.168.1.100/*`）、`http://*/*` + `https://*/*`（范围过宽，需配合其他权限最小化手段），或移除该条目、依赖用户手动授权。

### 🟡 中严重性

#### M1. 切换 Emby 配置后旧索引继续被使用（sourceKey 不校验）

- **位置**：`content.js:785-799`（`applySettingsToRuntime` 不清索引）、`content.js:1066-1071`（`isCacheExpired` / `hasUsableEmbyIndex` 不校验 sourceKey）
- **描述**：保存新配置后（`saveSettingsFromPanel`）触发 force 刷新；若 force 刷新失败走 stale 分支，或配置无效根本不刷新，`hasUsableEmbyIndex()` 只看索引 size，会用**旧服务器的索引**继续匹配新库 → 误判。
- **建议修法**：`applySettingsToRuntime` 检测 sourceKey 变化时 `resetEmbyIndexData()`；`isCacheExpired`/`hasUsableEmbyIndex` 纳入 sourceKey 比较。

#### M2. 后台刷新 `.catch` 缺少 `isRefreshContextCurrent` 检查（并发竞态）

- **位置**：`content.js:1309-1317`（后台刷新 catch）对比 `content.js:1392-1421`（前台刷新 catch 有检查）
- **描述**：缓存过期但有旧索引时启动的后台刷新若被更新的刷新取代，旧任务的错误仍写入 `lastRefreshFailedAt/lastRefreshError`，且 `refreshInProgress = false` 可能打断正在进行的新刷新。
- **建议修法**：后台刷新 catch 加 `if (!isRefreshContextCurrent(bgContext)) return;`。

#### M3. 索引只增量不删除 → Emby 中已删除的条目永久残留

- **位置**：`content.js:1425-1449`（`indexEmbyItems` 只 `set` 不 `delete`）、`content.js:1272-1322`（后台刷新路径不 `resetEmbyIndexData`）
- **描述**：渐进式索引构建是设计权衡，但 Emby 库中删除的影片会一直留在内存/持久化索引里误报"已入库"，直到用户强制刷新（`handleForceRefresh` 才会 reset 重建）。
- **建议修法**：后台刷新时记录本批新增 key，完成后清理"非本批且旧 key"（或定期全量重建）。

#### M4. JavDB 重叠候选插入多个徽章

- **位置**：`content.js:89-99`（`DEFAULT_SETTINGS.selectors.javdb.candidates` 含 `h2.title strong` 与 `h2.title` 等父子重叠选择器）、`content.js:2352-2370`（`collectCandidates`）
- **描述**：父子选择器命中**不同元素**，`seen` 按元素去重不生效；`getInsertTarget` 对 `strong` 返回父级 `h2.title` 并 appendChild，对 `h2.title` 本身走 afterend 再插一个 → 同一影片出现两个徽章。
- **建议修法**：候选收集按"插入目标"或 lookupKey 维度去重。

#### M5. detectionFailed 结果被写入 lookupCache，整页"检测失败"冻结约一个缓存周期

- **位置**：`content.js:2268-2296`（按需搜索 catch 分支 `setLookupCacheResult(lookupKey, {detectionFailed...})`）、`content.js:1098-1122`（`getLookupCacheResult` 只对 `detectionPending` 拒绝缓存）
- **描述**：`detectionFailed` 被正常缓存（默认 5 分钟），之后 mutation 重检都命中缓存直接 `applyLookupResult`；Emby 恢复后也不会自动更新。对比 `pending` 不缓存、持续重试，行为不对称。
- **建议修法**：`detectionFailed` 结果不入缓存，或显著缩短其缓存期。

#### M6. formatStatusDateTime 强制 UTC 显示

- **位置**：`content.js:3850-3861`、`src/ui/status.js:71-82`
- **描述**：`toLocaleString('zh-CN', { ..., timeZone: 'UTC' })` 强制按 UTC，而 `lastUpdate` 是本地时间戳（`Date.now()`）。非 UTC 时区用户"最近更新"比真实时间偏晚（如 UTC+8 差 8 小时）。
- **建议修法**：去掉 `timeZone: 'UTC'`（或改为 `timeZone: 'local'`）。

#### M7. src/ 与主线的 System/Info 超时参数漂移

- **位置**：`src/core/emby-client.js:9`（`EMBY_SYSTEM_INFO_TIMEOUT_MS = 10000`）vs `content.js:118` / `background.js:47`（`15000`）；`tests/core-emby-client.test.js:55` 断言锁死 10000
- **描述**：慢速/远距离 Emby 服务器上，重构版（src）会在 10s 提前超时；且测试锁定了与运行时不同的值，测试通过不代表运行一致。
- **建议修法**：统一为 15000，更新测试断言。

#### M8. 依赖树版本警告（vite/esbuild）

- **位置**：`package.json`（esbuild `^0.24.2`）+ `package-lock.json`
- **描述**：`npm ls` 报 `ELSPROBLEMS`：vitest 4.1.8 依赖的 vite@8.0.16 期望 `esbuild ^0.27.0 || ^0.28.0`，被 dedupe 到根目录 esbuild@0.24.2（invalid）。当前测试/构建均通过，但 vite 生态存在潜在运行问题。
- **建议修法**：升级 esbuild devDependency 至 `^0.27`（或对齐 vitest 版本组合）。

#### M9. background.js 媒体库隔离与链接规范化缺失（已知功能差距）

- **位置**：`background.js:233-245`（`buildEmbyItemsUrl` 无 ParentId）、`background.js:686-691`（`getEmbyDirectLink` 用原始 `serverUrl` 而非 `normalizeServerUrl`）
- **描述**：扩展不支持 `libraryIds` 过滤；serverUrl 带尾斜杠/缺协议时直链与油猴不同。为 `OPTIMIZATION_PLAN.md` P1 已知待办，列入记录。

### 🟢 低严重性

- **L1** `showToast` 的 `'warn'` 类型无 palette 项（`content.js:3936-3949`），`content.js:2794` 传 `'warn'` 时回退 info 样式且 `ec-toast-warn` 无对应 CSS。
- **L2** 停靠状态下单击标题栏仍翻转 `statusPanelCollapsed`（`content.js:3444-3447`），但 docked 分支（`3482-3507`）不引用该变量 → 无视觉反馈且副作用残留到取消停靠后。
- **L3** 三击标题栏触发意外折叠（`content.js:2901-2914` 双击计时器窗口内第三次点击）。
- **L4** detached 元素上 `insertAdjacentElement('afterend')` 抛 DOMException（`content.js:3912-3913`），被 `scanCandidates` 的 try/catch 吞掉后**整批剩余候选不再检测**（`content.js:2224-2226`）。
- **L5** `refresh-pending` 状态无徽章且不入 `recheckPendingElements` 队列（`content.js:2453-2454`、`2321-2326`），后台刷新成功后需等缓存自然过期。
- **L6** `fillSettingsFormValues` 时长取整静默改数据（`content.js:3261-3262`）：`Math.round(cacheDuration/60000)` 下限 1、`Math.round(failureCooldown/1000)` 下限 10 —— 导入 90 秒缓存显示/保存为 2 分钟。
- **L7** 面板 clamp 只改 `panelState.left/right` 不持久化（`content.js:3529-3537`）；docked resize 把 `top` clamp 到 `[12, ...]` 并持久化，污染非停靠时拖到 top<12 的合法位置（`2951-2952`、`3499`）。
- **L8** `exportSettingsFromPanel` 导出全局 `settings` 而非表单当前值（`content.js:3374-3383`），未保存的修改不会出现在导出里。
- **L9** `popup.js` `renderDomainList` 将用户输入 domain 直接 `innerHTML` 拼接（`popup.js:42-50`）——注入面（Chrome 扩展 popup 权限小，风险低）。
- **L10** `.github/workflows/release.yml`：zip 打包未排除 `node_modules/`、`dist/`、`.codegraph/`；每次 push 自动递增打 tag，tag 冲突或并发 push 会失败。
- **L11** `getLookupTitle` 返回 null 的元素（番号提取失败）无任何状态落点，每次 DOM 变更反复重查（`content.js:2248-2251`）——低性能损耗。

---

## 二、优化建议（分层）

### P0 — 正确性优先（建议先修）

1. **H1 徽章生命周期不对称**：用户可见的卡死，且影响所有站点渐进刷新场景。统一插入/移除定位 + `insertBadge` 替换语义。
2. **H2/H3 扩展线**：`background.js` 共享函数回对齐（空库/allowStale/建键/占位符），`manifest.json` 非法 pattern 替换 —— 否则 Chrome 扩展无法加载或行为漂移。
3. **M1 sourceKey 校验**：配置切换后禁止复用旧索引，防误判。

### P1 — 架构对齐（渐进式，遵循 `docs/ARCHITECTURE_REFACTORING_ROADMAP.md`）

- 先统一三处（content.js / background.js / src）的 matcher、cache、settings、emby-client 常量与行为（含 M7 超时参数收敛到 src）。
- 按 roadmap P0/P1 让 content.js 运行时逐步接入 src 已测试模块，以 src 为行为基线。
- 为 src 模块补充"与 content.js 行为等价"的测试（空库、allowStale 尾分支、sourceKey 隔离等），防止测试与运行漂移。

### P2 — 性能

- `checkMovieExists` 的 contains 兜底遍历 `cleanIndex`（`content.js:1924-1935`）在无番号时为 O(n)；有番号时对每个 key 调 `extractCode` + `codesOverlap`（后者每次重建 `Set`）——可预构建 codeOverlap 集合、限制无番号 contains 的匹配长度阈值。
- 大库用户建议默认 `cacheDuration` 提高（README 已建议 30-120 分钟）。

### P3 — 维护

- 版本号对齐：README（1.7.1）vs package.json / content.js / dist（1.8.0）。
- `docs/OPTIMIZATION_PLAN.md` 勾选已完成项（libraryIds/ParentId、esbuild、src 拆分已落地），补充本报告新增项。
- `npm audit` 与 M8 的 esbuild 升级。
- release.yml 排除 node_modules/dist/.codegraph，处理 tag 冲突。
