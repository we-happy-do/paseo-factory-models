import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { installKit } from "../server/install";

async function sandbox(t: import("node:test").TestContext) {
  const home = await mkdtemp(join(tmpdir(), "paseo-software-factory-clean "));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}
test("离线安装两个可运行命令，重复安装保留配置", async (t) => {
  const home = await sandbox(t);
  const bin = join(home, ".local/bin");
  const env = { HOME: home, PATH: bin + ":/usr/bin:/bin" };
  assert.deepEqual((await installKit(home, "status")).commands, []);
  const result = await installKit(home, "install");
  assert.equal(result.commands.length, 2);
  assert.equal(result.managed.length, 2);
  for (const name of result.commands) {
    const runtime = join(home, ".local/share/paseo-software-factory", name);
    assert.ok(await readFile(join(runtime, ".paseo-software-factory"), "utf8"));
  }
  const run = (cmd: string, ...args: string[]) =>
    execFileSync(cmd, args, { env, cwd: tmpdir(), encoding: "utf8" });
  assert.match(
    run("software-factory", "overview", "--all"),
    /runs|items|total/,
  );
  assert.match(run("code-swarm-review", "preflight", "--help"), /repo-root/);
  const cfg = join(home, ".config/software-factory/repos.json");
  const json = JSON.parse(await readFile(cfg, "utf8"));
  assert.deepEqual(json.defaults.whiteboard, {
    theme: "dark",
    follow_client: true,
  });
  await assert.rejects(
    readFile(join(home, ".agents/skills/factory-deliver/SKILL.md")),
    { code: "ENOENT" },
  );
  assert.match(
    run(
      "python3",
      "-c",
      "import sys;sys.path.insert(0,sys.argv[1]);import core.cli;print(core.cli.__file__)",
      join(home, json.defaults.csr.home.slice(2)),
    ),
    /core\/cli.py/,
  );
  await writeFile(cfg, "custom");
  await installKit(home, "install");
  const removed = await installKit(home, "uninstall");
  assert.deepEqual(removed.commands, []);
  await assert.rejects(
    readFile(
      join(
        home,
        ".local/share/paseo-software-factory/software-factory/factory/cli.py",
      ),
    ),
    { code: "ENOENT" },
  );
  assert.equal(await readFile(cfg, "utf8"), "custom");
});
test("保留不可用的现有命令并提示", async (t) => {
  const home = await sandbox(t);
  const bin = join(home, ".local/bin");
  await mkdir(bin, { recursive: true });
  const command = join(bin, "software-factory");
  await writeFile(command, "local");
  await assert.rejects(installKit(home, "install"), /software-factory/);
  assert.equal(await readFile(command, "utf8"), "local");
});
test("存在本地 ~/code 源码仓时仍使用独立离线运行时", async (t) => {
  const home = await sandbox(t);
  await mkdir(join(home, "code/software-factory/factory"), { recursive: true });
  await mkdir(join(home, "code/code-swarm-review/core"), { recursive: true });
  await writeFile(join(home, "code/software-factory/factory/cli.py"), "raise SystemExit(99)\n");
  await writeFile(join(home, "code/code-swarm-review/core/cli.py"), "raise SystemExit(99)\n");
  const result = await installKit(home, "install");
  assert.deepEqual(result.commands, ["software-factory", "code-swarm-review"]);
  const shim = await readFile(join(home, ".local/bin/software-factory"), "utf8");
  assert.match(shim, /^# paseo-software-factory$/m);
  assert.match(shim, /\.local\/share\/paseo-software-factory\/software-factory/);
  assert.doesNotMatch(shim, /\$HOME\/code\/software-factory/);
});
