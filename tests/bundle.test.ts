import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function setupBuild(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "paseo-software-factory-build-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "server"));
  await mkdir(join(root, "scripts"));
  const script = join(root, "scripts/bundle-skills.mjs");
  await copyFile("scripts/bundle-skills.mjs", script);
  const suite = join(root, "code/home_repo/.agents/skills");
  for (const name of [
    "factory-deliver",
    "factory-simplify",
    "factory-retro",
    "factory-whiteboard",
    "csr-swarm-review",
    "csr-pr-comment-resolver",
    "using-superpowers",
  ]) {
    const dir = join(suite, name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "SKILL.md"), "---\nname: " + name + "\n---\n");
  }
  return { root, script, suite };
}

test("构建递归收集套件文本与执行位，排除依赖、凭据和二进制", async (t) => {
  const { root, script, suite } = await setupBuild(t);
  const dir = join(suite, "using-superpowers/scripts/bin");
  await writeFile(join(suite, "using-superpowers/.paseo-software-factory"), "managed");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "run"), "echo ok", { mode: 0o755 });
  await writeFile(join(dir, "binary"), Buffer.from([255]));
  await writeFile(join(dir, "private.key"), "private");
  for (const part of [".git", "node_modules"]) {
    await mkdir(join(dir, part));
    await writeFile(join(dir, part, "skip"), "skip");
  }
  execFileSync(process.execPath, [script], {
    env: {
      HOME: root,
      PFM_FACTORY: root,
      PFM_CSR: root,
      PFM_SUPERPOWERS: suite,
    },
  });
  const data = JSON.parse(
    await readFile(join(root, "server/skills.json"), "utf8"),
  );
  assert.deepEqual(Object.keys(data.core).sort(), [
    "csr-pr-comment-resolver",
    "csr-swarm-review",
    "factory-deliver",
    "factory-retro",
    "factory-simplify",
    "factory-whiteboard",
  ]);
  assert.deepEqual(Object.keys(data.superpowers), ["using-superpowers"]);
  const files = data.superpowers["using-superpowers"];
  assert.deepEqual(Object.keys(files).sort(), ["SKILL.md", "scripts/bin/run"]);
  assert.deepEqual(files["scripts/bin/run"], {
    content: "echo ok",
    executable: true,
  });
});

async function setupDefaultBuild(t: TestContext) {
  const { root, suite } = await setupBuild(t);
  await copyFile("scripts/build.mjs", join(root, "scripts/build.mjs"));
  // 隔离远程克隆和 CLI 打包，实际运行构建入口和技能打包脚本。
  for (const repo of ["software-factory", "code-swarm-review"])
    await mkdir(join(root, "code", repo, ".git"), { recursive: true });
  await writeFile(join(root, "scripts/bundle-cli.mjs"), "");
  await writeFile(join(root, "server/cli.json"), "{}");
  const cache = join(root, "server/skills.json");
  const build = (...args: string[]) =>
    execFileSync(process.execPath, ["scripts/build.mjs", ...args], {
      cwd: root,
      env: { HOME: root, PFM_SUPERPOWERS: suite },
    });
  return { cache, build };
}

test("默认构建自动补齐旧五项缓存缺少的 factory-whiteboard", async (t) => {
  const { cache, build } = await setupDefaultBuild(t);
  build();
  const snapshot = JSON.parse(await readFile(cache, "utf8"));
  const whiteboard = snapshot.core["factory-whiteboard"];
  assert.ok(whiteboard["SKILL.md"]);
  delete snapshot.core["factory-whiteboard"];
  await writeFile(cache, JSON.stringify(snapshot));
  build();
  const refreshed = JSON.parse(await readFile(cache, "utf8"));
  assert.deepEqual(refreshed.core, {
    ...snapshot.core,
    "factory-whiteboard": whiteboard,
  });
});

test("默认构建刷新旧版或损坏的快照，复用有效缓存并支持强制刷新", async (t) => {
  const { cache, build } = await setupDefaultBuild(t);
  build();
  const fresh = await readFile(cache, "utf8");
  const { core, superpowers } = JSON.parse(fresh);
  assert.equal(Object.keys(core).length, 6);
  assert.ok(superpowers["using-superpowers"]);
  const extra = { ...core, obsolete: core["factory-deliver"] };
  const replaced = { ...extra };
  delete replaced["factory-whiteboard"];
  for (const invalid of [
    JSON.stringify({ core: replaced, superpowers }),
    JSON.stringify({ core: extra, superpowers }),
    JSON.stringify(core),
    "{",
    JSON.stringify({ core, superpowers: {} }),
    JSON.stringify({ core: [], superpowers }),
    JSON.stringify({
      core,
      superpowers: { "using-superpowers": core["factory-deliver"] },
    }),
  ]) {
    await writeFile(cache, invalid);
    build();
    assert.equal(await readFile(cache, "utf8"), fresh);
  }
  await writeFile(cache, fresh + "\n");
  build();
  assert.equal(await readFile(cache, "utf8"), fresh + "\n");
  build("--refresh");
  assert.equal(await readFile(cache, "utf8"), fresh);
});

