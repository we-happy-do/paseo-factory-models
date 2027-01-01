# 工厂模型

从侧栏或命令中心打开「工厂模型」，选择 Flash、Pro 和交叉验证，点保存。也可通过插件设置打开。

选项来自 Paseo 当前可用的提供方（含 Pi），遵循各提供方的模型显示设置，并按各档当前思考强度筛选。修改显示设置后点「刷新」。保存更新守护进程所在机器的 `~/.config/software-factory/repos.json`，仅更换所选档位的 provider 与 model。备份为同目录的 `repos.json.before-plugin`（保留上一次）。不会重启会话。

## 主机 CLI 和 Skills

安装插件本身不会写入任何技能目录。在「主机命令行工具」手动安装 software-factory 和 code-swarm-review 到 ~/.local/bin。需要 Python 3.10+、Linux 或 macOS 和 Paseo 管理权限。复用已有命令和 ~/code 下的源码仓；缺少源码时使用 ~/.local/share/paseo-factory-models 下的离线运行时。首次安装只在缺少配置时创建空白 repos.json，请登记项目并选择模型。正式交付还需要 Git、已认证的 gh、Paseo 提供方和项目依赖。用 software-factory doctor 检查。

在「Skills 安装范围」勾选一个或多个 Paseo 项目，或勾选「全局安装」，核对路径后点击「安装」。对勾表示装齐，横线表示部分安装，灰色表示外部管理。全局与项目的待操作范围互斥，已有安装状态各自保留。在勾选项目的 .agents/skills/ 或全局 ~/.agents/skills/ 补齐 factory-deliver、factory-simplify、factory-retro、csr-swarm-review、csr-pr-comment-resolver 和两份审查参考文档。不会自动安装到全局、其他项目或独立 worktree。已有同名目录和软链接不覆盖。新会话加载。

取消勾选后确认卸载。卸载所选技能只移除带插件标记且内容未修改的文件，保留其他文件。CLI 装齐后原按钮切换为「卸载」，6 秒内再次点击确认。卸载 CLI 会影响主机上的所有项目，保留配置、源码仓、外部命令和修改过的运行时。卸载 Paseo 插件前可以先在此页卸载相应内容。

本地开发用 npm run bundle 从同级源码仓与 Home Repo 刷新快照。首次构建缺少本地仓时从 we-happy-do 的公开仓下载源码。本机定制的离线包请勿直接发布。
