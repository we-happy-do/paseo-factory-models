import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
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
import bundle from "../server/skills.json";

async function setup(t: import("node:test").TestContext) {
  const temp = await mkdtemp(join(tmpdir(), "pfm-skills-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  return join(temp, "skills");
}

test("状态只读，离线安装全部五项，重复执行不改写", async (t) => {
  const root = await setup(t);
  assert.equal((await skills(root, "status")).missing.length, 5);
  await assert.rejects(lstat(root), { code: "ENOENT" });
  const installed = await skills(root, "install");
  assert.equal(installed.ready.length, 5);
  for (const [name, files] of Object.entries(bundle)) {
    for (const [file, content] of Object.entries(files)) {
      assert.equal(await readFile(join(root, name, file), "utf8"), content);
    }
  }
  const ref = join(root, "csr-swarm-review/references/pass2-adversarial.md");
  const before = await lstat(ref);
  assert.deepEqual(await skills(root, "install"), installed);
  assert.equal((await lstat(ref)).ino, before.ino);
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
    projectSkills(home, api, { projectId, action });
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
    projectSkills(home, api, skillsRpc.input.parse({ global: true, action }));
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
  const before = await skills(root, "status");
  assert.equal(before.installed.length, 2);
  const after = await skills(root, "install");
  assert.equal(after.installed.length, 5);
  assert.equal(after.managed.length, 3);
  assert.equal((await skills(root, "status")).installed.length, 5);
  assert.equal((await skills(root, "uninstall")).installed.length, 2);
});
