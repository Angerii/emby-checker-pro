# JavBus Emby Checker 架构重构评估与路线图

> 最后更新：2026-11-01（2026-11 复核：`src/` 仍未接入运行时，P0-P5 原计划保留为历史设计；现状见文末「2026-11 复核结果」）

## 结论

值得重构，但不值得一次性大改。

当前项目已经解决了最急的 Emby 指定库 ID 性能问题，也已经开始把 matcher、settings、Emby query、cache、HTTP/storage adapter、部分 UI 文案 helper 抽到 `src/` 并配套测试。下一步最稳的方向是继续渐进式加深这些模块，让 `content.js` 从“全功能实现文件”变成“油猴运行时组装入口”。

不建议现在直接把 `content.js` 拆空、换 Vite、同时改 UI 和 Chrome 扩展。这样会把行为回归、构建风险和视觉变化混在一起，排查成本很高。

## 当前证据

- `content.js` 当前约 5123 行，仍同时负责配置、缓存、Emby 请求、匹配、站点扫描、徽章、Toast、浮动面板和设置 UI。
- `background.js` 当前约 767 行，仍复制了 matcher、server url、请求错误、存在性判断等逻辑，后续容易与油猴主线漂移。
- `src/` 已有可测试模块，说明渐进式拆分路径可行：
  - `src/core/*`：matcher、settings、Emby query、cache、Emby client、Emby links。
  - `src/userscript/*`：storage、http adapter。
  - `src/ui/*`：status、panel-state、badge-model。
  - `src/sites/detect.js`：站点识别。
- `npm test` 当前为 15 文件、132 it，且全部只覆盖 `src/`；`npm run check`、`npm run build` 可用，但 `content.js` 零测试。
- （2026-06 时判断）当时最合适的下一步 seam 是继续把 `content.js` 的本地 helper 形态对齐到已测试的 `src/ui/status.js` / `src/sites/candidate.js`，优先移动 state decision、候选过滤和 badge model 这类纯逻辑，不先碰 DOM 结构。

## 外部参考

GitHub 上较成熟的 userscript 项目通常走这条路线：

- 使用 `src/` 维护模块化源码，再打包成单文件 `.user.js`。
- 用构建工具自动注入 userscript header。
- 将 GM/Tampermonkey/Violentmonkey runtime adapter 与核心业务逻辑分开。
- 用测试覆盖 matcher、配置解析、URL 构造、缓存、DOM 选择策略等高风险逻辑。

参考方向：