test("构建按 环境变量 > repos.json > ~/code 优先级定位源码与 Skills", async (t) => {
  const { root, suite } = await setupBuild(t);
  await copyFile("scripts/build.mjs", join(root, "scripts/build.mjs"));
  // 假 bundle-cli.mjs 记录最终传入的 PFM_FACTORY 与 PFM_CSR
  const record = join(root, "resolved.json");
  await writeFile(
    join(root, "scripts/bundle-cli.mjs"),
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(record)}, JSON.stringify({
  factory: process.env.PFM_FACTORY,
  csr: process.env.PFM_CSR,
}));\n`,
  );
  await writeFile(join(root, "server/cli.json"), "{}");

  // 准备三层来源：~/code、repos.json 自定义仓、环境变量仓
  const codeFactory = join(root, "code/software-factory");
  const codeCsr = join(root, "code/code-swarm-review");
  const cfgFactory = join(root, "custom/sf-from-config");
  const cfgCsr = join(root, "custom/csr-from-config");
  const envFactory = join(root, "env/sf-from-env");
  for (const dir of [codeFactory, codeCsr, cfgFactory, cfgCsr, envFactory]) {
    await mkdir(join(dir, ".git"), { recursive: true });
  }
  await mkdir(join(cfgFactory, "skills/factory-deliver"), { recursive: true });
  await writeFile(
    join(cfgFactory, "skills/factory-deliver/SKILL.md"),
    "---\nname: factory-deliver\n---\nfrom-repos-json\n",
  );
  await mkdir(join(cfgCsr, "skills/csr-swarm-review"), { recursive: true });
  await writeFile(
    join(cfgCsr, "skills/csr-swarm-review/SKILL.md"),
    "---\nname: csr-swarm-review\n---\nfrom-repos-json-csr\n",
  );
  await mkdir(join(envFactory, "skills/factory-deliver"), { recursive: true });
  await writeFile(
    join(envFactory, "skills/factory-deliver/SKILL.md"),
    "---\nname: factory-deliver\n---\nfrom-env\n",
  );

  // 写入 repos.json
  await mkdir(join(root, ".config/software-factory"), { recursive: true });
  await writeFile(
    join(root, ".config/software-factory/repos.json"),
    JSON.stringify({
      version: 1,
      defaults: {
        factory: { home: "~/custom/sf-from-config" },
        csr: { home: cfgCsr },
      },
    }),
  );

  // 1) 未传 PFM_* 时：repos.json 优先于 ~/code
  execFileSync(process.execPath, ["scripts/build.mjs", "--refresh"], {
    cwd: root,
    env: { HOME: root, PFM_SUPERPOWERS: suite },
  });
  assert.deepEqual(JSON.parse(await readFile(record, "utf8")), {
    factory: cfgFactory,
    csr: cfgCsr,
  });
  let skillsData = JSON.parse(
    await readFile(join(root, "server/skills.json"), "utf8"),
  );
  assert.match(
    skillsData.core["factory-deliver"]["SKILL.md"],
    /from-repos-json/,
  );
  assert.match(
    skillsData.core["csr-swarm-review"]["SKILL.md"],
    /from-repos-json-csr/,
  );

  // 2) 显式环境变量 PFM_FACTORY 优先于 repos.json
  execFileSync(process.execPath, ["scripts/build.mjs", "--refresh"], {
    cwd: root,
    env: { HOME: root, PFM_FACTORY: envFactory, PFM_SUPERPOWERS: suite },
  });
  assert.deepEqual(JSON.parse(await readFile(record, "utf8")), {
    factory: envFactory,
    csr: cfgCsr,
  });
  skillsData = JSON.parse(
    await readFile(join(root, "server/skills.json"), "utf8"),
  );
  assert.match(skillsData.core["factory-deliver"]["SKILL.md"], /from-env/);
});
