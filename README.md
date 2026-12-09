# Codex Version Sync + Affinity Guard Diagnostics

修复 Magpie Docker 部署中因 Codex 客户端版本信息滞后导致的新模型不显示、模型列表无法及时更新的问题。

Fix stale Codex model lists in Magpie Docker deployments by synchronizing Codex client version metadata.

## 功能

- 从 OpenAI 官方 npm Registry 查询最新正式版版本号。
- 插件入口启动时检查一次；插件宿主运行期间每 6 小时检查一次。
- 不下载、安装或执行 Codex CLI，不依赖 GitHub API、npm 命令或 tar。
- 不降级，不主动覆盖真实模型缓存或账户文件。
- 网页显示缓存版本、官方最新版本、同步状态、上次检查及成功同步时间，并提供手动同步按钮。

## 原理及适用范围

Magpie v0.1.4348 会读取 `$CODEX_HOME/models_cache.json`（未设置 CODEX_HOME 时使用 `$HOME/.codex/models_cache.json`）中的 client_version 参与版本选择。插件仅创建或更新专用 Docker 环境中的单字段版本文件，例如：

```json
{"client_version":"0.172.0"}
```

这是兼容方案，不是真实 Codex 模型缓存，也不是 Magpie 官方版本设置接口。只适用于没有实际 Codex CLI 共用缓存目录的独立部署。已有单字段手工测试文件可以继续使用；遇到包含模型列表或其他字段、无效 JSON、符号链接等情况时停止写入。写入前复查并使用原子发布，但无法保证与外部进程同时写入时的安全性。

该方案不改变账户权限，不保证新版协议兼容，也不自动刷新供应商列表。旧版本下载过的 CLI 文件不会被自动删除。

## 安装 / 更新

已有用户：先停用 v0.1.x，确认旧后台下载停止，通过原插件安装方式更新至 v0.2.2 并重新加载。若通过本地目录安装，执行 git pull --ff-only 后将更新后的整个插件目录（包括新增 service.mjs 和 page.js）复制至实际插件目录，再重新加载。

新用户：克隆仓库，将目录复制到 Magpie 容器内（例如 /config/codex-version-sync），在 Magpie 插件管理中按本地目录安装。路径及容器名称以实际部署为准。

## 网页管理

从 Magpie 侧栏打开 Codex 版本同步，即可查看状态和立即同步。页面通过 Magpie v0.1.4348 已有的插件服务代理访问容器内的 127.0.0.1:39417，无须映射新端口。若端口冲突，可在插件选项中设置 port；后台定时同步不依赖页面服务绑定成功。时间是当前插件宿主的运行记录，宿主重启后重新记录。缓存版本表示文件中的版本，而不是 Magpie 此刻实际使用的请求版本。手动同步不会直接刷新供应商模型目录。

## 验证

```bash
docker logs --since 10m aio-magpie-magpie-1 2>&1 | grep codex-sync
docker exec aio-magpie-magpie-1 sh -c 'cat "${CODEX_HOME:-$HOME/.codex}/models_cache.json"'
```

预期日志（版本号为示例）：

```text
[codex-sync] v0.2.1 module loaded; no CLI downloads
[codex-sync] npm latest 0.172.0
[codex-sync] already current 0.172.0
```

若检测到更高版本，会显示 synced client_version。Magpie 的版本检测缓存约 10 分钟，缓存过期后刷新供应商模型列表即可尝试验证；也可在允许短暂中断时重启容器。如果日志显示 protected，说明现有缓存受到保护，不要强制覆盖。

## 回退

先停用插件并确认同步停止。仅当确认文件是此前手工创建或由本插件创建的纯版本文件时，才将其备份移走。不要删除真实模型缓存、账户文件或其他 CLI 文件。必要时重启 Magpie 清除进程内缓存。

## 测试及限制

运行 `npm test`（开发测试用，插件运行不需要 npm），或 `node --test index.test.mjs service.test.mjs`。测试覆盖新建、更新、不降级、保护已有缓存、拒绝符号链接及 npm 元数据校验。单字段文件方案已由用户在 Magpie v0.1.4348 环境验证；v0.2.1 的网页代理和 Bun 服务仍待真实 Magpie/Bun 容器集成测试。插件宿主不保证常驻。页面接口包含能力令牌校验，不对外监听。

## English

Fixes stale Codex model lists caused by outdated client-version metadata in dedicated Magpie Docker deployments. Queries the official npm registry and updates a version-only JSON file when appropriate, without downloading or executing Codex CLI.

For Magpie v0.1.4348; this is a compatibility workaround, not a real model cache or an official configuration API. Do not share the cache directory with an actual Codex CLI. Existing caches with model data or extra fields are left untouched during normal use. No entitlement changes, automatic provider refresh, or guaranteed protocol compatibility. Checks on plugin startup and every six hours while the host remains active. Reload using your existing installation method and inspect the logs above.

## 不用插件即可先保护会话：Stays = Strict

