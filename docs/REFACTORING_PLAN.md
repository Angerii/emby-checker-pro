# JavBus Emby Checker 重构优化计划

> 最后更新：2026-11-01（2026-11 复核：`src/` 仍未接入运行时；下方“当前进度”保留为 2026-06 的历史过程记录）

## 目标

在不改变现有功能的前提下，把当前以 `content.js` 为主的单文件实现逐步拆成可测试、可复用、可维护的模块。

## 当前进度

- 已新增 `docs/ARCHITECTURE_REFACTORING_ROADMAP.md`，明确“值得渐进重构，不值得一次性大改”的总体判断，并把 P0/P1/P2/P3/P4/P5 路线、验证门槛和回滚策略记录为后续执行基线。
- 已完成 P0 的测试 seam：新增 `src/core/matcher.js`，Matcher 测试已直接 import core 模块。
- 已完成 P1 的测试 seam：新增 `src/core/settings.js` 和 `src/core/emby-query.js`，配置解析与 Emby URL 构造测试已直接 import core 模块。
- 已完成 P2 的第一段测试 seam：新增 `src/core/cache.js`，索引过期、lookup cache 读写/裁剪和索引重置测试已直接 import core 模块。
- `tests/matcher.test.js` 已不再从 `content.js` 正则抽取核心函数。
- 当前 `content.js` 仍保留原运行时代码，油猴直接粘贴使用方式不变。
- 当前正在执行 P2 的第二段测试 seam：抽取 userscript storage/http runtime adapter 模块与测试。
- 当前小步继续补齐 `src/userscript/http.js` 的 `requestJson` 重试 wrapper，使 adapter 覆盖 `content.js` 现有请求语义。
- 当前小步继续补齐 `src/core/cache.js` 的持久化索引与失败状态 payload helper，使缓存 schema/sourceKey/过期判断可独立测试。
- 当前小步继续抽取 `src/core/emby-client.js`，把 Emby System/Info、分页拉库、按库搜索首个命中等组合逻辑从 runtime 中独立出来。
- 当前小步继续补齐 `src/core/settings.js` 的配置加载/导入合并 helper，使旧配置、库 ID、选择器和缓存时长兼容逻辑可独立测试。
- 当前小步进入 P3 的测试 seam：新增 `src/ui/status.js`，先抽取状态面板中的媒体库范围和刷新进度文案纯 helper，不改 DOM、样式和交互。
- 当前小步继续 P3：新增 `src/ui/panel-state.js`，先抽取浮动面板位置/停靠/隐藏状态的归一化和持久化 payload helper，不改拖拽、折叠、停靠交互。
- 当前小步继续 P3：新增 `src/sites/detect.js`，先抽取 hostname 到站点 key/标签/是否支持的纯识别 helper，不改各站点 DOM 扫描器。
- 当前小步继续 P3：新增 `src/ui/badge-model.js`，先抽取已入库/未入库/检测失败/检测中徽章的展示模型，不改 DOM 插入、点击跳转和右键复制事件。
- 当前小步继续抽取 UI 事件依赖的纯链接逻辑：新增 `src/core/emby-links.js`，先覆盖 Emby 直达链接和搜索链接生成，不改点击事件。
- 当前小步继续补齐 `src/core/settings.js` 的 Emby 配置有效性 helper，先锁定服务器地址、API Key、User ID 和默认占位值判断，不改刷新流程。
- 当前小步继续补齐 `src/ui/status.js` 的失败文案 helper，先覆盖检测失败、错误文本和 retryAt 倒计时文案，不改失败标记流程。
- 当前小步继续补齐 `src/ui/status.js` 的状态面板展示 helper，先覆盖索引状态、冷却显示、冷却 tone、页面缓存计数和长错误文本截断，不改状态面板 DOM 渲染。
- 当前小步继续补齐 `src/ui/status.js` 的状态面板 state/stateTone 判定 helper，覆盖页面检测、索引刷新、失败冷却、旧缓存可用、上次失败、可用和空闲状态，不改状态面板 DOM 渲染。
- 当前小步开始让 `content.js` 的 `getStatusSnapshot()` 复用同形态的 state/stateTone 判定 helper，只替换状态判定局部，不改状态面板 rows、DOM、样式和交互。
- 当前小步继续抽取完整状态面板 snapshot 展示模型 helper，统一组合 site/config/libraryScope/state/index/updatedAt/cooldown/lookupCache 字段，不改 `updateStatusPanel()` 的 DOM row 渲染。
- 当前小步继续抽取状态面板 rows 展示模型 helper，只覆盖 snapshot 到 `[{ label, value, tone }]` 的映射，不改 `createStatusRow()`、`statusPanelBody.replaceChildren()` 和 DOM/样式/交互逻辑。
- 当前小步继续抽取状态面板 `updatedAt` 时间格式化 helper，只覆盖时间戳到中文时间文本的转换，不改 `getStatusSnapshot()` 的字段选择、`从未` 回退值和状态面板 DOM 渲染。
- 当前小步继续抽取 JavDB 面板编号字段识别 helper，只覆盖 `.panel-block/.first-block` 中 `strong/.label` 与 `.value` 的编号字段判定和取值，不改 JavDB roots 收集、候选扫描顺序和最终 lookup title 归一化逻辑。
- 当前小步继续清理 JavDB 面板编号字段旧分支，让 `getJavDbPanelCodeValue()` 成为唯一实现；只删除 `getJavDbLookupText()` 中重复的 panel label/value 判定，不改 clipboard 优先级、textContent 回退和 lookup title 归一化逻辑。
- 当前小步继续同步 `content.js` 中的 JavDB 本地 lookup helper 形态，让油猴运行时代码与 `src/sites/candidate.js` 保持同样的 `clipboard -> panelCodeValue -> textContent` 路径；不改扫描调度、lookup title 归一化和候选收集顺序。
- 当前小步继续对齐状态面板 snapshot helper 的 `updatedAt` 回退语义，只统一空字符串/空值时回退到 `从未` 的规则，不改 state/stateTone 优先级、rows 映射和状态面板 DOM 渲染。
- 当前小步继续同步 `content.js` 中状态面板 snapshot 的 index/cooldown/lookupCache 本地格式化 helper 形态，让油猴运行时代码与 `src/ui/status.js` 保持同样的字段组装路径；不改 state/stateTone 判定、rows 映射和状态面板 DOM 渲染。
- 当前小步继续同步 `content.js` 中状态面板 `state/stateTone` 决策 helper 形态，让油猴运行时代码与 `src/ui/status.js` 保持同样的 `buildPanelStateDecision() -> formatPanelStateStatus()` 结构；不改状态优先级、snapshot 组装和状态面板 DOM 渲染。
- 当前执行中的下一个 runtime 对齐 seam：在 `content.js` 内新增本地 `buildPanelStateDecision()`，并让 `formatPanelStateStatus()` 仅作委托；这一步只统一 helper 结构，不改状态文案、优先级、snapshot 字段和 DOM 渲染。
- 当前执行中的下一个 runtime 对齐 seam：让 `content.js` 中站点候选的 `isInternalElement()` 直接收敛为与 `src/sites/candidate.js` 同形态的单 helper 实现；这一步只统一内部元素识别结构，不改候选收集、MutationObserver、扫描调度和 DOM 行为。
- 当前执行中的下一个 runtime 对齐 seam：让 `content.js` 中状态面板的冷却 tone helper 与 `src/ui/status.js` 保持同样的 `getCooldownTone()` 命名和调用结构；这一步只统一 helper 形态，不改冷却文案、tone 结果、snapshot 字段和 DOM 渲染。
- 当前执行中的下一个 runtime 对齐 seam：让 `content.js` 中状态面板的 `buildStatusSnapshotModel()` 与 `src/ui/status.js` 保持同样的解构参数结构；这一步只统一 helper 入口形态，不改 snapshot 字段值、状态优先级、冷却计算和 DOM 渲染。
- 当前执行中的下一个 runtime 对齐 seam：继续细化 `src/ui/badge-model.js` 的标题拼装 helper，并让 `content.js` 中 exists badge title 构造对齐过去；这一步只拆分纯字符串组装逻辑，不改徽章文案、点击行为、dataset 写入和 DOM 插入。
- 当前执行中的下一个 runtime 对齐 seam：继续细化 `src/ui/badge-model.js` 的 missing badge title helper，并让 `content.js` 中 missing badge title 构造对齐过去；这一步只拆分纯字符串组装逻辑，不改搜索跳转、右键复制反馈、dataset 写入和 DOM 插入。
- 当前执行中的下一个 runtime 对齐 seam：继续细化 `src/ui/badge-model.js` 的 missing badge copy toast helper，并让 `content.js` 中复制反馈 toast 文案构造对齐过去；这一步只拆分纯字符串组装逻辑，不改复制调用、右键事件绑定、dataset 写入和 DOM 插入。
- 当前执行中的下一个 runtime 对齐 seam：继续细化 `src/ui/badge-model.js` 的 missing badge copy toast type helper，并让 `content.js` 中复制反馈 toast 类型构造对齐过去；这一步只拆分纯返回值逻辑，不改复制调用、右键事件绑定、dataset 写入和 DOM 插入。
- 当前执行中的下一个 runtime 对齐 seam：继续细化 `src/ui/badge-model.js` 的 failed badge title helper，并让 `content.js` 中 failed badge title 构造对齐过去；这一步只拆分纯字符串回退逻辑，不改失败徽章文案、dataset 写入和 DOM 插入。
- 当前执行中的下一个 runtime 对齐 seam：继续细化 `src/sites/candidate.js` 的 JavDB root element helper，并让 `content.js` 中 `collectJavDbRoots()` 直接复用“读取文本源 + 判定是否保留”的单一 helper；这一步只收敛候选保留判定结构，不改 selector 遍历、roots 顺序和内部元素过滤逻辑。
- 当前小步继续同步 `content.js` 中站点候选 `getInsertTarget()` helper 形态，让油猴运行时代码与 `src/sites/candidate.js` 保持同样的单路径插入目标判定；不改徽章插入时机、候选扫描流程和站点选择器。
- 当前小步继续同步 `content.js` 中站点候选 `shouldSkipElement()` helper 形态，让油猴运行时代码与 `src/sites/candidate.js` 保持同样的单路径状态跳过判定；不改 `embyChecked` 状态语义、扫描调度和 lookup 结果分发逻辑。
- 当前小步继续抽取状态面板 `state/stateTone` 决策对象 helper，只覆盖 `formatPanelStateStatus()` 内部的优先级分支与返回对象，不改 `formatPanelStateStatus()` 对外接口、snapshot 组装和状态面板 DOM 渲染。
- 当前小步开始抽取站点候选纯 helper：先覆盖 JavBus/JavDB/色花堂的元素类型推断、clipboard 优先文本和 lookup title 规则，不改候选 DOM 收集、MutationObserver、徽章插入位置。
- 当前小步继续补齐站点候选纯 helper：抽取徽章插入目标判断模型，覆盖 JavBus `date` → `.photo-info .item-tag`、标题 `h2.title` 父元素和默认空目标，不改实际徽章创建与插入 DOM。
- 当前小步继续补齐站点候选纯 helper：抽取扫描过滤判断，覆盖脚本内部元素识别和 `embyChecked` 状态跳过规则，不改扫描调度、队列和 MutationObserver。
- 当前小步继续补齐站点候选纯 helper：抽取检测结果分发判断，覆盖 exists / refresh-pending / failed / missing 四类动作选择，不改 `markAsExists`、`markAsFailed`、`markAsNotExists`、`markAsPending` 的 DOM 实现。
- 当前小步开始让 `content.js` 的 `markAsNotExists()` 复用同形态的 missing badge model helper，只替换 `createBadge` 参数构造，不改点击打开 Emby 搜索和右键复制逻辑。
- 当前小步继续让 `content.js` 的 `markAsExists()`、`markAsFailed()`、`markAsPending()` 复用同形态的 badge model helper，只替换 `createBadge` 参数构造，不改点击直达 Emby、dataset 写入和插入 DOM。
- 当前小步开始抽取 JavDB root 候选过滤 helper：先覆盖 text/clipboard 是否含番号的保留判断，不改 selector 遍历、`seen` 去重和 roots 收集顺序。
- 当前小步继续抽取 JavDB root 收集 helper：先覆盖 `pushRoot` 的空元素/已见过/内部元素过滤判断，不改 `seen.add`、`roots.push` 的副作用顺序。
- 当前小步继续抽取 JavDB root 收集 helper：提炼“符合条件就写入 `seen` 和 `roots`”的小型副作用 helper，不改 `collectJavDbRoots()` 的 selector 遍历和最终 roots 顺序。
- 当前小步开始统一站点候选文本来源 helper：抽取 `textContent` / `data-clipboard-text` 读取，不改默认 lookup、JavDB lookup 和 JavDB roots 的番号判断规则。
- 当前小步开始抽取 missing badge 复制反馈 helper：覆盖复制成功/失败后的 title 和 toast 文案，不改 `copyToClipboard()` 调用和右键事件绑定。
- 当前小步继续收薄 `collectJavDbRoots()` 流程：移除内层 `pushRoot` 包装，直接复用已测试的 `addJavDbRootIfEligible`，不改 selector 遍历、roots 顺序和保留条件。
- 本阶段只新增/补强 adapter 模块和行为测试，暂不切换 `content.js` 的运行路径；之后再让 `content.js` 内部逐步复用这些 core 模块。

