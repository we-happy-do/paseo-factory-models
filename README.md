# 软件工厂 · paseo-software-factory

Paseo 侧栏插件，集中选择软件工厂的 Flash、Pro 和交叉验证模型。候选项跟随 Paseo 的提供方、模型显示偏好和当前思考强度。

## 安装

需要 Paseo 0.23.1 或更高版本、Node.js 22+、Python 3.10+ 和 Git。完整交付需要已登录的 GitHub CLI 和已配置的 Paseo 提供方。

安装与刷新离线快照时，按以下优先级定位 [Software Factory](https://github.com/we-happy-do/software-factory) 和 [Code Swarm Review](https://github.com/we-happy-do/code-swarm-review) 源码：

1. 显式环境变量 `PFM_FACTORY` / `PFM_CSR`
2. 本机 `~/.config/software-factory/repos.json` 中的 `defaults.factory.home` / `defaults.csr.home`（需为本地 Git 仓库）
3. 同级目录 `~/code/software-factory` 与 `~/code/code-swarm-review`（存在 `.git`）
4. 临时浅克隆公开 GitHub 仓库 `we-happy-do/<name>`，无需预先安装两个 CLI。

```sh
paseo plugin install git:we-happy-do/paseo-software-factory
```

插件构建时从上述源码仓（优先其 `skills/<name>/`，缺失时回退到本机 Home Repo 共享目录）生成仅供本机使用的运行包。构建不会把技能写入全局目录。请只在可信主机上安装。

构建 [Superpowers](https://github.com/obra/superpowers) 时，可用 `PFM_SUPERPOWERS` 指定专用源码仓或其 `skills/` 目录。默认从 `~/.agents/skills/` 读取已知的 15 个套件技能，避免打包其他个人技能。缺项时临时浅克隆上游仓库，收集全部技能。安装时直接使用离线快照。

## 使用

打开侧栏的「软件工厂」，或在命令中心搜索同名入口。界面分为「默认配置」、「合入后收尾」和「工具与技能」三大区块：

1. **默认配置**：集中设置 Flash、Pro、交叉验证三档模型和「手绘白板」主题，并通过底部的「应用到所有仓库 / 保存」与「重新加载 / 刷新」统一保存或重新读取。执行 `software-factory doctor` 可核对生效结果。目标项目无需手工写入全局 `repos.json`，在仓库根目录放 `.factory/repo.json` 即可直接交付。

   「手绘白板」提供「跟随客户端」「深色（深炭灰）」「浅色（暖白）」三档。仅影响新画的白板图，历史图片保持原样。首次创建配置时默认跟随，客户端未提供明暗时默认深色。旧配置保留原主题，未设置时固定为深色。

   跟随开启后，侧栏会把客户端明暗同步到守护进程主机的 `defaults.whiteboard.theme`（`dark` 或 `light`）。跟随开关单独保存在 `follow_client`。静默同步不会覆盖手动保存的备份。

2. **合入后收尾**：支持可视化管理 PR 合入后的收尾命令（`post_merge_commands`），可按「全局默认」或具体仓库 / Paseo 项目分别配置：
   - **配置范围**：下拉选择「全局默认」或已登记仓库与 Paseo 项目合并去重后的列表；已单独配置的仓库会标注提示。
   - **多行编辑**：每行一条命令，PR 合入后由 `software-factory` 在对应仓库主目录按顺序执行（保存时自动转换为 `repos.json` 的 `string[][]` 契约，支持 `&&`、`~`、管道与环境变量）。
   - **继承与安全保存**：单仓留空保存即清除单仓覆盖并回退继承全局默认；未登记的 Paseo 项目保存非空命令时会自动在 `~/.config/software-factory/repos.json` 中补建条目，绝不修改目标业务仓库文件。保存前自动原子写入并备份为 `repos.json.before-plugin`（含版本冲突检测）。

3. **工具与技能**：顶部提供统一的「更新 / 检查更新」入口，下方依次为「主机命令行工具」与「Skills 安装范围」：
   - **统一更新**：插件在安装受管 CLI 离线运行时与 Skills 时会记录受管内容指纹。当插件升级带来新版快照、本地开发仓更新了 Skills，或 CLI 的离线/本地直连配置发生切换时，未改动过的受管项会标记为「可更新」。点击「更新」会逐项提交更新（每个 CLI 与技能目录各自原子替换，若某一项失败将继续执行其余项，已成功的更新会保留不会整体回滚）；外部命令、用户手动修改过的技能目录、`repos.json` 以及本地源码目录均安全保留，绝不覆盖或删除。
   - **主机命令行工具**：点击「安装」为本机补齐 `software-factory` 与 `code-swarm-review`（已有命令和配置保留），同时展示当前为离线快照还是本地源码直连模式。装齐后同一个按钮切换为「卸载」，6 秒内再次点击确认。
   - **Skills 安装范围**：选择「软件工厂」（默认，含 6 个工厂和 CSR 技能，包括手绘白板图 `factory-whiteboard`）或「Superpowers」。每个页签只显示和操作当前套件。勾选一个或多个项目，或单独勾选「全局安装」，再点击「安装」。切换页签会清空待操作范围和卸载确认，已安装的技能不受影响。对勾表示装齐，横线表示部分安装，空框表示未安装，灰色勾选项由外部管理，含旧版受管技能的行会标注「可更新」。
   - **安全卸载**：要移除本插件安装的内容，先切到要卸载的套件页签，再取消勾选目标项目或全局范围并确认卸载。完整的本地副本和目录软链接计入已装，由外部管理。仅删除带插件标记且文件清单、内容和执行位未变的技能目录。已有同名文件、软链接、修改过的技能和配置均保留。

## 本地源码开发直连（可选）

未配置本地路径（或配置指向 `~/.local/share/paseo-software-factory/<name>`）时，主机 CLI 默认使用 `~/.local/share/paseo-software-factory/` 下的独立离线快照，绝不隐式绑定 `~/code/`。

如需在本地二次开发 `software-factory` 或 `code-swarm-review` 并让改动立即生效，可在守护进程主机的 `~/.config/software-factory/repos.json` 中显式配置 `defaults.factory.home` 和/或 `defaults.csr.home`（支持 `~/` 与绝对路径，也可仅配置其一以启用混合模式）：

```json
{
  "version": 1,
  "defaults": {
    "factory": {
      "home": "~/workspaces/software-factory"
    },
    "csr": {
      "home": "/path/to/code-swarm-review"
    }
  }
}
```

- **开发直连模式**：安装时校验目标目录存在有效入口（`factory/cli.py` 或 `core/cli.py`），不解压离线快照，直接生成指向本地源码的 `~/.local/bin/<name>` 包装脚本；安装/校验「软件工厂」核心 Skills 时优先从对应本地仓库的 `skills/<name>/` 读取最新 Markdown 并替换正确的工厂路径。
- **模式切换**：在离线快照与本地直连之间切换，或更换本地源码目录后，受管 CLI 会被识别为「可更新」，在「工具与技能」顶部点击「更新」即可原子切换包装脚本（若使用「安装」按钮则会保留旧脚本并提示先卸载再切换）。
- **安全边界**：路径无效时明确报错且不修改或删除任何已有命令与源码目录；卸载 CLI 时仅删除受管包装脚本，**绝不触碰或删除本地源码目录**。

## 本地开发

```sh
npm ci
npm run bundle
npm run typecheck
npm test
paseo plugin install .
```

本地运行包可能含有个人定制的 Skills。请勿公开生成的 server/cli.json、server/skills.json 或 npm pack 产物。详见 [使用说明](OVERVIEW.md)。