- [`vite-plugin-monkey`](https://github.com/lisonge/vite-plugin-monkey)：支持 Tampermonkey、Violentmonkey、Greasemonkey、ScriptCat，提供 Vite 开发和打包 userscript 的完整方案。
- [Violentmonkey modern syntax 指南](https://violentmonkey.github.io/guide/using-modern-syntax/)：推荐用构建流程支持 ESNext、TypeScript、ES modules 等现代写法。
- [`tampermonkey-userscript-template`](https://github.com/robinlarondelle/tampermonkey-userscript-template)、[`starter-monkey`](https://github.com/yunsii/starter-monkey)、[`bundlemonkey`](https://github.com/mkobayashime/bundlemonkey) 等 template 项目也采用 `src` 源码 + bundler 输出单文件 userscript 的模式。

本项目已经有 `esbuild` 和 `build.cjs`，短期应继续沿用 esbuild；等运行入口迁移稳定后，再评估是否需要换成 `vite-plugin-monkey`。

## 不变原则

重构期间必须保证原功能不变：

- JavBus / JavDB / 色花堂候选收集结果不变。
- 番号提取、标题清洗、匹配策略不变。
- 已入库、未入库、检测失败、检测中徽章行为不变。
- 点击跳转 Emby、右键复制番号、Toast 提示不变。
- 浮动面板折叠、停靠、拖拽、隐藏、设置、导入导出行为不变。
- Emby 缓存 key、sourceKey、lookup cache、失败冷却和旧配置导入兼容不变。
- 未填写媒体库 ID 时继续保持全库行为。
- Chrome 扩展先作为后续同步目标，不在油猴主线未稳定前联动大改。

## 推荐路线

### P0：继续加深现有纯模块

目标：让 `src/` 模块成为真实行为基线，而不是仅作旁路测试。

建议小步：

1. 补齐 `src/ui/status.js` 的状态面板 state/stateTone 判定 helper。
2. 补齐 `src/sites/*` 的候选模型 helper，先覆盖站点识别、lookup text、元素类型推断，不立即移动 DOM 扫描。
3. 补齐 `src/core/cache.js` 的 refresh context、failure payload、lookup pruning 行为。
4. 给每个 helper 建立 “content.js 当前行为等价” 测试。

完成标准：

- 每个 helper 都有直接 import 的 Vitest。
- `content.js` 暂时不改运行路径，或只做一处低风险替换。
- `npm test && npm run check && npm run build` 全通过。

### P1：把 content.js 内部切到 core helper

目标：减少重复实现，让运行时真正复用已测试模块。

建议小步：

1. 先替换纯函数：libraryIds、sourceKey、Emby URL、Emby links、status 文案。
2. 再替换 matcher 调用：`checkMovieExists`、`extractCode`、`cleanTitleForMatch`。
3. 最后替换 Emby client 和 userscript HTTP/storage adapter。

完成标准：

- 替换前后测试结果一致。
- 生成的 `dist/content.debug.js` 可安装验证。
- 不引入 ESM userscript 运行时依赖；仍由 esbuild 输出单文件。

### P2：拆站点扫描和 UI DOM 模块

目标：把最容易出回归的 DOM 逻辑拆成清晰模块，但保持用户看到的行为不变。

建议小步：

1. 新建 `src/sites/javbus.js`、`src/sites/javdb.js`、`src/sites/sehuatang.js`。
2. 每个站点模块只暴露候选收集、lookup title、insert target、元素类型推断。
3. 新建 `src/ui/badge.js`、`src/ui/toast.js`、`src/ui/panel.js`，保留现有 CSS class 和 DOM 结构。
4. DOM 测试可先从纯 helper 开始，必要时再引入 happy-dom。

完成标准：

- 三个站点的候选数量和 lookup title 与旧逻辑一致。
- 面板和徽章 DOM class 不变。
- 手工验证三站页面徽章正常显示。

### P3：迁移构建入口

目标：让 `src/userscript/main.js` 成为正式入口，`content.js` 逐步退为生成文件或兼容文件。

建议小步：

1. 建立 `src/userscript/main.js`，复制当前 IIFE 外壳和 userscript runtime 组装逻辑。
2. 调整 `build.cjs` entryPoint 为 `src/userscript/main.js`。
3. 保留 userscript header、grant、match、connect 不变。
4. 输出仍为 `dist/content.user.js` 和 `dist/content.debug.js`。

完成标准：

- `npm run build` 成功。
- 输出文件 header 不变。
- 安装 debug bundle 后三站行为一致。

### P4：Chrome 扩展同步

目标：在油猴主线稳定后，减少 `background.js` 的共享逻辑复制。

建议小步：

1. `background.js` 复用 `src/core/matcher.js`。
2. 复用 `src/core/settings.js`、`src/core/emby-query.js`、`src/core/emby-client.js`。
3. `popup.js` 同步媒体库 ID 配置 UI。
4. 保留 Chrome storage、fetch、message adapter 独立。

完成标准：

- Chrome 扩展权限不扩大。
- popup 旧配置可正常加载。
- 油猴和 Chrome 扩展共享核心匹配与 Emby 查询策略。

### P5：可选工具升级

目标：只在 P0-P4 稳定后考虑，不作为近期必做。

可选项：

- 引入 TypeScript，只给 `src/core` 先加类型，不一次性改完整项目。
- 引入 happy-dom，覆盖 DOM 插入和站点扫描。
- 评估 `vite-plugin-monkey`，如果需要更好的开发体验、自动 header、GM API 类型提示，再迁移。

不建议项：

- 现在立刻把整个项目换到 Vite。
- 现在立刻全面 TypeScript 化。
- 现在同时改 Chrome 扩展和油猴入口。
- 在没有 DOM 回归测试前重写面板 UI。

## 2026-11 复核结果

- 运行时引用：`content.js` / `background.js` / `popup.js` / `build.cjs` 对 `src/` 零引用；`build.cjs` 入口仍只有 `content.js`，`dist` 不含 `src/`。
- 代码规模：`content.js` 5123 行、`background.js` 767 行、`src/` 99 个函数；与 `content.js` 逐字相同 54 个、语义漂移 23 个（原 4 处真漂移：cache M5、`staleRefreshError`、status 文案、`.ec-confirm`；其中 cache M5 已于 2026-11 同步，剩 3 处）。
- P0：`src/ui/status.js`、`src/sites/candidate.js`、`src/ui/badge-model.js` 等 helper 已存在，但 `content.js` 未切换到它们；`src/core/cache.js` 已同步 M5（2026-11）；refresh context 在 `src/` 中不存在。
- P1：未开始（`content.js` 仍用内联实现，未 import src）。
- P2：未开始（2026-11 的 UI 重构只改 `content.js` 内联 DOM/CSS，没有拆站点/UI 模块）。
- P3：`src/userscript/main.js` 不存在，`build.cjs` entryPoint 仍是 `content.js`。
- 范围决策（2026-11）：实际使用方仅使用油猴脚本；Chrome MV3 扩展线冻结，不复活、不做 P5 同步，相关文件仅作历史保留。
- P4：`background.js` 未复用 `src/`；popup 仍无 libraryIds UI。
- 测试现状：15 文件、132 it，全部只 import `src/`；`content.js` / `background.js` / `popup.js` 零覆盖。

结论不变：仍值得渐进重构，但仍不建议一次性大改；在上述测试缺口补齐前，不应把 `src/` 接入运行时。

## 执行节奏

每轮只做一个小 seam：

1. 先更新文档，写清这轮要移动什么、不移动什么。
2. 写 failing test，确认红灯。
3. 写最小实现，确认绿灯。
4. 如需替换 `content.js`，只替换一个调用点。
5. 跑完整验证。

固定验证命令：

```bash
npm test
npm run check
npm run build
```

需要手工验证的阶段：

- P2 拆站点扫描。
- P2/P3 拆 UI DOM。
- P3 迁移 userscript 入口。
- P4 同步 Chrome 扩展。

## 回滚策略

- P0 阶段新增 helper 或测试出问题，直接回滚对应 `src/` 文件和测试，不影响 `content.js`。
- P1 阶段替换某个调用点出问题，只回退该调用点，保留测试和 helper。
- P2 阶段 DOM 行为不一致，优先回退站点/UI 模块接入，不回退无关 core helper。
- P3 阶段构建入口异常，恢复 `build.cjs` entryPoint 为 `content.js`。
- P4 阶段 Chrome 扩展异常，只回退扩展 adapter，同步后的 core 模块保留。

## 优先级判断

最值得优先做的是 P0/P1。

原因：

- 这些步骤收益高，风险低。
- 已有 `src/` 和测试基础，继续推进不会打断当前用户使用方式。
- 能逐步消除 `content.js` / `background.js` 共享逻辑漂移。
- 为后续 UI 优化、站点支持、缓存策略优化提供更可靠的测试基线。

暂不建议优先做 P3/P5。

原因：

- 构建入口和工具链迁移本身不直接改善检测速度。
- 一次性迁移会扩大回归面。
- 当前 esbuild 已能完成单文件 userscript 输出，先用已有工具把模块关系理顺更划算。
