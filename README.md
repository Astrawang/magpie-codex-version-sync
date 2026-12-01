# Codex Version Sync

修复 Magpie Docker 部署中因 Codex 客户端版本信息滞后导致的新模型不显示、模型列表无法及时更新的问题。

Fix stale Codex model lists in Magpie Docker deployments by synchronizing Codex client version metadata.

## 功能

- 从 OpenAI 官方 npm Registry 查询最新正式版版本号。
- 插件入口启动时检查一次；插件宿主运行期间每 6 小时检查一次。
- 不下载、安装或执行 Codex CLI，不依赖 GitHub API、npm 命令或 tar。
- 不降级，不主动覆盖真实模型缓存或账户文件。

## 原理及适用范围

Magpie v0.1.4348 会读取 `$CODEX_HOME/models_cache.json`（未设置 CODEX_HOME 时使用 `$HOME/.codex/models_cache.json`）中的 client_version 参与版本选择。插件仅创建或更新专用 Docker 环境中的单字段版本文件，例如：

```json
{"client_version":"0.172.0"}
```

这是兼容方案，不是真实 Codex 模型缓存，也不是 Magpie 官方版本设置接口。只适用于没有实际 Codex CLI 共用缓存目录的独立部署。已有单字段手工测试文件可以继续使用；遇到包含模型列表或其他字段、无效 JSON、符号链接等情况时停止写入。写入前复查并使用原子发布，但无法保证与外部进程同时写入时的安全性。

该方案不改变账户权限，不保证新版协议兼容，也不自动刷新供应商列表。旧版本下载过的 CLI 文件不会被自动删除。

## 安装 / 更新

已有用户：先停用 v0.1.x，确认旧后台下载停止，通过原插件安装方式更新至 v0.2.0 并重新加载。若通过本地目录安装，执行 git pull --ff-only 后将 index.mjs、package.json、page.html 和 README.md 复制至实际插件目录，再重新加载。

新用户：克隆仓库，将目录复制到 Magpie 容器内（例如 /config/codex-version-sync），在 Magpie 插件管理中按本地目录安装。路径及容器名称以实际部署为准。

## 验证

```bash
docker logs --since 10m aio-magpie-magpie-1 2>&1 | grep codex-sync
docker exec aio-magpie-magpie-1 sh -c 'cat "${CODEX_HOME:-$HOME/.codex}/models_cache.json"'
```

预期日志（版本号为示例）：

```text
[codex-sync] v0.2.0 module loaded; no CLI downloads
[codex-sync] npm latest 0.172.0
[codex-sync] already current 0.172.0
```

若检测到更高版本，会显示 synced client_version。Magpie 的版本检测缓存约 10 分钟，缓存过期后刷新供应商模型列表即可尝试验证；也可在允许短暂中断时重启容器。如果日志显示 protected，说明现有缓存受到保护，不要强制覆盖。

## 回退

先停用插件并确认同步停止。仅当确认文件是此前手工创建或由本插件创建的纯版本文件时，才将其备份移走。不要删除真实模型缓存、账户文件或其他 CLI 文件。必要时重启 Magpie 清除进程内缓存。

## 测试及限制

运行 `node --test index.test.mjs`。测试覆盖新建、更新、不降级、保护已有缓存、拒绝符号链接及 npm 元数据校验。单字段文件方案已由用户在 Magpie v0.1.4348 环境验证；v0.2.0 插件整体仍待真实 Magpie/Bun 容器集成测试。插件宿主不保证常驻，网页暂为说明页，无手动同步或实时状态接口。

## English

Fixes stale Codex model lists caused by outdated client-version metadata in dedicated Magpie Docker deployments. Queries the official npm registry and updates a version-only JSON file when appropriate, without downloading or executing Codex CLI.

For Magpie v0.1.4348; this is a compatibility workaround, not a real model cache or an official configuration API. Do not share the cache directory with an actual Codex CLI. Existing caches with model data or extra fields are left untouched during normal use. No entitlement changes, automatic provider refresh, or guaranteed protocol compatibility. Checks on plugin startup and every six hours while the host remains active. Reload using your existing installation method and inspect the logs above.

## Changelog

- 0.2.0: Replace CLI downloads with client-version metadata synchronization; add cache protection and offline tests.
- 0.1.x: Original CLI download implementation, now superseded.
