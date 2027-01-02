# 软件工厂

从侧栏或命令中心打开「软件工厂」，选择 Flash、Pro 和交叉验证，点保存。也可通过插件设置打开。

选项来自 Paseo 当前可用的提供方（含 Pi），遵循各提供方的模型显示设置，并按各档当前思考强度筛选。修改显示设置后点「刷新」。保存更新守护进程所在机器的 `~/.config/software-factory/repos.json` 中的默认模型和白板主题。手动保存的备份为同目录的 `repos.json.before-plugin`（保留上一次）。不会重启会话。

「手绘白板」中的「白板主题」可选跟随客户端、深色（深炭灰）或浅色（暖白），与默认模型一起保存、刷新。仅影响新画的白板图，历史图片保持原样。首次创建配置时默认跟随，侧栏会自动同步客户端明暗。旧配置沿用原主题，未设置时固定为深色。

## 主机 CLI 和 Skills

安装插件本身不会写入任何技能目录。在「主机命令行工具」手动安装 software-factory 和 code-swarm-review 到 ~/.local/bin。需要 Python 3.10+、Linux 或 macOS 和 Paseo 管理权限。默认使用 ~/.local/share/paseo-software-factory 下的独立离线运行时，不隐式依赖 ~/code/ 或本机源码仓，并保留已有外部命令。如需本地二次开发，可在 `~/.config/software-factory/repos.json` 中显式配置 `defaults.factory.home` 与 `defaults.csr.home`（支持 `~/` 与绝对路径，可单独配置其中一个启用混合模式）：

```json
{
  "version": 1,
  "defaults": {
    "factory": { "home": "~/workspaces/software-factory" },
    "csr": { "home": "/path/to/code-swarm-review" }
  }
}
```

显式配置本地源码路径后启用开发直连模式：安装不解压离线快照，直接将包装脚本指向该本地目录（改代码立即生效），且「软件工厂」套件的对应技能优先从本地仓 `skills/<name>/` 读取并替换正确的工厂路径；路径无效时直接报错并保留现场；切换离线与本地模式或更换本地源码目录前，请先按原配置卸载已安装的 CLI 再修改 `repos.json` 重新安装；卸载时仅删除受管包装脚本，绝不删除本地源码目录。首次安装只在缺少配置时创建初始 repos.json（仅存放三档模型等全局默认项），目标项目可通过各自的 .factory/repo.json 免全局登记运行。正式交付还需要 Git、已认证的 gh、Paseo 提供方和项目依赖。用 software-factory doctor 检查。

「Skills 安装范围」默认打开「软件工厂」页签，包含 factory-deliver、factory-simplify、factory-retro、factory-whiteboard（手绘白板图）、csr-swarm-review、csr-pr-comment-resolver 和两份审查参考文档。「Superpowers」页签提供头脑风暴、测试驱动开发、调试和验证等通用技能。查看状态、安装和卸载都只针对当前页签。切换页签会清空待操作范围并取消卸载确认，已有安装不受影响。

勾选一个或多个 Paseo 项目，或单独勾选「全局安装」，核对路径后点击「安装」。例如，先在「Superpowers」页签全局安装到 `~/.agents/skills/`，再到「软件工厂」页签选定项目，安装到各自的 `.agents/skills/`。不会自动写入其他项目或独立 worktree。新会话加载已安装的技能。

对勾表示装齐，横线表示部分安装，灰色勾选项由外部管理。已有同名目录和软链接不会被覆盖，完整的本地副本和符合条件的目录软链接计入已装。

卸载时切到对应套件页签，取消勾选已安装的项目或全局范围并确认卸载。只移除带插件标记且未修改的技能目录。新增或删除文件、修改内容或更改脚本执行位都会保留整个技能。

CLI 装齐后原按钮切换为「卸载」，6 秒内再次点击确认。卸载 CLI 会影响主机上的所有项目，保留配置、源码仓、外部命令和修改过的运行时。卸载 Paseo 插件前可以先在此页卸载相应内容。

本地开发用 npm run bundle 按 `PFM_FACTORY`/`PFM_CSR` → `repos.json`（`defaults.factory.home` / `defaults.csr.home`）→ `~/code/<name>` → 公开仓浅克隆的优先级刷新快照。本机定制的离线包请勿直接发布。
