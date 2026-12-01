# Codex Version Sync 0.1.2 (实验版 / Experimental)

仅面向 Linux Docker x64/arm64。会从 OpenAI 官方 GitHub Releases 下载实际 Codex CLI 二进制，验证 GitHub SHA-256（失败时切换官方 npm Registry 并验证 SHA-512）、版本，再放入 ~/.local/share/magpie-codex-version-sync/codex，并建立 ~/.local/bin/codex 符号链接。不会写 auth.json、models_cache.json 或 Magpie 内部配置。首次启用会自动下载并执行官方二进制的 --version，请确认信任该来源。无需 Node/npm，使用 Magpie 自己的 Bun；需要容器有 tar、网络和 HOME 写权限。每 6 小时检查一次仅在 Bun 插件宿主存活时生效，宿主按需启动；打开插件页面可尝试唤醒宿主。不是独立守护进程。

## 安装

在宿主机执行（假设容器名 magpie，/config 已持久化）：

```bash
git clone https://github.com/Astrawang/magpie-codex-version-sync.git codex-version-sync
docker exec magpie sh -c 'echo "$HOME"; command -v tar; ls -ld /config'
docker cp codex-version-sync magpie:/config/codex-version-sync
docker exec magpie magpie plugin add /config/codex-version-sync
```

也可在 Magpie 网页的添加插件中填写 /config/codex-version-sync（容器内路径）。启用后打开插件页面。观察：

```bash
docker logs --tail 100 magpie 2>&1 | grep codex-sync
docker exec magpie sh -c '"$HOME/.local/bin/codex" --version'
```

若成功，等 10 分钟（或自行选择重启容器），再刷新 Codex 供应商模型。账号权限和协议兼容仍由服务端决定。若没有 SHA-256、资产名变化、网络失败或已有非本插件的同名文件，插件不会更新。异常杀死宿主可能留下 sync.lock；确认没有同步进程后才删除该空目录，再重新启用插件。若另一个 Codex 在 PATH 更靠前，Magpie 可能仍选它。

## 卸载

先在网页关闭/删除插件，确认没有同步运行。检查 readlink "$HOME/.local/bin/codex" 是否确实指向 $HOME/.local/share/magpie-codex-version-sync/codex，仅当匹配时删除该链接，再删除插件自己的 share 目录；不删除其他 Codex 文件。也可以保留二进制并仅停用插件。

## 验证范围

本版本按 Magpie v0.1.4348 的源码和插件文档编写，未在真实 Magpie/Bun 容器或线上 GitHub 下载流程中集成测试。安装命令和插件加载方式仍待实际验证。页面仅提供说明，不提供实时状态；日志是状态来源。自动刷新供应商目录尚未实现。

## English

Experimental plugin for Linux Docker (x64/arm64). Downloads the actual official Codex CLI from OpenAI's GitHub releases, verifies the archive SHA-256 digest and executable version; if the GitHub source fails, falls back to the official npm registry with SHA-512 verification, and manages a private binary and symlink under HOME. It does not modify account credentials, model caches or Magpie configuration. Requires network access, tar and a writable HOME. No separate Node.js/npm installation required. A six-hour timer runs only while the Bun plugin host is alive.

Use the installation commands above, enable the plugin, open its page and check the logs. After a successful sync, allow Magpie's version cache to expire before refreshing the provider model list. Model availability depends on account entitlement and protocol compatibility. Existing unmanaged Codex executables are not overwritten. If the digest is absent or download fails, the previous managed version is retained.

To uninstall, disable the plugin first and ensure no synchronization is running. Remove the ~/.local/bin/codex symlink only if it points to the plugin-managed binary, then remove the plugin's own share directory.

**Testing status:** Not integration-tested in Magpie Docker or with live release downloads. Plugin loading and installation commands are provisional. No automatic provider refresh, live status UI or guaranteed always-on scheduling.

## 更新 / Upgrade

已安装的用户：在宿主机原克隆目录执行 `git pull --ff-only`，再将更新后的 `index.mjs`、`package.json`、`page.html`、`README.md` 复制到原容器插件目录。在网页重新加载插件；如果宿主仍运行旧代码，可重启容器。实际加载位置取决于 Magpie 的安装方式。日志会区分 GitHub 与 npm 失败，以及 GitHub 剩余限额（若返回）。npm 备用流程未经过实际容器下载测试。

## Troubleshooting / 排查

v0.1.2 logs module loaded, plugin hook invoked, sync started, lock state, request and response, download completion and version verification. If no v0.1.2 module loaded log appears, check the installed package path/version and whether the host has started. A lock-exists log is not proof of a stale lock; do not delete it while a sync may be running. Metadata requests time out after 20 seconds; downloads after 180 seconds. The diagnostic changes are not integration-tested.

## Changelog

- 0.1.2: Startup and per-stage diagnostics, lock visibility and shorter metadata request timeout.

- 0.1.1: Official npm registry fallback, SHA-512 verification, endpoint-aware HTTP errors and bounded archive downloads.

- 0.1.0: Initial experimental source version; stable-release discovery, architecture selection, archive digest validation, executable version validation, managed symlink and periodic sync while the plugin host is alive.
