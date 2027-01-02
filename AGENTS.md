# AGENTS.md

本仓是 Paseo 侧栏插件 **软件工厂（`paseo-software-factory`）**，负责配置 `software-factory` 的三档模型，以及在守护进程主机上安装/卸载离线版 `software-factory` / `code-swarm-review` CLI 与共享 Skills。

## 开发与校验

- **默认中文沟通**。
- **安装依赖与刷新本地快照**：`npm ci && npm run bundle`
- **统一校验入口**：`npm run check`（等价于 `npm run typecheck && npm test`）
- **本地安装验证**：`paseo plugin install .`

## 红线约束

- **严禁提交生成快照与敏感文件**：`server/cli.json`、`server/skills.json`、`dist/`、`*.tgz`、`.env*`、`.config.json`、`*.pem`、`*.key` 均由 `.gitignore` 屏蔽，严禁强制提交或公开发布含本机定制内容的快照。
- **前后端边界**：`client/` 与 `index.client.tsx` 仅使用 React / React Native / `@getpaseo/plugin/client*` 与 `shared/`，不得导入 `server/` 或 Node 内置模块；`shared/` 保持纯契约定义。
- **离线优先与显式本地直连**：未配置本地路径时，`server/install.ts` 默认使用 `~/.local/share/paseo-software-factory/` 下的独立离线运行时，严禁隐式绑定 `~/code/` 开发目录；仅在 `~/.config/software-factory/repos.json` 显式配置 `defaults.factory.home` / `defaults.csr.home` 本地源码路径时启用开发直连模式，校验失败不得破坏现场，且卸载永不删除用户的本地源码目录。
- **PR 与主干纪律**：在特性分支开发，PR 标题遵循约定式提交格式（`<type>(<scope>): <summary>`），通过 CI 后仅允许 Squash 合并。
