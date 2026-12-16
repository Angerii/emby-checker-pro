# 维护与发布

## GitHub 发布

1. 在源码中修改功能，更新 package.json 和 package-lock.json 的版本，补充 CHANGELOG.md 和 docs/releases/v版本号.md。不要直接编辑构建产物。
2. 运行 `npm ci`、`npm test` 和 `npm run check`。测试会先构建可读脚本及更新元数据。用虚构媒体库验证删除流程。
3. 提交源码及重新生成的 content.js、dist 文件。普通 push 和 Pull Request 只触发检查，不创建版本。
4. 核对后创建与 package.json 对应的版本标签，例如 `git tag v1.12.1`，再推送该标签。标签发布流程会再次检查、构建、打包并创建 GitHub Release。
5. 确认 Release 附件包含 content.user.js、content.meta.js、ZIP 与 SHA256SUMS.txt，再检查 README 的安装链接和脚本头中的更新地址。

脚本名称和原命名空间保持不变，以便现有用户覆盖升级。自动更新指向最新正式 Release，主分支上的普通提交不会直接替换用户安装的版本。版本号必须递增。

发布只包含明确的项目文件。本地 .reasonix、.codegraph、node_modules、配置导出、密钥和日志不应提交。公开问题反馈也需要脱敏。

## 脚本平台

Tampermonkey / Violentmonkey 是脚本管理器，GitHub Releases 已可提供安装与更新。若另行上架脚本托管平台，先核对平台当前的成人站适配政策、命名和外部更新规则，再提交可读的 dist/content.user.js。平台版的更新管理可能由平台接管，不要把平台页面链接填入 GitHub 版的下载地址。

可用简介：

> 在 JavBus、JavDB、色花堂页面比对自己的 Emby 媒体库，显示入库状态、画质、LTX 与字幕信息；支持筛选、重复影片查看和经用户确认的条目删除。需要自行配置 Emby 地址、API Key 和 User ID，不提供媒体资源。
