import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  chmod,
  rm,
  readFile,
  writeFile,
  symlink,
  mkdir,
  lstat,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { skills, removeVerifiedManagedFiles } from "../server/skills";
import snapshot from "../server/skills.json";

const bundle = snapshot.core;
const superpowers = (
  root: string,
  action: "install" | "uninstall" | "status",
) => skills(root, action, undefined, "superpowers");

async function setup(t: import("node:test").TestContext) {
  const temp = await mkdtemp(join(tmpdir(), "paseo-software-factory-skills-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  return join(temp, "skills");
}

test("状态只读，离线安装全部六项，重复执行不改写", async (t) => {
  const root = await setup(t);
  assert.equal((await skills(root, "status")).missing.length, 6);
  await assert.rejects(lstat(root), { code: "ENOENT" });
  const installed = await skills(root, "install");
  assert.equal(installed.ready.length, 6);
  assert.ok(installed.managed.includes("factory-whiteboard"));
  for (const [name, files] of Object.entries(bundle)) {
    for (const [file, content] of Object.entries(files)) {
      assert.equal(await readFile(join(root, name, file), "utf8"), content);
    }
  }
  const ref = join(root, "csr-swarm-review/references/pass2-adversarial.md");
  const before = await lstat(ref);
  assert.deepEqual(await skills(root, "install"), installed);
  assert.equal((await lstat(ref)).ino, before.ino);
  await skills(root, "uninstall");
  await assert.rejects(lstat(join(root, "factory-whiteboard")), {
    code: "ENOENT",
  });
});

test("同名目录与链接保留，不覆盖用户文件", async (t) => {
  const root = await setup(t);
  const dir = join(root, "factory-deliver");
  await mkdir(dir, { recursive: true });
  const local = join(dir, "SKILL.md");
  await writeFile(local, "本地版本");
  await symlink(dir, join(root, "factory-retro"));
  const result = await skills(root, "install");
  assert.deepEqual(result.preserved.sort(), [
    "factory-deliver",
    "factory-retro",
  ]);
  assert.equal(result.ready.length, 4);
  assert.equal(await readFile(local, "utf8"), "本地版本");
});
import { projectSkills } from "../server/projects";
import { skillsRpc } from "../shared/skills";

test("按已登记项目隔离安装与卸载，保留外部和改动过的技能", async (t) => {
  const home = await setup(t);
  const a = join(home, "one"),
    b = join(home, "two");
  for (const dir of [a, b]) await mkdir(dir, { recursive: true });
  const api = {
    list: async () => ({
      projects: [a, b, home].map((path) => ({
        projectRootPath: path,
        projectId: path.split("/").pop(),
      })),
    }),
  } as unknown as Parameters<typeof projectSkills>[1];
  const run = (projectId: string, action: "status" | "install" | "uninstall") =>
    projectSkills(
      home,
      api,
      skillsRpc.input.parse({ projectId, action, suite: "core" }),
    );
  assert.equal(skillsRpc.input.safeParse({ action: "install" }).success, false);
  await assert.rejects(run("unknown", "install"));
  await assert.rejects(run("skills", "install"));
  const root = join(a, ".agents/skills");
  const external = join(root, "factory-retro");
  await mkdir(external, { recursive: true });
  const existing = join(external, "SKILL.md");
  await writeFile(existing, bundle["factory-retro"]["SKILL.md"]);
  assert.equal((await run("one", "install")).managed.length, 5);
  assert.equal((await run("two", "status")).missing.length, 6);
  await assert.rejects(lstat(join(home, ".agents")), { code: "ENOENT" });
  const user = join(root, "factory-whiteboard/SKILL.md");
  await writeFile(user, "keep");
  const result = await run("one", "uninstall");
  assert.equal(result.missing.length, 4);
  assert.ok(result.preserved.includes("factory-whiteboard"));
  assert.equal(await readFile(user, "utf8"), "keep");
  assert.equal(
    await readFile(existing, "utf8"),
    bundle["factory-retro"]["SKILL.md"],
  );
  await symlink(home, join(b, ".agents"));
  await assert.rejects(run("two", "install"), /链接/);
});

test("全局必须明确指定，不能与项目混用，读状态和项目操作不写全局", async (t) => {
  const home = await setup(t);
  await mkdir(home);
  const api = { list: async () => ({ projects: [] }) } as unknown as Parameters<
    typeof projectSkills
  >[1];
  for (const input of [
    {},
    { global: false },
    { global: true, projectId: "one" },
    { projectId: "" },
  ]) {
    assert.equal(
      skillsRpc.input.safeParse({ ...input, action: "install" }).success,
      false,
    );
  }
  const run = (action: "install" | "uninstall" | "status") =>
    projectSkills(
      home,
      api,
      skillsRpc.input.parse({
        global: true,
        action,
      }),
    );
  assert.equal((await run("status")).missing.length, 6);
  await assert.rejects(lstat(join(home, ".agents")), { code: "ENOENT" });
  assert.equal((await run("install")).managed.length, 6);
  assert.equal((await run("uninstall")).missing.length, 6);
});

test("已安装计数包含项目定制版本及仓内软链接，卸载仅移除插件副本", async (t) => {
  const project = await setup(t);
  const root = join(project, ".agents/skills");
  const name = "factory-deliver";
  const dir = join(root, name);
  const source = join(project, "skills/factory-retro");
  await mkdir(dir, { recursive: true });
  await mkdir(source, { recursive: true });
  await writeFile(
    join(dir, "SKILL.md"),
    bundle[name]["SKILL.md"] + "\n本地修订",
  );
  await writeFile(
    join(source, "SKILL.md"),
    bundle["factory-retro"]["SKILL.md"],
  );
  await symlink("../../skills/factory-retro", join(root, "factory-retro"));
  const before = await skills(root, "status");
  assert.equal(before.installed.length, 2);
  const after = await skills(root, "install");
  assert.equal(after.installed.length, 6);
  assert.equal(after.managed.length, 4);
  assert.equal((await skills(root, "status")).installed.length, 6);
  assert.equal((await skills(root, "uninstall")).installed.length, 2);
});

test("单独安装 Superpowers，保留脚本权限并卸载嵌套目录", async (t) => {
  const root = await setup(t);
  const result = await superpowers(root, "install");
  assert.ok(result.managed.includes("using-superpowers"));
  await assert.rejects(lstat(join(root, "factory-deliver")), {
    code: "ENOENT",
  });
  assert.deepEqual(result.managed, Object.keys(snapshot.superpowers));
  const script = join(root, "brainstorming/scripts/start-server.sh");
  assert.equal((await lstat(script)).mode & 0o777, 0o755);
  assert.equal(
    await readFile(script, "utf8"),
    snapshot.superpowers.brainstorming["scripts/start-server.sh"].content,
  );
  assert.deepEqual(
    (await superpowers(root, "uninstall")).missing,
    result.managed,
  );
  await assert.rejects(lstat(join(root, "brainstorming")), { code: "ENOENT" });
});

test("套件默认选软件工厂，拒绝未知套件和旧字段", () => {
  for (const scope of [{ global: true }, { projectId: "one" }]) {
    const input = { ...scope, action: "install" };
    assert.equal(skillsRpc.input.parse(input).suite, "core");
    for (const extra of [{ suite: "all" }, { includeSuperpowers: false }]) {
      assert.equal(
        skillsRpc.input.safeParse({ ...input, ...extra }).success,
        false,
      );
    }
  }
});

test("全局 Superpowers 和项目软件工厂独立查询、安装和卸载", async (t) => {
  const home = await setup(t);
  const projectRootPath = join(home, "one");
  await mkdir(projectRootPath, { recursive: true });
  const api = {
    list: async () => ({ projects: [{ projectId: "one", projectRootPath }] }),
  } as unknown as Parameters<typeof projectSkills>[1];
  const run = (
    scope: { global: true } | { projectId: string },
    suite: "core" | "superpowers",
    action: "install" | "uninstall" | "status",
  ) =>
    projectSkills(
      home,
      api,
      skillsRpc.input.parse({ ...scope, suite, action }),
    );
  const global = { global: true } as const;
  const project = { projectId: "one" };
  const names = Object.keys(snapshot.superpowers);
  assert.deepEqual(
    (await run(global, "superpowers", "install")).managed,
    names,
  );
  assert.equal((await run(project, "core", "install")).managed.length, 6);
  assert.equal((await run(global, "core", "status")).missing.length, 6);
  assert.deepEqual(
    (await run(project, "superpowers", "status")).missing,
    names,
  );
  assert.equal(
    (await run(global, "superpowers", "status")).total,
    names.length,
  );
  assert.deepEqual(
    (await run(global, "superpowers", "uninstall")).missing,
    names,
  );
  assert.equal((await run(project, "core", "status")).installed.length, 6);
  assert.equal((await run(project, "core", "uninstall")).missing.length, 6);
});

for (const suite of ["core", "superpowers"] as const) {
  test(`同目录卸载 ${suite} 不改动另一套技能`, async (t) => {
    const root = await setup(t);
    const other = suite === "core" ? "superpowers" : "core";
    const before = await skills(root, "install", undefined, other);
    const path = join(root, before.managed[0], "SKILL.md");
    const original = await lstat(path);
    await skills(root, "install", undefined, suite);
    const removed = await skills(root, "uninstall", undefined, suite);
    assert.deepEqual(removed.missing, Object.keys(snapshot[suite]));
    assert.deepEqual(await skills(root, "status", undefined, other), before);
    assert.equal((await lstat(path)).ino, original.ino);
  });
}

test("外部 Superpowers 本地副本及任意位置的目录链接计入已装，始终保留", async (t) => {
  const root = await setup(t);
  const local = join(root, "using-superpowers");
  const link = join(root, "brainstorming");
  const source = join(root, "../external/brainstorming");
  await mkdir(local, { recursive: true });
  await mkdir(source, { recursive: true });
  for (const [path, file] of Object.entries(
    snapshot.superpowers["using-superpowers"],
  )) {
    const target = join(local, path);
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, file.content);
  }
  await writeFile(
    join(local, "SKILL.md"),
    "---\nname: using-superpowers\n---\nlocal",
  );
  await symlink(source, link);
  const initial = await superpowers(root, "status");
  assert.ok(initial.installed.includes("using-superpowers"));
  for (const [path, file] of Object.entries(
    snapshot.superpowers.brainstorming,
  )) {
    const target = join(source, path);
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, file.content);
  }
  for (const action of ["status", "install", "uninstall"] as const) {
    const result = await superpowers(root, action);
    for (const name of ["using-superpowers", "brainstorming"]) {
      assert.ok(result.installed.includes(name));
      assert.ok(result.preserved.includes(name));
      assert.ok(!result.managed.includes(name));
    }
  }
  assert.ok((await lstat(link)).isSymbolicLink());
  assert.match(await readFile(join(local, "SKILL.md"), "utf8"), /local$/);
});

