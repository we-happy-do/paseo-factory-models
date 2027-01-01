# 插件支持可选 Superpowers 套件一键安装与卸载

## 1. 背景与目标

`paseo-factory-models` 当前仅打包并安装 5 个工厂/CSR 自有技能（`factory-deliver`、`factory-simplify`、`factory-retro`、`csr-swarm-review`、`csr-pr-comment-resolver`）。在全新主机上独立使用软件工厂时，后台阶段与前台 `using-superpowers` 所依赖的 Superpowers 技能并未随插件安装。

本需求在插件的「Skills 安装范围」界面增加一个**默认勾选的 Superpowers 套件复选框**，让用户一键安装 Skills 时顺便配齐完整上游 Superpowers 套件；同时完全尊重已有本地安装，并允许不想安装 Superpowers（如使用 MattSkills）的用户取消勾选。

## 2. 最小改动面与技术设计

1. **构建打包（`scripts/build.mjs`、`scripts/bundle-skills.mjs`）**
   - 构建时增加 Superpowers 源码定位：优先读取本机 `~/.agents/skills/`（若包含 `using-superpowers/SKILL.md`）或 `PFM_SUPERPOWERS`；缺失时使用 `git clone --depth=1 https://github.com/obra/superpowers.git` 临时克隆上游公开仓并读取其 `skills/` 目录（保留许可证文件或来源元信息）。
   - 在 `server/skills.json` 中区分两个技能分组：
     - `core`：原有 5 个工厂/CSR 自有技能（始终随插件打包，校验仅含 Markdown 文件的既有约束保持不变）；
     - `superpowers`：上游完整 Superpowers 套件（每个技能目录内递归收集文本文件，记录相对路径、内容与是否可执行标志 `executable`，跳过 `.git`、`node_modules` 与非 UTF-8 二进制文件）。
   - 保持 `.gitignore` 规则，不提交生成的 `server/skills.json`。

2. **共享 RPC 契约（`shared/skills.ts`）**
   - `skillsRpc` 输入新增可选布尔字段 `includeSuperpowers`（默认 `true` 或由前端显式传入），兼容 `status` / `install` / `uninstall` 操作。
   - `skillsRpc` 输出保持现有字段结构（`installed`、`ready`、`missing`、`preserved`、`managed`），或按需补充 `superpowers` 分组状态（如 `superpowersInstalled` / `superpowersManaged` / `superpowersTotal`），便于前端准确展示复选框与项目安装态。

3. **服务端安装与卸载（`server/skills.ts`、`server/projects.ts`）**
   - `skills()` 根据 `includeSuperpowers` 决定本次操作的目标技能集合：
     - `install`：`includeSuperpowers=true` 时安装 `core + superpowers`；`false` 时仅安装 `core`。
     - `uninstall`：仅卸载当前选中集合中带有 `.paseo-factory-models` 标记且内容未被修改的技能目录；清理任意嵌套空子目录（如 `references/`、`scripts/`），不再硬编码仅清理 `references/`。
     - 保留文件可执行权限（如 `scripts/` 下的可执行脚本设为 `0o755`）。
   - **本地保护不变**：目标目录若已存在外部安装、软链接或用户修改过的 Superpowers 技能，一律识别为 `preserved`（完整本地副本仍计入 `installed`），严禁覆盖或删除。

4. **前端界面（`client/skills.tsx`）**
   - 在「Skills 安装范围」卡片中新增一个**默认勾选**的复选框：「同时安装 Superpowers 技能套件」（简短提示：含 `using-superpowers`、`brainstorming`、TDD/调试/验证等工程技能；已存在本地版本时不覆盖；使用其他技能体系时可取消勾选）。
   - 安装/卸载请求透传该复选框状态，项目行的对勾/横线/空框状态与按钮文案如实反映当前所选集合的安装情况。

5. **文档与测试（`README.md`、`OVERVIEW.md`、`tests/`）**
   - 更新 `README.md` 与 `OVERVIEW.md` 说明 Superpowers 复选框默认行为与本地保护机制。
   - 补充单元测试覆盖：`includeSuperpowers=true/false` 下的安装、卸载、嵌套子目录与可执行位恢复、已有本地 Superpowers 技能不被覆盖或误删。

## 3. 不做什么

- 不修改主机 CLI（`server/install.ts`）的安装逻辑或离线运行时路径。
- 不新增“按阶段映射第三方技能”的配置项或下拉预设。
- 不自动覆盖用户机器上已手动安装的 Superpowers 或其他技能目录。

## 4. 验收标准

- 单测验证 `includeSuperpowers=true` 时同时安装工厂/CSR 自有技能与 Superpowers 技能（含嵌套子目录与脚本可执行权限），卸载时仅清理插件受管且未修改的目录。
- 单测验证 `includeSuperpowers=false` 时仅安装/卸载 5 个工厂/CSR 自有技能，不触碰 Superpowers 目录。
- 单测验证目标目录已存在本地或软链接版 Superpowers 技能时，识别为已安装/外部管理，安装不覆盖、卸载不误删。
- 执行 `npm run check`（`typecheck` + `test`）与 `npm run bundle` 全量通过，且工作区无生成快照残留提交。
