# 工厂模型 · Paseo Factory Models

Paseo 侧栏插件，集中选择软件工厂的 Flash、Pro 和交叉验证模型。候选项跟随 Paseo 的提供方、模型显示偏好和当前思考强度。

## 安装

需要 Paseo 0.23.1 或更高版本、Node.js 22+、Python 3.10+ 和 Git。完整交付需要已登录的 GitHub CLI 和已配置的 Paseo 提供方。

安装时优先使用守护进程主机上已有的 `~/code/software-factory` 和 `~/code/code-swarm-review`。缺少时用 Git 临时克隆 [Software Factory](https://github.com/we-happy-do/software-factory) 和 [Code Swarm Review](https://github.com/we-happy-do/code-swarm-review) 的公开源码，无需预先安装两个 CLI。

```sh
paseo plugin install git:we-happy-do/paseo-factory-models
```

插件构建时从源码生成仅供本机使用的运行包。Skills 优先使用本机 Home Repo 的共享版本，缺少时使用对应工具仓库的版本。构建不会把技能写入全局目录。请只在可信主机上安装。

构建 [Superpowers](https://github.com/obra/superpowers) 时，可用 `PFM_SUPERPOWERS` 指定专用源码仓或其 `skills/` 目录。默认从 `~/.agents/skills/` 读取已知的 15 个套件技能，避免打包其他个人技能。缺项时临时浅克隆上游仓库，收集全部技能。安装时直接使用离线快照。

## 使用

打开侧栏的「工厂模型」，或在命令中心搜索同名入口。

1. 在「主机命令行工具」点击「安装」，为本机补齐命令。已有命令和配置保留。
2. 在「Skills 安装范围」默认勾选「同时安装 Superpowers 技能套件」。使用 MattSkills 等其他体系时可取消勾选，安装和卸载都只处理 5 个工厂和 CSR 技能。勾选一个或多个项目，或单独勾选「全局安装」，再点击「安装」。打开页面时按实际安装情况显示，已装齐为对勾，部分安装为横线，未安装为空。灰色勾选项由外部管理。项目写入各自的 `.agents/skills/`，全局写入 `~/.agents/skills/`。
3. 选择三档模型后保存，执行 `software-factory doctor` 核对。目标项目无需手工写入全局 `repos.json`，在仓库根目录放 `.factory/repo.json` 即可直接交付。
4. 要移除本插件安装的内容，先选择是否包含 Superpowers，再取消勾选目标项目或全局范围并确认卸载。完整的本地副本和目录软链接计入已装，由外部管理。仅删除带插件标记且文件清单、内容和执行位未变的技能目录。CLI 装齐后同一个按钮切换为「卸载」，6 秒内再次点击确认。已有同名文件、软链接、修改过的技能和配置均保留。

## 本地开发

```sh
npm ci
npm run bundle
npm run typecheck
npm test
paseo plugin install .
```

本地运行包可能含有个人定制的 Skills。请勿公开生成的 server/cli.json、server/skills.json 或 npm pack 产物。详见 [使用说明](OVERVIEW.md)。