test("新增文件、修改脚本权限或内容时保留整个技能", async (t) => {
  const root = await setup(t);
  await superpowers(root, "install");
  await skills(root, "install");
  const extra = join(root, "factory-deliver/local.txt");
  await writeFile(extra, "mine");
  assert.ok(
    (await skills(root, "status")).preserved.includes("factory-deliver"),
  );
  await chmod(join(root, "brainstorming/scripts/start-server.sh"), 0o744);
  await writeFile(join(root, "using-superpowers/SKILL.md"), "mine");
  const result = await superpowers(root, "uninstall");
  const core = await skills(root, "uninstall");
  assert.deepEqual(core.preserved, ["factory-deliver"]);
  assert.deepEqual(result.preserved.sort(), [
    "brainstorming",
    "using-superpowers",
  ]);
  for (const name of [...core.preserved, ...result.preserved])
    await lstat(join(root, name, ".paseo-software-factory"));
});

test("删除嵌套目录后仍能读取状态，卸载保留剩余文件", async (t) => {
  const root = await setup(t);
  await superpowers(root, "install");
  await rm(join(root, "brainstorming/scripts"), { recursive: true });
  for (const action of ["status", "uninstall"] as const) {
    const state = await superpowers(root, action);
    assert.ok(state.preserved.includes("brainstorming"));
    assert.ok(!state.installed.includes("brainstorming"));
    await lstat(join(root, "brainstorming/SKILL.md"));
  }
});