重构期间必须保持：

- 油猴脚本仍是主维护线。
- JavBus / JavDB / 色花堂检测行为不变。
- 番号提取、归一化、匹配策略不变。
- Emby 配置、缓存 key、导入导出兼容行为不变。
- 页面徽章、点击跳转、右键复制、Toast、浮动面板交互不变。
- `content.js` 可继续作为油猴脚本入口使用，直到构建入口迁移完成。

## 当前问题

`content.js` 已超过 5000 行（2026-11 实测 5123 行），承担了配置、缓存、Emby 请求、番号匹配、站点适配、DOM 扫描、面板 UI、徽章和通知。P0-P2 已经为 Matcher、Settings、Emby Query 和 Cache 建立了稳定的 core 测试 seam，但 `content.js` 运行时代码仍保留原实现，后续还需要逐步改为复用这些 core 模块。

## 2026-11 复核

- 运行时引用：`content.js` / `background.js` / `popup.js` / `build.cjs` 对 `src/` 零引用；`dist` 不含 `src/`，油猴入口仍是 `content.js`。
- 代码规模：`content.js` 5123 行、`background.js` 767 行、`src/` 99 个函数；与 `content.js` 逐字相同 54 个、语义漂移 23 个（原真漂移 4 处：cache M5、`staleRefreshError`、status 文案、`.ec-confirm`；其中 cache M5 已于 2026-11 同步，剩 3 处）。
- `src/core/cache.js` 已同步 M5（2026-11：拒绝 needRefresh/pending、30s 失败 TTL）。
- 测试：15 文件 132 it，全部只 import `src/`；`content.js` / `background.js` / `popup.js` 零覆盖。
- 上述“当前进度”中的小步记录是当时真实过程，不代表 `content.js` 已切换到这些模块。


