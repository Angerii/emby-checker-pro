# Emby 指定库搜索性能优化

> 最后更新：2026-11-01（P0/P1 已落地，本文档转为现状说明）

## 背景

当前油猴主线 `content.js` 的检测流程是：

1. 从 JavBus / JavDB / 色花堂页面提取番号。
2. 调用 `ensureEmbyCache()` 确保本地 Emby 索引可用。
3. 索引过期或不存在时，通过 `/Users/{UserId}/Items` 递归拉取 Movie 和 Series。
4. 在本地构建 `exactIndex`、`cleanIndex`、`codeIndex` 后匹配番号。

慢点主要在第 3 步：现在查询没有限制媒体库，等于扫描用户可见的全部影片和剧集。库越大，分页请求、JSON 解析、本地索引构建和持久化缓存都会变慢。

## P0：指定媒体库 ParentId（已完成）

实现位置：`content.js:68`（默认）、`:1138`（加载归一化）、`:1195`（保存）、`:1623-1624`（sourceKey）、`:1969-1971` 与 `:1985-1987`（ParentId 参数）；`background.js:105/:130-134/:252-254`。popup 仍无编辑 UI。

新增 `settings.emby.libraryIds`，允许用户填写一个或多个 Emby 媒体库 / 文件夹 Item Id。

- 未填写：保持现有全库行为，不追加 `ParentId`。
- 填写一个：刷新索引和按需搜索都限制到该 `ParentId`。
- 填写多个：按填写顺序逐个库查询，合并结果后继续使用现有匹配策略。

配置输入支持逗号、空格、换行分隔，例如：

```text
1234567890abcdef
abcdef1234567890, 9988776655443322
```

## P0：缓存隔离（已完成）

索引缓存和查询缓存必须把媒体库 ID 纳入 `sourceKey`：

```text
normalizedServerUrl::userId::normalizedLibraryIds
```

这样同一个 Emby 服务器和用户切换不同媒体库时，不会复用旧索引导致误判。

本次变更升级索引缓存 schema。旧缓存会自动失效并重新构建。

## P1：按需搜索加速（已完成）

当没有可用索引时，脚本会尝试单番号搜索。该搜索同样追加 `ParentId`：

- 无库 ID：保持全库 `SearchTerm`。
- 有库 ID：逐库 `SearchTerm + ParentId` 查询，任一库命中即返回。

这能让首次打开页面时更快得到当前番号的结果，而不是完全依赖全量索引完成。

## P2：后续优化

- 建议大库用户把缓存时长从默认 20 分钟提高到 30-120 分钟。
- 后续可把 `contains` 兜底匹配做成可配置项，减少大库下 O(n) 遍历。
- Chrome 扩展次线已同步 `libraryIds`、ParentId 查询和缓存隔离（`background.js`），但 `popup.js` 仍没有 libraryIds 输入 UI。

## 风险与回滚

- 如果用户填错库 ID，检测范围会被限制到错误库，可能显示未入库。
- 清空“媒体库 ID”并保存即可回到全库检测。
- 如遇旧缓存误用，可在面板中清空本地缓存后重新刷新。

## 验证

自动验证：

```bash
npm test
npm run check
```

手工验证：

1. 不填媒体库 ID，确认行为与旧版本一致。
2. 填一个媒体库 ID，确认 Emby 面板索引条目数变少，页面徽章仍正常。
3. 填多个媒体库 ID，确认多个库中的影片都能被识别。
4. 切换媒体库 ID 后确认会重新刷新索引，不复用旧结果。