test("开发直连模式下核心 Skills 优先从本地仓 skills/ 读取并替换工厂路径", async (t) => {
  const home = await setup(t);
  await mkdir(home, { recursive: true });
  const project = join(home, "app");
  const localFactory = join(home, "repos/my-factory");
  const localCsr = join(home, "repos/my-csr");
  await mkdir(project, { recursive: true });
  await mkdir(join(localFactory, "factory"), { recursive: true });
  await writeFile(join(localFactory, "factory/cli.py"), "");
  await mkdir(join(localCsr, "core"), { recursive: true });
  await writeFile(join(localCsr, "core/cli.py"), "");

  // 本地 factory 仓定制 factory-deliver（含 ~/code/software-factory 占位符与忽略非 md 文件）
  await mkdir(join(localFactory, "skills/factory-deliver/refs"), {
    recursive: true,
  });
  await writeFile(
    join(localFactory, "skills/factory-deliver/SKILL.md"),
    "---\nname: factory-deliver\n---\n本地工厂路径：~/code/software-factory\n",
  );
  await writeFile(
    join(localFactory, "skills/factory-deliver/refs/guide.md"),
    "参考文档：~/code/software-factory/docs\n",
  );
  await writeFile(
    join(localFactory, "skills/factory-deliver/ignore.txt"),
    "not markdown",
  );

  // 本地 csr 仓定制 csr-swarm-review
  await mkdir(join(localCsr, "skills/csr-swarm-review/references"), {
    recursive: true,
  });
  await writeFile(
    join(localCsr, "skills/csr-swarm-review/SKILL.md"),
    "---\nname: csr-swarm-review\n---\n本地 CSR 技能，工厂：~/code/software-factory\n",
  );
  await writeFile(
    join(localCsr, "skills/csr-swarm-review/references/custom.md"),
    "本地审查细则\n",
  );

  // 写入 repos.json 配置两个本地仓
  await mkdir(join(home, ".config/software-factory"), { recursive: true });
  await writeFile(
    join(home, ".config/software-factory/repos.json"),
    JSON.stringify({
      version: 1,
      defaults: {
        factory: { home: "~/repos/my-factory" },
        csr: { home: localCsr },
      },
    }),
  );

  const api = {
    list: async () => ({
      projects: [{ projectId: "app", projectRootPath: project }],
    }),
  } as unknown as Parameters<typeof projectSkills>[1];

  const installed = await projectSkills(
    home,
    api,
    skillsRpc.input.parse({ projectId: "app", action: "install", suite: "core" }),
  );
  assert.equal(installed.managed.length, 6);

  const skillsDir = join(project, ".agents/skills");
  assert.equal(
    await readFile(join(skillsDir, "factory-deliver/SKILL.md"), "utf8"),
    "---\nname: factory-deliver\n---\n本地工厂路径：~/repos/my-factory\n",
  );
  assert.equal(
    await readFile(join(skillsDir, "factory-deliver/refs/guide.md"), "utf8"),
    "参考文档：~/repos/my-factory/docs\n",
  );
  await assert.rejects(lstat(join(skillsDir, "factory-deliver/ignore.txt")), {
    code: "ENOENT",
  });
  assert.equal(
    await readFile(join(skillsDir, "csr-swarm-review/SKILL.md"), "utf8"),
    "---\nname: csr-swarm-review\n---\n本地 CSR 技能，工厂：~/repos/my-factory\n",
  );
  assert.equal(
    await readFile(
      join(skillsDir, "csr-swarm-review/references/custom.md"),
      "utf8",
    ),
    "本地审查细则\n",
  );
  // 未在本地仓提供的技能回退到静态快照，且仍替换正确的本地工厂路径
  const retro = await readFile(
    join(skillsDir, "factory-retro/SKILL.md"),
    "utf8",
  );
  assert.equal(
    retro,
    bundle["factory-retro"]["SKILL.md"].replaceAll(
      "~/code/software-factory",
      "~/repos/my-factory",
    ),
  );
});

