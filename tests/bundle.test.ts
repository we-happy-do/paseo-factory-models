import { test } from "node:test";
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

test("构建递归收集套件文本与执行位，排除依赖、凭据和二进制", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pfm-build-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "server"));
  await mkdir(join(root, "scripts"));
  const script = join(root, "scripts/bundle-skills.mjs");
  await copyFile("scripts/bundle-skills.mjs", script);
  for (const name of [
    "factory-deliver",
    "factory-simplify",
    "factory-retro",
    "csr-swarm-review",
    "csr-pr-comment-resolver",
    "using-superpowers",
  ]) {
    const dir = join(root, "skills", name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "SKILL.md"), "---\nname: " + name + "\n---\n");
  }
  const dir = join(root, "skills/using-superpowers/scripts/bin");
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
      PFM_SUPERPOWERS: join(root, "skills"),
    },
  });
  const data = JSON.parse(
    await readFile(join(root, "server/skills.json"), "utf8"),
  );
  assert.ok(data.superpowers);
  const files = data.superpowers["using-superpowers"];
  assert.deepEqual(Object.keys(files).sort(), ["SKILL.md", "scripts/bin/run"]);
  assert.deepEqual(files["scripts/bin/run"], {
    content: "echo ok",
    executable: true,
  });
});
