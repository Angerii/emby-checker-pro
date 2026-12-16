# JavBus Emby Checker — 优化执行计划

> 最后更新: 2026-11-01（Round 1/2 为历史记录；“待执行”列表已按当前代码校正）

---

## 已完成优化

### ✅ Round 1 — P0 Bug 修复与安全加固
| 项目 | 文件 | 说明 |
|------|------|------|
| background.js 番号提取 | `background.js` | `extractCode` 支持 FC2/HEYZO；新增 `codeIndex`、`buildCodeVariants`、`codesOverlap` |
| Chrome 权限收紧 | `manifest.json` | `host_permissions` 从 `<all_urls>` 缩小为 5 个域名；版本 → 1.0.2 |
| 中文乱码修复 | `content.js` | 修复 ~30 处乱码；修复 4 处缺失引号 |
| 代码共享文档 | `content.js` + `background.js` | 顶部添加 PRIMARY/SECONDARY 开发线注释 |

### ✅ Round 2 — 代码结构优化
| 项目 | 说明 |
|------|------|
| content.js 模块化重组 | 141 个函数按职责分为 11 个 Section（Init/Config/Cache/EmbyClient/Matcher/Sites/Detection/Panel/Badge/Toast/Logging），每段添加中文分隔注释 |
| CSS 注入框架 | 新增 `[SECTION: Styles]` + `injectStyles()` 函数，注入 ~180 行 CSS 类规则（面板/徽章/Toast/按钮/表单/导入面板/状态行） |
| MutationObserver 优化 | 移除 `characterData: true`；简化 `collectCandidatesFromMutations` 条件判断 |
| shared.js 同步 | 对比 11 个共享函数；更新 `background.js` 差异文档 |

---

## 待执行优化

### 🔴 P0 — 紧急
- [x] **Emby 指定库 ID 加速检测**：已完成（`content.js:68/1138/1623-1624`；`background.js:105/130-134/252-254`）；仅 popup 仍无编辑 UI。
- [ ] **消除代码重复**：未完成，且已扩散为 content.js / background.js / src/ 三份（详见 2026-11 审计第三类）。
- [ ] **content.js → src/ 物理文件拆分**：`src/` 已建但未被运行时引用，`content.js` 仍是唯一入口。

### 🟡 P1 — 重要
- [ ] **Chrome 扩展同步指定库 ID**：`background.js` 已完成（`:105/:130-134/:252-254`）；`popup.js` 仍缺 libraryIds 输入 UI。
- [ ] **CSS 完整迁移**：UI 重构后主体样式已进入 `injectStyles()`；`applyPanelMode` / `createStatusRow` 等仍有少量 inline style，未清完。
- [x] **IntersectionObserver**：已实现（`content.js:2731-2744`）。
- [x] **引入 esbuild**：已实现（`build.cjs`）。

### 🟢 P2 — 持续推进
- [x] **单元测试**：已引入 vitest（`tests/` 15 文件、132 it；当前只覆盖 `src/`，content.js 零覆盖）。
- [ ] **Chrome 商店发布准备**：未完成。

### 🔵 P3 — 未来规划
- [ ] 更多站点支持（JavDB 新版）
- [ ] TV 类型过滤可配置
- [ ] 导出未收藏列表（CSV）
- [ ] 多 Emby 服务器切换

---

## 文件结构

```
├── content.js          # 主入口 — 油猴脚本（5123 行，12 个 Section）
├── background.js       # Chrome MV3 Service Worker（767 行）
├── manifest.json       # Chrome 扩展配置（v1.9.0）
├── popup.html          # 扩展弹窗 UI
├── popup.js            # 扩展弹窗逻辑
├── config.json         # 扩展默认配置参考（运行时以 background.js 默认值为准）
├── build.cjs           # esbuild 构建脚本
├── src/                # 测试 seam 模块（未被运行时引用）
├── tests/             # vitest 测试（当前只覆盖 src/）
├── dist/               # 构建产物
├── icons/              # 扩展图标
├── docs/
│   └── OPTIMIZATION_PLAN.md  # 本文档
└── README.md
```

---

## 开发约定

1. **content.js** 是主开发线（油猴）。Chrome 扩展为次级目标。
2. 修改共享逻辑时，必须同步更新 `background.js` 中对应函数。
3. 共享函数清单（11 个，当前已漂移为 content.js / background.js / src/ 三份）：`extractCode`、`buildCode`、`buildCodeVariants`、`codesOverlap`、`cleanTitleForMatch`、`normalizeServerUrl`、`checkMovieExists`、`hasValidEmbyConfig`、`isCacheExpired`、`createRequestError`、`wait`
4. 新增 CSS 规则时优先添加到 `injectStyles()`。