test("混合模式下仅本地仓技能实时读取，未配置工具沿用静态快照；无效本地路径仅阻断 core", async (t) => {
  const home = await setup(t);
  await mkdir(home, { recursive: true });
  const localFactory = join(home, "custom-sf");
  await mkdir(join(localFactory, "factory"), { recursive: true });
  await writeFile(join(localFactory, "factory/cli.py"), "");
  await mkdir(join(localFactory, "skills/factory-simplify"), {
    recursive: true,
  });
  await writeFile(
    join(localFactory, "skills/factory-simplify/SKILL.md"),
    "---\nname: factory-simplify\n---\n本地减法：~/code/software-factory\n",
  );

  await mkdir(join(home, ".config/software-factory"), { recursive: true });
  const cfgPath = join(home, ".config/software-factory/repos.json");
  await writeFile(
    cfgPath,
    JSON.stringify({
      version: 1,
      defaults: { factory: { home: localFactory } },
    }),
  );

  const api = { list: async () => ({ projects: [] }) } as unknown as Parameters<
    typeof projectSkills
  >[1];
  const installed = await projectSkills(
    home,
    api,
    skillsRpc.input.parse({ global: true, action: "install", suite: "core" }),
  );
  assert.equal(installed.managed.length, 6);
  const skillsDir = join(home, ".agents/skills");
  assert.equal(
    await readFile(join(skillsDir, "factory-simplify/SKILL.md"), "utf8"),
    `---\nname: factory-simplify\n---\n本地减法：${localFactory}\n`,
  );
  // csr 未配置本地路径，使用静态快照
  assert.equal(
    await readFile(join(skillsDir, "csr-swarm-review/SKILL.md"), "utf8"),
    bundle["csr-swarm-review"]["SKILL.md"].replaceAll(
      "~/code/software-factory",
      localFactory,
    ),
  );

  // 配置无效本地路径时 core 报错，superpowers 不受影响
  await writeFile(
    cfgPath,
    JSON.stringify({
      version: 1,
      defaults: { factory: { home: "~/missing-factory" } },
    }),
  );
  await assert.rejects(
    projectSkills(
      home,
      api,
      skillsRpc.input.parse({ global: true, action: "status", suite: "core" }),
    ),
    /software-factory.*不存在|无效/,
  );
  const sp = await projectSkills(
    home,
    api,
    skillsRpc.input.parse({
      global: true,
      action: "status",
      suite: "superpowers",
    }),
  );
  assert.ok(sp.total > 0);
});

