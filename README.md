# 工厂模型 · Paseo Factory Models

Paseo 侧栏插件，集中选择软件工厂的 Flash、Pro 和交叉验证模型。候选项跟随 Paseo 的提供方、模型显示偏好和当前思考强度。

## 安装

需要 Paseo 0.23.1 或更高版本、Node.js 22+、Python 3.10+ 和 Git。完整交付需要已登录的 GitHub CLI 和已配置的 Paseo 提供方。

安装时优先使用守护进程主机上已有的 `~/code/software-factory` 和 `~/code/code-swarm-review`。缺少时用 Git 临时克隆 [Software Factory](https://github.com/we-happy-do/software-factory) 和 [Code Swarm Review](https://github.com/we-happy-do/code-swarm-review) 的公开源码，无需预先安装两个 CLI。

```sh
paseo plugin install git:we-happy-do/paseo-factory-models
```

插件构建时从源码生成仅供本机使用的运行包。Skills 优先使用本机 Home Repo 的共享版本，缺少时使用对应工具仓库的版本。构建不会把技能写入全局目录。请只在可信主机上安装。

## 使用

打开侧栏的「工厂模型」，或在命令中心搜索同名入口。

1. 在「主机命令行工具」点击「安装 CLI」，为本机补齐命令。已有命令和配置保留。
2. 在「项目 Skills」选择项目，核对路径，点击「安装到项目」。目标仅为该项目的 `.agents/skills/`。没有默认选中的项目。
3. 选择三档模型后保存。首次使用需在 `~/.config/software-factory/repos.json` 登记仓库和校验命令，执行 `software-factory doctor` 核对。
4. 要移除本插件安装的内容，可分别确认卸载项目 Skills 或主机 CLI。已有同名文件、软链接、修改过的技能和配置均保留。

## 本地开发

```sh
npm ci
npm run bundle
npm run typecheck
npm test
paseo plugin install .
```

本地运行包可能含有个人定制的 Skills。请勿公开生成的 server/cli.json、server/skills.json 或 npm pack 产物。详见 [使用说明](OVERVIEW.md)。