主要风险：

- `content.js` 和 `background.js` 复制共享逻辑，容易漂移。
- 核心匹配逻辑和浏览器运行时耦合，测试脆弱。
- 配置、缓存、Emby 查询和 UI 改动互相影响，排错成本高。
- 后续继续做性能优化时，容易引入行为回归。

## 参考方向

现代 userscript 项目常见做法是：

- 使用 `src/` 保存 ESM 源码。
- 将核心逻辑拆成纯模块。
- 用 esbuild / Vite 打包成单文件 userscript。
- 将油猴 runtime adapter 与核心业务逻辑分离。

GitHub 上的 [`vite-plugin-monkey`](https://github.com/lisonge/vite-plugin-monkey)、Tampermonkey/Violentmonkey userscript template、[Violentmonkey modern syntax 指南](https://violentmonkey.github.io/guide/using-modern-syntax/)都指向同一个方向：模块化源码、构建产物为单文件 userscript、runtime adapter 与核心逻辑分离。本项目已经有 `esbuild` 和 `build.cjs`，因此第一阶段不切换到 Vite，避免同时更换构建系统和代码结构。

总体路线以 `docs/ARCHITECTURE_REFACTORING_ROADMAP.md` 为准：先继续加深现有 `src/core`、`src/userscript`、`src/ui`、`src/sites` helper，再逐步让 `content.js` 复用这些模块，最后才考虑入口迁移和工具升级。

## 分阶段计划

### P0：行为锁定与 Matcher 模块

目标：建立第一个稳定 core seam。

- 新建 `src/core/matcher.js`。
- 将番号提取、变体生成、标题清洗、匹配策略移动到该模块。
- 测试直接 import `src/core/matcher.js`，不再从 `content.js` 正则抽取 Matcher。
- `content.js` 暂时保留原函数，避免改变油猴运行路径。
- 验证 `content.js` 的 Matcher 与 core Matcher 行为一致。

完成标准：

- `npm test` 通过。
- `npm run check` 通过。
- 现有 userscript 行为不变。

### P1：Settings / Emby Query 模块

目标：把配置解析与 Emby URL/查询构造从 UI 和 GM runtime 中剥离。

- 新建 `src/core/settings.js`。
- 新建 `src/core/emby-query.js`。
- 移动 `normalizeLibraryIds`、`formatLibraryIdsForInput`、`buildItemsUrl`、`buildSearchItemsUrl` 等纯函数。
- 扩展测试覆盖旧配置、字符串/数组导入、多库 ParentId。

完成标准：

- 配置兼容旧数据。
- 切换媒体库 ID 不复用旧 sourceKey。
- URL 构造和搜索范围保持现有行为。

### P2：Cache / Runtime Adapter

目标：把缓存状态和 GM API 适配分开。

- 新建 `src/core/cache.js` 存放纯缓存判断和 key 构造。
- 新建 `src/userscript/storage.js` 封装 `GM_getValue` / `GM_setValue`。
- 新建 `src/userscript/http.js` 封装 `GM_xmlhttpRequest`。
- `content.js` 只组装 adapter 和调用 core。

完成标准：

- 缓存 schema、storage key 不变。
- 旧缓存失效/加载策略不变。
- 网络超时、重试、失败冷却行为不变。

### P3：Sites / UI 模块

目标：降低 DOM 与 UI 改动风险。

- 新建 `src/sites/javbus.js`、`src/sites/javdb.js`、`src/sites/sehuatang.js`。
- 新建 `src/ui/panel.js`、`src/ui/badge.js`、`src/ui/toast.js`。
- CSS 暂时可保留字符串注入，后续再决定是否独立文件。

完成标准：

- 三个站点候选收集和标题提取结果不变。
- 徽章插入位置、点击行为、右键复制行为不变。
- 面板折叠、停靠、设置、导入导出行为不变。

### P4：构建入口迁移

目标：`src/userscript/main.js` 成为构建入口。

- 调整 `build.cjs` 从 `src/userscript/main.js` 打包。
- 输出仍为 `dist/content.user.js` 和 `dist/content.debug.js`。
- `content.js` 可作为生成文件或逐步退役。

完成标准：

- `npm run build` 成功。
- 生成的 userscript header、grant、match、connect 保持一致。
- 安装生成文件后功能与当前版本一致。

### P5：Chrome 扩展同步

目标：减少 `background.js` 与油猴主线的共享逻辑复制。

- `background.js` 复用 `src/core/*`。
- 保留 Chrome storage/fetch/message adapter。
- `popup.js` 后续同步媒体库 ID 配置。

完成标准：

- Chrome 扩展与油猴共享 Matcher 和 Emby Query。
- 扩展权限和 manifest 不扩大。

## 执行规则

- 每次只移动一个模块。
- 先写或迁移测试，再移动实现。
- 不在同一阶段同时做 UI 改版、性能优化和构建系统替换。
- 每阶段都运行：

```bash
npm test
npm run check
```

- 涉及构建入口时额外运行：

```bash
npm run build
```

## 回滚策略

- P0-P3 阶段保留 `content.js` 运行路径，因此可直接回滚新增 `src/` 模块和测试变更。
- P4 构建入口迁移前必须有可运行的 `dist/content.debug.js`。
- 任一阶段出现行为不一致，先回退该阶段，不继续叠加后续重构。