test("本地仓技能入口 SKILL.md 为软链接时回退到静态快照而非漏装", async (t) => {
  const home = await setup(t);
  await mkdir(home, { recursive: true });
  const localFactory = join(home, "repos/symlink-sf");
  await mkdir(join(localFactory, "factory"), { recursive: true });
  await writeFile(join(localFactory, "factory/cli.py"), "");

  const linkedTarget = join(home, "external-skill.md");
  await writeFile(
    linkedTarget,
    "---\nname: factory-deliver\n---\n软链接目标内容\n",
  );
  await mkdir(join(localFactory, "skills/factory-deliver/refs"), {
    recursive: true,
  });
  await symlink(
    linkedTarget,
    join(localFactory, "skills/factory-deliver/SKILL.md"),
  );
  await writeFile(
    join(localFactory, "skills/factory-deliver/refs/extra.md"),
    "附属文档\n",
  );

  await mkdir(join(home, ".config/software-factory"), { recursive: true });
  await writeFile(
    join(home, ".config/software-factory/repos.json"),
    JSON.stringify({
      version: 1,
      defaults: { factory: { home: localFactory } },
    }),
  );

  const api = { list: async () => ({ projects: [] }) } as unknown as Parameters<
    typeof projectSkills
  >[1];
  const installed = await projectSkills(
    home,
    api,
    skillsRpc.input.parse({ global: true, action: "install", suite: "core" }),
  );
  assert.ok(installed.ready.includes("factory-deliver"));
  const installedSkill = await readFile(
    join(home, ".agents/skills/factory-deliver/SKILL.md"),
    "utf8",
  );
  assert.equal(
    installedSkill,
    bundle["factory-deliver"]["SKILL.md"].replaceAll(
      "~/code/software-factory",
      localFactory,
    ),
  );
});