最新 Magpie 已有 **Stays: Strict（严格）**。按 [Magpie 官方 group CLI](https://github.com/yetone/magpie/blob/main/internal/cli/groups_cli.go) 的定义，它会把已建立的会话固定在之前回答的账号或密钥上，即使该账号休眠、用尽额度、超过用量上限，仍不会为了这些原因迁移到其他账号，而是把错误返回客户端。可在**路由组**编辑界面将 Stays/保持方式设为 Strict/严格；也可对**已有路由组**运行：

```bash
magpie group set <group-id> stays=strict
```

务必换成实际 group ID；当你直接使用 Codex 订阅的供应商而非路由组时，要核对供应商自己的 Affinity/Stays 设置，并在实际会话中验证。该配置不是“只在 VPN 断网时保护”：**真实额度耗尽也不会自动切换**，还可能出现供应商安全拒绝时的例外（[源码说明](https://github.com/yetone/magpie/blob/main/internal/provider/group.go)）。不会让断开的网络自动恢复、也不能保证已过期的服务器端缓存仍然命中。需要“网络异常才固定、真实账号失败才自动切号”的策略，仍需核心级故障分类扩展。

## 网络故障诊断（v0.2.2，实验性，只读）

新增 `affinity-guard.gateway.mjs`，通过 Magpie Gateway Middleware 的 `onUsage(row, options)` 观察用量记录中可用的 HTTP 状态和错误类型，把 502/503/504、EOF、超时、连接重置等标记为 **疑似传输/上游问题**；401/403、429、额度耗尽等分别归类。日志以 `[affinity-guard] diagnostic only:` 开头，默认每个 provider/model/错误类别每分钟首次及每 10 次输出一次，避免持续刷屏，不记录原始错误文本、会话、提示词和账号密钥。

**重要：这是诊断阶段，并非已经实现账号亲和保护。** Magpie 当前公开的 Gateway Middleware `onAccount` 只能跳过候选账号，`strategies` 只能排序；`onUsage` 在请求完成后异步收到脱敏统计记录，无法获取 session id 或阻止已有的账号失败熔断与故障转移。因此本插件**不会阻止切换账号、不会保留/恢复 Session Affinity 映射，也不能保证缓存命中**。根治需要 Magpie 核心额外开放失败策略接口，或另行维护上游源码补丁；见 [亲和保护核心改造设计](AFFINITY_GUARD_CORE.md)。

此插件仍保留原有版本同步和网页功能。安装更新后，在 Magpie 插件列表检查此插件是否显示 middleware 已加载，并确认上游内置的 middleware 插件已启用；失败日志可通过 `docker logs` 检查。如需关闭诊断，在插件选项中设置 `affinityDiagnostics: false`（不会影响版本同步）。`affinityNetworkOnly: true` 可只输出疑似传输异常。默认配置为 `affinityLogWindowMs: 60000`、`affinityLogEvery: 10`。插件 `magpie.options` 值是安装编辑器示例，实际生效值取决于 Magpie 的 plugins.json。

需要最新版 Magpie Gateway Middleware / onUsage 接口；旧版（如文中历史验证使用的 v0.1.4348）可能不支持。此功能尚未进行真实 VPN 断线场景的 Magpie 集成验证。

## Changelog

- 0.2.2: Add read-only gateway transport failure diagnostics and core-change design. **Does not modify account failover.**

- 0.2.1: Live status page, manual sync, timestamps and loopback-only status service.

- 0.2.0: Replace CLI downloads with client-version metadata synchronization; add cache protection and offline tests.
- 0.1.x: Original CLI download implementation, now superseded.

## v0.2.3 动态 Strict 实验功能（默认关闭）

仅适合两个启用的 Codex 账号、单会话实验。设置插件选项 `dynamicAffinity: true` 和实际本地管理地址 `affinityAdminURL: http://127.0.0.1:3425`，在插件宿主环境设置 `MAGPIE_AFFINITY_ADMIN_KEY`（有管理权限的 gateway key，不要提交到仓库）。使用官方 /v1/magpie/admin API。每 15 秒检查一次，默认严格；只有当前登录账号的两分钟内额度快照明确达到 100%，且另一个账号有额度，才临时切换为 session 模式约 5 秒，然后恢复 strict。每个耗尽窗口只尝试一次。未知、过期、延迟或错误额度不触发解除。不会主动发送模型请求或重放请求。

**限制：** 登录账号不等于每个会话绑定的账号；无法确认迁移成功，窗口内所有会话均可能切换；网络可能在窗口中断开；宿主退出或管理接口故障可能使 session 模式残留。关闭插件后请手动检查并恢复 Strict。仅在明确接受这些风险后启用。未在真实 Magpie 环境验证，不是完整的条件式 Strict。不会修改登录自动切换设置。插件启动后会接管 Codex 供应商的亲和设置，不适用于路由组。管理密钥只从环境读取，不记录、不写入配置。官方 API 说明：https://github.com/yetone/magpie/blob/main/docs/reference.md
