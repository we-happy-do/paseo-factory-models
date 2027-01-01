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
import { skills } from "../server/skills";
import snapshot from "../server/skills.json";

const bundle = snapshot.core;
const coreSkills = (root: string, action: "install" | "uninstall" | "status") =>
  skills(root, action, undefined, false);

async function setup(t: import("node:test").TestContext) {
  const temp = await mkdtemp(join(tmpdir(), "pfm-skills-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  return join(temp, "skills");
}

test("状态只读，离线安装全部五项，重复执行不改写", async (t) => {
  const root = await setup(t);
  assert.equal((await coreSkills(root, "status")).missing.length, 5);
  await assert.rejects(lstat(root), { code: "ENOENT" });
  const installed = await coreSkills(root, "install");
  assert.equal(installed.ready.length, 5);
  for (const [name, files] of Object.entries(bundle)) {
    for (const [file, content] of Object.entries(files)) {
      assert.equal(await readFile(join(root, name, file), "utf8"), content);
    }
  }
  const ref = join(root, "csr-swarm-review/references/pass2-adversarial.md");
  const before = await lstat(ref);
  assert.deepEqual(await coreSkills(root, "install"), installed);
  assert.equal((await lstat(ref)).ino, before.ino);
});

test("同名目录与链接保留，不覆盖用户文件", async (t) => {
  const root = await setup(t);
  const dir = join(root, "factory-deliver");
  await mkdir(dir, { recursive: true });
  const local = join(dir, "SKILL.md");
  await writeFile(local, "本地版本");
  await symlink(dir, join(root, "factory-retro"));
  const result = await coreSkills(root, "install");
  assert.deepEqual(result.preserved.sort(), [
    "factory-deliver",
    "factory-retro",
  ]);
  assert.equal(result.ready.length, 3);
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
      skillsRpc.input.parse({ projectId, action, includeSuperpowers: false }),
    );
  assert.equal(skillsRpc.input.safeParse({ action: "install" }).success, false);
  await assert.rejects(run("unknown", "install"));
  await assert.rejects(run("skills", "install"));
  const root = join(a, ".agents/skills");
  const external = join(root, "factory-retro");
  await mkdir(external, { recursive: true });
  const existing = join(external, "SKILL.md");
  await writeFile(existing, bundle["factory-retro"]["SKILL.md"]);
  assert.equal((await run("one", "install")).managed.length, 4);
  assert.equal((await run("two", "status")).missing.length, 5);
  await assert.rejects(lstat(join(home, ".agents")), { code: "ENOENT" });
  const user = join(root, "factory-simplify/SKILL.md");
  await writeFile(user, "keep");
  const result = await run("one", "uninstall");
  assert.equal(result.missing.length, 3);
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
        includeSuperpowers: false,
      }),
    );
  assert.equal((await run("status")).missing.length, 5);
  await assert.rejects(lstat(join(home, ".agents")), { code: "ENOENT" });
  assert.equal((await run("install")).managed.length, 5);
  assert.equal((await run("uninstall")).missing.length, 5);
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
  const before = await coreSkills(root, "status");
  assert.equal(before.installed.length, 2);
  const after = await coreSkills(root, "install");
  assert.equal(after.installed.length, 5);
  assert.equal(after.managed.length, 3);
  assert.equal((await coreSkills(root, "status")).installed.length, 5);
  assert.equal((await coreSkills(root, "uninstall")).installed.length, 2);
});

test("默认安装完整套件，保留脚本权限并卸载嵌套目录", async (t) => {
  const root = await setup(t);
  const result = await skills(root, "install");
  assert.ok(result.managed.includes("using-superpowers"));
  assert.ok(result.managed.includes("factory-deliver"));
  assert.equal(
    result.managed.length,
    5 + Object.keys(snapshot.superpowers).length,
  );
  const script = join(root, "brainstorming/scripts/start-server.sh");
  assert.equal((await lstat(script)).mode & 0o777, 0o755);
  assert.equal(
    await readFile(script, "utf8"),
    snapshot.superpowers.brainstorming["scripts/start-server.sh"].content,
  );
  assert.deepEqual((await skills(root, "uninstall")).missing, result.managed);
  await assert.rejects(lstat(join(root, "brainstorming")), { code: "ENOENT" });
});

test("取消勾选只操作五项，保留之前安装的套件", async (t) => {
  const home = await setup(t);
  await mkdir(home);
  const api = {} as Parameters<typeof projectSkills>[1];
  const run = (action: string, includeSuperpowers: boolean) =>
    projectSkills(
      home,
      api,
      skillsRpc.input.parse({ global: true, action, includeSuperpowers }),
    );
  const path = join(home, ".agents/skills/using-superpowers/SKILL.md");
  assert.equal((await run("install", false)).installed.length, 5);
  await assert.rejects(lstat(path), { code: "ENOENT" });
  assert.ok((await run("install", true)).managed.includes("using-superpowers"));
  const before = await lstat(path);
  assert.equal((await run("status", false)).managed.length, 5);
  assert.equal((await run("status", false)).total, 5);
  assert.equal(
    (await run("status", true)).total,
    5 + Object.keys(snapshot.superpowers).length,
  );
  assert.equal((await run("uninstall", false)).missing.length, 5);
  assert.equal((await lstat(path)).ino, before.ino);
});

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
  const initial = await skills(root, "status");
  assert.ok(initial.installed.includes("using-superpowers"));
  for (const [path, file] of Object.entries(
    snapshot.superpowers.brainstorming,
  )) {
    const target = join(source, path);
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, file.content);
  }
  for (const action of ["status", "install", "uninstall"] as const) {
    const result = await skills(root, action);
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
  await skills(root, "install");
  const extra = join(root, "factory-deliver/local.txt");
  await writeFile(extra, "mine");
  assert.ok(
    (await skills(root, "status")).preserved.includes("factory-deliver"),
  );
  await chmod(join(root, "brainstorming/scripts/start-server.sh"), 0o744);
  await writeFile(join(root, "using-superpowers/SKILL.md"), "mine");
  const result = await skills(root, "uninstall");
  assert.deepEqual(result.preserved.sort(), [
    "brainstorming",
    "factory-deliver",
    "using-superpowers",
  ]);
  for (const name of result.preserved)
    await lstat(join(root, name, ".paseo-factory-models"));
});

test("删除嵌套目录后仍能读取状态，卸载保留剩余文件", async (t) => {
  const root = await setup(t);
  await skills(root, "install");
  await rm(join(root, "brainstorming/scripts"), { recursive: true });
  for (const action of ["status", "uninstall"] as const) {
    const state = await skills(root, action);
    assert.ok(state.preserved.includes("brainstorming"));
    assert.ok(!state.installed.includes("brainstorming"));
    await lstat(join(root, "brainstorming/SKILL.md"));
  }
});