test("旧版受管 Skills 被识别为 outdated，执行 update 后原子升级为 ready", async (t) => {
  const root = await setup(t);
  // 先用旧工厂路径安装，模拟旧版受管技能
  const initial = await skills(root, "install", "~/old/software-factory");
  assert.equal(initial.ready.length, 6);
  assert.deepEqual(initial.outdated, []);

  // 检查标记文件为结构化 JSON，包含 name 与 hash
  const markerRaw = await readFile(
    join(root, "factory-deliver/.paseo-software-factory"),
    "utf8",
  );
  const markerJson = JSON.parse(markerRaw);
  assert.equal(markerJson.name, "factory-deliver");
  assert.equal(typeof markerJson.hash, "string");
  assert.ok(markerJson.hash.length >= 16);

  // 切换到新工厂路径后，含路径引用的技能内容变化，未改动过的受管技能应识别为 outdated
  const beforeUpdate = await skills(root, "status", "~/new/software-factory");
  assert.ok(beforeUpdate.outdated.length > 0);
  for (const name of beforeUpdate.outdated) {
    assert.ok(beforeUpdate.installed.includes(name));
    assert.ok(beforeUpdate.managed.includes(name));
    assert.ok(!beforeUpdate.preserved.includes(name));
    assert.ok(!beforeUpdate.ready.includes(name));
  }

  // 执行 update 仅原子更新 outdated 项，完成后全部变为 ready
  const updated = await skills(root, "update", "~/new/software-factory");
  assert.deepEqual(updated.outdated, []);
  assert.equal(updated.ready.length, 6);
  assert.equal(updated.managed.length, 6);
  assert.equal(updated.preserved.length, 0);

  // 再次 status 均为 ready
  const afterStatus = await skills(root, "status", "~/new/software-factory");
  assert.deepEqual(afterStatus.outdated, []);
  assert.equal(afterStatus.ready.length, 6);
});

test("用户自改受管 Skills 识别为 preserved，执行 update 绝不覆盖", async (t) => {
  const root = await setup(t);
  await skills(root, "install", "~/old/software-factory");
  await superpowers(root, "install");

  // 修改一个 core skill 的内容，修改一个 superpowers skill 的脚本权限，给另一个新增文件
  const deliverPath = join(root, "factory-deliver/SKILL.md");
  await writeFile(deliverPath, "---\nname: factory-deliver\n---\n用户自定义修改\n");
  const scriptPath = join(root, "brainstorming/scripts/start-server.sh");
  await chmod(scriptPath, 0o744);
  const extraFile = join(root, "factory-whiteboard/my-notes.md");
  await writeFile(extraFile, "个人笔记");

  const statusCore = await skills(root, "status", "~/new/software-factory");
  assert.ok(statusCore.preserved.includes("factory-deliver"));
  assert.ok(statusCore.preserved.includes("factory-whiteboard"));
  assert.ok(!statusCore.outdated.includes("factory-deliver"));
  assert.ok(!statusCore.outdated.includes("factory-whiteboard"));

  const updatedCore = await skills(root, "update", "~/new/software-factory");
  assert.ok(updatedCore.preserved.includes("factory-deliver"));
  assert.ok(updatedCore.preserved.includes("factory-whiteboard"));
  assert.equal(
    await readFile(deliverPath, "utf8"),
    "---\nname: factory-deliver\n---\n用户自定义修改\n",
  );
  assert.equal(await readFile(extraFile, "utf8"), "个人笔记");

  const updatedSp = await skills(root, "update", undefined, "superpowers");
  assert.ok(updatedSp.preserved.includes("brainstorming"));
  assert.equal((await lstat(scriptPath)).mode & 0o777, 0o744);
});

test("本地开发仓更新 Skill 内容后检测为 outdated 并支持通过 skillsRpc update 升级", async (t) => {
  const home = await setup(t);
  await mkdir(home, { recursive: true });
  const localFactory = join(home, "repos/dev-sf");
  await mkdir(join(localFactory, "factory"), { recursive: true });
  await writeFile(join(localFactory, "factory/cli.py"), "");
  await mkdir(join(localFactory, "skills/factory-deliver"), { recursive: true });
  const srcSkill = join(localFactory, "skills/factory-deliver/SKILL.md");
  await writeFile(srcSkill, "---\nname: factory-deliver\n---\n版本 v1\n");

  await mkdir(join(home, ".config/software-factory"), { recursive: true });
  await writeFile(
    join(home, ".config/software-factory/repos.json"),
    JSON.stringify({
      version: 1,
      defaults: { factory: { home: localFactory } },
    }),
  );

  const api = { list: async () => ({ projects: [] }) } as unknown as Parameters<
    typeof projectSkills
  >[1];

  const installed = await projectSkills(
    home,
    api,
    skillsRpc.input.parse({ global: true, action: "install", suite: "core" }),
  );
  assert.deepEqual(installed.outdated, []);
  assert.equal(installed.ready.length, 6);

  // 本地开发仓更新了 SKILL.md 内容
  await writeFile(srcSkill, "---\nname: factory-deliver\n---\n版本 v2\n");

  const status = await projectSkills(
    home,
    api,
    skillsRpc.input.parse({ global: true, action: "status", suite: "core" }),
  );
  assert.deepEqual(status.outdated, ["factory-deliver"]);
  assert.ok(status.installed.includes("factory-deliver"));
  assert.ok(status.managed.includes("factory-deliver"));

  const updated = await projectSkills(
    home,
    api,
    skillsRpc.input.parse({ global: true, action: "update", suite: "core" }),
  );
  assert.deepEqual(updated.outdated, []);
  assert.deepEqual(updated.updated, ["factory-deliver"]);
  assert.equal(updated.ready.length, 6);
  const secondUpdate = await projectSkills(
    home,
    api,
    skillsRpc.input.parse({ global: true, action: "update", suite: "core" }),
  );
  assert.deepEqual(secondUpdate.updated, []);
  assert.equal(
    await readFile(
      join(home, ".agents/skills/factory-deliver/SKILL.md"),
      "utf8",
    ),
    "---\nname: factory-deliver\n---\n版本 v2\n",
  );
});

test("损坏的技能 JSON 指纹（非 64 位十六进制）判定为 preserved 且卸载时保留", async (t) => {
  const root = await setup(t);
  await skills(root, "install");
  const markerPath = join(root, "factory-deliver/.paseo-software-factory");
  await writeFile(
    markerPath,
    JSON.stringify({ name: "factory-deliver", hash: "not-a-valid-sha256" }) +
      "\n",
  );

  const status = await skills(root, "status");
  assert.ok(status.preserved.includes("factory-deliver"));
  assert.ok(!status.ready.includes("factory-deliver"));
  assert.ok(!status.managed.includes("factory-deliver"));

  const uninstalled = await skills(root, "uninstall");
  assert.ok(uninstalled.preserved.includes("factory-deliver"));
  assert.ok(await readFile(join(root, "factory-deliver/SKILL.md"), "utf8"));
});

test("非递归移除隔离目录时保留未核验的新增文件并报告恢复路径", async (t) => {
  const root = await setup(t);
  const isolated = join(root, ".factory-uninstall-test");
  await mkdir(join(isolated, "refs"), { recursive: true });
  await writeFile(join(isolated, "SKILL.md"), "managed");
  await writeFile(join(isolated, "refs/guide.md"), "managed-ref");
  await writeFile(join(isolated, ".paseo-software-factory"), "marker");
  // 模拟并发写入的未核验新增文件
  await writeFile(join(isolated, "refs/concurrent-new.txt"), "precious-data");

  await assert.rejects(
    removeVerifiedManagedFiles(isolated, ["SKILL.md", "refs/guide.md"], ["refs"]),
    new RegExp(isolated.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
  // 并发新增文件必须完整保留
  assert.equal(
    await readFile(join(isolated, "refs/concurrent-new.txt"), "utf8"),
    "precious-data",
  );
});
