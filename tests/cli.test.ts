import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmod,
  mkdtemp,
  rm,
  readFile,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  installKit,
  computeRuntimeHash,
  rollbackRuntimeSwap,
} from "../server/install";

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
  const customJson = '{"version":1,"custom":true}\n';
  await writeFile(cfg, customJson);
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
  assert.equal(await readFile(cfg, "utf8"), customJson);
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
  assert.equal(result.sources["software-factory"].mode, "offline");
  assert.equal(result.sources["code-swarm-review"].mode, "offline");
});

async function makeMockTool(
  dir: string,
  pkg: "factory" | "core",
  marker: string,
) {
  await mkdir(join(dir, pkg), { recursive: true });
  await writeFile(join(dir, pkg, "__init__.py"), "");
  const helpWord = pkg === "factory" ? "doctor" : "preflight";
  await writeFile(
    join(dir, pkg, "cli.py"),
    `import sys\nprint("${helpWord} ${marker}", " ".join(sys.argv[1:]))\n`,
  );
}

test("自定义本地路径直连安装、改代码立即生效且卸载不删源码", async (t) => {
  const home = await sandbox(t);
  const localFactory = await mkdtemp(join(tmpdir(), "paseo-local-sf "));
  const localCsr = join(home, "dev/my-csr");
  t.after(() => rm(localFactory, { recursive: true, force: true }));

  await makeMockTool(localFactory, "factory", "v1");
  await makeMockTool(localCsr, "core", "csr-v1");

  const cfgDir = join(home, ".config/software-factory");
  await mkdir(cfgDir, { recursive: true });
  await writeFile(
    join(cfgDir, "repos.json"),
    JSON.stringify(
      {
        version: 1,
        defaults: {
          factory: { home: localFactory },
          csr: { home: "~/dev/my-csr" },
        },
        repos: {},
      },
      null,
      2,
    ),
  );

  const result = await installKit(home, "install");
  assert.deepEqual(result.commands, ["software-factory", "code-swarm-review"]);
  assert.deepEqual(result.managed, ["software-factory", "code-swarm-review"]);
  assert.equal(result.sources["software-factory"].mode, "local");
  assert.equal(result.sources["software-factory"].path, localFactory);
  assert.equal(result.sources["code-swarm-review"].mode, "local");
  assert.equal(result.sources["code-swarm-review"].path, "~/dev/my-csr");

  // 直连模式不应解压离线快照
  await assert.rejects(
    readFile(
      join(
        home,
        ".local/share/paseo-software-factory/software-factory/.paseo-software-factory",
      ),
    ),
    { code: "ENOENT" },
  );
  await assert.rejects(
    readFile(
      join(
        home,
        ".local/share/paseo-software-factory/code-swarm-review/.paseo-software-factory",
      ),
    ),
    { code: "ENOENT" },
  );

  const bin = join(home, ".local/bin");
  const env = { HOME: home, PATH: bin + ":/usr/bin:/bin" };
  const run = (cmd: string, ...args: string[]) =>
    execFileSync(cmd, args, { env, cwd: tmpdir(), encoding: "utf8" });

  assert.match(run("software-factory", "--help"), /doctor v1/);
  assert.match(run("code-swarm-review", "--help"), /preflight csr-v1/);

  // 改代码立即生效，无需重新安装
  await makeMockTool(localFactory, "factory", "v2-live");
  assert.match(run("software-factory", "--help"), /doctor v2-live/);

  // 卸载仅删除受管脚本，绝对不触碰本地源码目录
  const removed = await installKit(home, "uninstall");
  assert.deepEqual(removed.commands, []);
  assert.deepEqual(removed.managed, []);
  await assert.rejects(readFile(join(bin, "software-factory")), {
    code: "ENOENT",
  });
  await assert.rejects(readFile(join(bin, "code-swarm-review")), {
    code: "ENOENT",
  });
  assert.match(
    await readFile(join(localFactory, "factory/cli.py"), "utf8"),
    /v2-live/,
  );
  assert.match(
    await readFile(join(localCsr, "core/cli.py"), "utf8"),
    /csr-v1/,
  );
});

test("配置无效本地路径时明确报错且不破坏已有命令或解压运行时", async (t) => {
  const home = await sandbox(t);
  const bin = join(home, ".local/bin");
  await mkdir(bin, { recursive: true });
  const existing = join(bin, "software-factory");
  await writeFile(existing, "#!/bin/sh\necho keep\n", { mode: 0o755 });

  const cfgDir = join(home, ".config/software-factory");
  await mkdir(cfgDir, { recursive: true });
  await writeFile(
    join(cfgDir, "repos.json"),
    JSON.stringify({
      version: 1,
      defaults: {
        csr: { home: "~/nonexistent-csr-repo" },
      },
    }),
  );

  await assert.rejects(
    installKit(home, "install"),
    /code-swarm-review.*不存在|无效/,
  );
  // 已有命令未改动，另一个工具未解压
  assert.equal(await readFile(existing, "utf8"), "#!/bin/sh\necho keep\n");
  await assert.rejects(
    readFile(
      join(
        home,
        ".local/share/paseo-software-factory/software-factory/.paseo-software-factory",
      ),
    ),
    { code: "ENOENT" },
  );
});

test("混合模式：仅配置一个本地路径，另一个走离线快照", async (t) => {
  const home = await sandbox(t);
  const localFactory = join(home, "custom-sf");
  await makeMockTool(localFactory, "factory", "mixed-local");

  const cfgDir = join(home, ".config/software-factory");
  await mkdir(cfgDir, { recursive: true });
  await writeFile(
    join(cfgDir, "repos.json"),
    JSON.stringify({
      version: 1,
      defaults: {
        factory: { home: "~/custom-sf" },
      },
      repos: {},
    }),
  );

  const installed = await installKit(home, "install");
  assert.deepEqual(installed.commands, [
    "software-factory",
    "code-swarm-review",
  ]);
  assert.deepEqual(installed.managed, [
    "software-factory",
    "code-swarm-review",
  ]);
  assert.equal(installed.sources["software-factory"].mode, "local");
  assert.equal(installed.sources["code-swarm-review"].mode, "offline");

  // factory 不解压，csr 解压离线快照
  await assert.rejects(
    readFile(
      join(
        home,
        ".local/share/paseo-software-factory/software-factory/.paseo-software-factory",
      ),
    ),
    { code: "ENOENT" },
  );
  assert.ok(
    await readFile(
      join(
        home,
        ".local/share/paseo-software-factory/code-swarm-review/.paseo-software-factory",
      ),
      "utf8",
    ),
  );

  const removed = await installKit(home, "uninstall");
  assert.deepEqual(removed.commands, []);
  // csr 离线运行时已清理，factory 本地源码保留
  await assert.rejects(
    readFile(
      join(
        home,
        ".local/share/paseo-software-factory/code-swarm-review/core/cli.py",
      ),
    ),
    { code: "ENOENT" },
  );
  assert.match(
    await readFile(join(localFactory, "factory/cli.py"), "utf8"),
    /mixed-local/,
  );
});

test("旧版 ~/code 隐式包装脚本不再识别为受管命令，卸载时保留", async (t) => {
  const home = await sandbox(t);
  const bin = join(home, ".local/bin");
  await mkdir(bin, { recursive: true });
  const legacyShim =
    '#!/bin/sh\n# paseo-software-factory\nexport PYTHONPATH="$HOME/code/software-factory"\nexec python3 -B -m factory.cli "$@"\n';
  const cmd = join(bin, "software-factory");
  await writeFile(cmd, legacyShim, { mode: 0o755 });

  const status = await installKit(home, "status");
  assert.deepEqual(status.managed, []);
  await installKit(home, "uninstall");
  assert.equal(await readFile(cmd, "utf8"), legacyShim);
});

test("直连脚本在含同名包的另一工作目录中仍执行配置源码并保留 cwd 与参数", async (t) => {
  const home = await sandbox(t);
  const configuredFactory = join(home, "repos/configured-sf");
  const otherWorktree = join(home, "repos/other-worktree");
  const localCsr = join(home, "repos/configured-csr");

  await mkdir(join(configuredFactory, "factory"), { recursive: true });
  await writeFile(join(configuredFactory, "factory/__init__.py"), "");
  await writeFile(
    join(configuredFactory, "factory/cli.py"),
    'import os, sys\nprint("doctor configured-src", os.getcwd(), " ".join(sys.argv[1:]))\n',
  );
  await makeMockTool(otherWorktree, "factory", "wrong-worktree");
  await makeMockTool(localCsr, "core", "csr-ok");

  const cfgDir = join(home, ".config/software-factory");
  await mkdir(cfgDir, { recursive: true });
  await writeFile(
    join(cfgDir, "repos.json"),
    JSON.stringify({
      version: 1,
      defaults: {
        factory: { home: configuredFactory },
        csr: { home: localCsr },
      },
    }),
  );

  await installKit(home, "install");
  const bin = join(home, ".local/bin");
  const env = { HOME: home, PATH: bin + ":/usr/bin:/bin" };
  const output = execFileSync("software-factory", ["--help", "foo", "bar"], {
    env,
    cwd: otherWorktree,
    encoding: "utf8",
  });
  assert.match(output, /configured-src/);
  assert.doesNotMatch(output, /wrong-worktree/);
  assert.ok(output.includes(otherWorktree));
  assert.match(output, /--help foo bar/);

  // 兼容旧版同路径直连脚本（-m 与 sys.path.insert）的识别与卸载
  const legacyShims = [
    "#!/bin/sh\n# paseo-software-factory\nexport PYTHONPATH='" +
      configuredFactory +
      '\'\nexec python3 -B -m factory.cli "$@"\n',
    "#!/bin/sh\n# paseo-software-factory\nexport PYTHONPATH='" +
      configuredFactory +
      '\'\nexec python3 -B -c \'import os,runpy,sys;sys.path.insert(0,os.environ["PYTHONPATH"]);runpy.run_module("factory.cli",run_name="__main__",alter_sys=True)\' "$@"\n',
  ];
  for (const legacyLocalShim of legacyShims) {
    await writeFile(join(bin, "software-factory"), legacyLocalShim, {
      mode: 0o755,
    });
    const status = await installKit(home, "status");
    assert.ok(status.managed.includes("software-factory"));
    await installKit(home, "uninstall");
    await assert.rejects(readFile(join(bin, "software-factory")), {
      code: "ENOENT",
    });
  }
  assert.ok(await readFile(join(configuredFactory, "factory/cli.py"), "utf8"));
});

test("配置仓缺少 __init__.py 时在含同名普通包的目录中仍加载配置源码", async (t) => {
  const home = await sandbox(t);
  const configuredFactory = join(home, "repos/namespace-sf");
  const otherWorktree = join(home, "repos/regular-pkg-worktree");
  const localCsr = join(home, "repos/configured-csr");

  // 配置仓仅有 factory/cli.py，无 factory/__init__.py（PEP 420 命名空间包）
  await mkdir(join(configuredFactory, "factory"), { recursive: true });
  await writeFile(
    join(configuredFactory, "factory/cli.py"),
    'import os, sys\nprint("doctor namespace-configured", os.getcwd(), " ".join(sys.argv[1:]))\n',
  );
  // 另一个工作树包含带 __init__.py 的普通 factory 包
  await makeMockTool(otherWorktree, "factory", "wrong-regular-pkg");
  await makeMockTool(localCsr, "core", "csr-ok");

  const cfgDir = join(home, ".config/software-factory");
  await mkdir(cfgDir, { recursive: true });
  await writeFile(
    join(cfgDir, "repos.json"),
    JSON.stringify({
      version: 1,
      defaults: {
        factory: { home: configuredFactory },
        csr: { home: localCsr },
      },
    }),
  );

  await installKit(home, "install");
  const bin = join(home, ".local/bin");
  const env = { HOME: home, PATH: bin + ":/usr/bin:/bin" };
  const output = execFileSync("software-factory", ["--help", "arg1"], {
    env,
    cwd: otherWorktree,
    encoding: "utf8",
  });
  assert.match(output, /namespace-configured/);
  assert.doesNotMatch(output, /wrong-regular-pkg/);
  assert.ok(output.includes(otherWorktree));
  assert.match(output, /--help arg1/);
});

test("切换本地源码路径或模式时识别来源不符的插件脚本，保留文件并提示按旧配置卸载后再切换", async (t) => {
  const home = await sandbox(t);
  const sfA = join(home, "repos/sf-a");
  const csrA = join(home, "repos/csr-a");
  const sfB = join(home, "repos/sf-b");
  const csrB = join(home, "repos/csr-b");
  await makeMockTool(sfA, "factory", "sf-a");
  await makeMockTool(csrA, "core", "csr-a");
  await makeMockTool(sfB, "factory", "sf-b");
  await makeMockTool(csrB, "core", "csr-b");

  const cfgDir = join(home, ".config/software-factory");
  const cfgPath = join(cfgDir, "repos.json");
  await mkdir(cfgDir, { recursive: true });
  await writeFile(
    cfgPath,
    JSON.stringify({
      version: 1,
      defaults: { factory: { home: sfA }, csr: { home: csrA } },
    }),
  );

  await installKit(home, "install");
  const bin = join(home, ".local/bin");
  const oldSfShim = await readFile(join(bin, "software-factory"), "utf8");
  const oldCsrShim = await readFile(join(bin, "code-swarm-review"), "utf8");

  // 两条路径均切换为新目录 B
  await writeFile(
    cfgPath,
    JSON.stringify({
      version: 1,
      defaults: { factory: { home: sfB }, csr: { home: csrB } },
    }),
  );

  const mismatchedStatus = await installKit(home, "status");
  assert.deepEqual(mismatchedStatus.commands, []);
  assert.deepEqual(mismatchedStatus.managed, []);

  await assert.rejects(
    installKit(home, "install"),
    /卸载.*切换|其他来源/,
  );
  // 保留旧脚本不被覆盖
  assert.equal(await readFile(join(bin, "software-factory"), "utf8"), oldSfShim);
  assert.equal(
    await readFile(join(bin, "code-swarm-review"), "utf8"),
    oldCsrShim,
  );

  // 新配置下卸载不会删除旧来源脚本
  await installKit(home, "uninstall");
  assert.equal(await readFile(join(bin, "software-factory"), "utf8"), oldSfShim);

  // 按旧配置卸载后再切回新配置安装
  await writeFile(
    cfgPath,
    JSON.stringify({
      version: 1,
      defaults: { factory: { home: sfA }, csr: { home: csrA } },
    }),
  );
  await installKit(home, "uninstall");
  await writeFile(
    cfgPath,
    JSON.stringify({
      version: 1,
      defaults: { factory: { home: sfB }, csr: { home: csrB } },
    }),
  );
  const reinstalled = await installKit(home, "install");
  assert.deepEqual(reinstalled.commands, [
    "software-factory",
    "code-swarm-review",
  ]);
  assert.deepEqual(reinstalled.managed, [
    "software-factory",
    "code-swarm-review",
  ]);
  const env = { HOME: home, PATH: bin + ":/usr/bin:/bin" };
  assert.match(
    execFileSync("software-factory", ["--help"], {
      env,
      cwd: tmpdir(),
      encoding: "utf8",
    }),
    /doctor sf-b/,
  );

  // 离线模式切换为本地模式时同样识别来源不符
  await installKit(home, "uninstall");
  await writeFile(cfgPath, JSON.stringify({ version: 1, defaults: {} }));
  await installKit(home, "install");
  await writeFile(
    cfgPath,
    JSON.stringify({ version: 1, defaults: { factory: { home: sfB } } }),
  );
  const offlineToLocalStatus = await installKit(home, "status");
  assert.deepEqual(offlineToLocalStatus.commands, ["code-swarm-review"]);
  assert.deepEqual(offlineToLocalStatus.managed, ["code-swarm-review"]);
  await assert.rejects(
    installKit(home, "install"),
    /software-factory.*卸载.*切换|其他来源/,
  );
});

test("旧版受管 CLI 离线快照被识别为 outdated，执行 update 原子升级并保留 repos.json 与外部命令", async (t) => {
  const home = await sandbox(t);
  const bin = join(home, ".local/bin");
  const env = { HOME: home, PATH: bin + ":/usr/bin:/bin" };

  const installed = await installKit(home, "install");
  assert.deepEqual(installed.outdated, []);

  // 验证离线运行时标记为结构化 JSON（rev + hash）
  const sfRuntime = join(
    home,
    ".local/share/paseo-software-factory/software-factory",
  );
  const marker = JSON.parse(
    await readFile(join(sfRuntime, ".paseo-software-factory"), "utf8"),
  );
  assert.equal(typeof marker.rev, "string");
  assert.equal(typeof marker.hash, "string");

  // 模拟旧版未改动的离线快照
  await rm(sfRuntime, { recursive: true, force: true });
  const oldFiles: Record<string, string> = {
    "factory/__init__.py": "",
    "factory/cli.py": 'print("doctor old-snapshot")\n',
  };
  await mkdir(join(sfRuntime, "factory"), { recursive: true });
  for (const [file, content] of Object.entries(oldFiles)) {
    await writeFile(join(sfRuntime, file), content);
  }
  await writeFile(
    join(sfRuntime, ".paseo-software-factory"),
    JSON.stringify({
      rev: "old-rev-000",
      hash: computeRuntimeHash(oldFiles),
    }) + "\n",
  );

  // 将 code-swarm-review 替换为外部命令，且写入自定义 repos.json
  const externalCsr = "#!/bin/sh\necho preflight external-csr\n";
  await writeFile(join(bin, "code-swarm-review"), externalCsr, { mode: 0o755 });
  const cfgPath = join(home, ".config/software-factory/repos.json");
  const customCfg = JSON.stringify(
    { version: 1, defaults: { note: "keep-me" }, repos: {} },
    null,
    2,
  );
  await writeFile(cfgPath, customCfg);

  const before = await installKit(home, "status");
  assert.deepEqual(before.outdated, ["software-factory"]);

  const updated = await installKit(home, "update");
  assert.deepEqual(updated.outdated, []);
  assert.deepEqual(updated.updated, ["software-factory"]);
  assert.deepEqual(updated.managed, ["software-factory"]);
  assert.ok(updated.commands.includes("software-factory"));

  // 新版离线快照已生效，外部命令和 repos.json 原样保留
  const run = (cmd: string, ...args: string[]) =>
    execFileSync(cmd, args, { env, cwd: tmpdir(), encoding: "utf8" });
  assert.match(
    run("software-factory", "overview", "--all"),
    /runs|items|total/,
  );
  assert.equal(
    await readFile(join(bin, "code-swarm-review"), "utf8"),
    externalCsr,
  );
  assert.equal(await readFile(cfgPath, "utf8"), customCfg);
});

test("用户自改离线 CLI 运行时不识别为 outdated，执行 update 绝不覆盖", async (t) => {
  const home = await sandbox(t);
  await installKit(home, "install");
  const sfRuntime = join(
    home,
    ".local/share/paseo-software-factory/software-factory",
  );
  const customFile = join(sfRuntime, "user-custom.txt");
  await writeFile(customFile, "my-patch");

  const status = await installKit(home, "status");
  assert.deepEqual(status.outdated, []);

  const updated = await installKit(home, "update");
  assert.deepEqual(updated.outdated, []);
  assert.deepEqual(updated.updated, []);
  assert.equal(await readFile(customFile, "utf8"), "my-patch");
});

test("离线与本地直连模式切换时 CLI 识别为 outdated 并通过 update 原子切换，永不删除本地源码目录", async (t) => {
  const home = await sandbox(t);
  const bin = join(home, ".local/bin");
  const env = { HOME: home, PATH: bin + ":/usr/bin:/bin" };
  const run = (cmd: string, ...args: string[]) =>
    execFileSync(cmd, args, { env, cwd: tmpdir(), encoding: "utf8" });

  const localSf = join(home, "repos/dev-sf");
  await makeMockTool(localSf, "factory", "local-v1");

  // 先离线安装
  await installKit(home, "install");
  const cfgPath = join(home, ".config/software-factory/repos.json");

  // 切换为本地直连模式
  await writeFile(
    cfgPath,
    JSON.stringify({
      version: 1,
      defaults: { factory: { home: localSf } },
    }),
  );
  const toLocalStatus = await installKit(home, "status");
  assert.deepEqual(toLocalStatus.outdated, ["software-factory"]);

  const toLocalUpdated = await installKit(home, "update");
  assert.deepEqual(toLocalUpdated.outdated, []);
  assert.deepEqual(toLocalUpdated.commands, [
    "software-factory",
    "code-swarm-review",
  ]);
  assert.deepEqual(toLocalUpdated.managed, [
    "software-factory",
    "code-swarm-review",
  ]);
  assert.equal(toLocalUpdated.sources["software-factory"].mode, "local");
  assert.match(run("software-factory", "--help"), /doctor local-v1/);

  // 再切回离线模式
  await writeFile(cfgPath, JSON.stringify({ version: 1, defaults: {} }));
  const toOfflineStatus = await installKit(home, "status");
  assert.deepEqual(toOfflineStatus.outdated, ["software-factory"]);

  const toOfflineUpdated = await installKit(home, "update");
  assert.deepEqual(toOfflineUpdated.outdated, []);
  assert.equal(toOfflineUpdated.sources["software-factory"].mode, "offline");
  assert.match(
    run("software-factory", "overview", "--all"),
    /runs|items|total/,
  );
  // 本地源码目录原样保留
  assert.match(
    await readFile(join(localSf, "factory/cli.py"), "utf8"),
    /local-v1/,
  );
});

test("repos.json 损坏时 CLI 状态检查与更新均报错并保留本地直连脚本", async (t) => {
  const home = await sandbox(t);
  const localSf = join(home, "repos/dev-sf");
  await makeMockTool(localSf, "factory", "local-ok");
  const cfgDir = join(home, ".config/software-factory");
  const cfgPath = join(cfgDir, "repos.json");
  await mkdir(cfgDir, { recursive: true });
  await writeFile(
    cfgPath,
    JSON.stringify({ version: 1, defaults: { factory: { home: localSf } } }),
  );
  await installKit(home, "install");
  const shimPath = join(home, ".local/bin/software-factory");
  const originalShim = await readFile(shimPath, "utf8");

  // 破坏 repos.json
  await writeFile(cfgPath, "{invalid-json");
  await assert.rejects(installKit(home, "status"), /repos\.json/);
  await assert.rejects(installKit(home, "update"), /repos\.json/);
  assert.equal(await readFile(shimPath, "utf8"), originalShim);
});

test("新版 CLI 验证通过后备份清理失败时保留新版并报告残留路径", async (t) => {
  const home = await sandbox(t);
  const bin = join(home, ".local/bin");
  const env = { HOME: home, PATH: bin + ":/usr/bin:/bin" };
  await installKit(home, "install");

  const sfRuntime = join(
    home,
    ".local/share/paseo-software-factory/software-factory",
  );
  await rm(sfRuntime, { recursive: true, force: true });
  const oldFiles: Record<string, string> = {
    "factory/__init__.py": "",
    "factory/cli.py": 'print("doctor old-snapshot")\n',
  };
  const oldFactoryDir = join(sfRuntime, "factory");
  await mkdir(oldFactoryDir, { recursive: true });
  for (const [file, content] of Object.entries(oldFiles)) {
    await writeFile(join(sfRuntime, file), content);
  }
  await writeFile(
    join(sfRuntime, ".paseo-software-factory"),
    JSON.stringify({
      rev: "old-rev-000",
      hash: computeRuntimeHash(oldFiles),
    }) + "\n",
  );

  // 将旧版子目录设为只读，使提交后清理备份失败
  await chmod(oldFactoryDir, 0o555);
  try {
    await assert.rejects(installKit(home, "update"), /\.backup-|残留|清理失败/);
    // 新版命令仍保持可用，未被错误回滚
    const out = execFileSync("software-factory", ["overview", "--all"], {
      env,
      cwd: tmpdir(),
      encoding: "utf8",
    });
    assert.match(out, /runs|items|total/);
  } finally {
    const parent = join(home, ".local/share/paseo-software-factory");
    const { readdir } = await import("node:fs/promises");
    for (const entry of await readdir(parent).catch(() => [])) {
      await chmod(join(parent, entry, "factory"), 0o755).catch(() => {});
    }
  }
});

test("更新回滚时目标被外部目录占用时不误删外部目录，保留备份并报告恢复路径", async (t) => {
  const home = await sandbox(t);
  const parent = join(home, "runtimes");
  await mkdir(parent, { recursive: true });
  const target = join(parent, "software-factory");
  const backup = join(parent, ".backup-test");
  await mkdir(target, { recursive: true });
  await writeFile(join(target, "external.txt"), "do-not-delete");
  await mkdir(backup, { recursive: true });
  await writeFile(join(backup, "old.txt"), "old-backup");

  // 场景 1：尚未换入（swapped=false），无备份 -> 绝不删除 target
  const note1 = await rollbackRuntimeSwap(target, null, false);
  assert.equal(note1, null);
  assert.equal(
    await readFile(join(target, "external.txt"), "utf8"),
    "do-not-delete",
  );

  // 场景 2：已备份但未换入（swapped=false），目标被外部目录占用 -> 保留外部目录与备份，返回恢复路径
  const note2 = await rollbackRuntimeSwap(target, backup, false);
  assert.ok(note2 && note2.includes(backup));
  assert.equal(
    await readFile(join(target, "external.txt"), "utf8"),
    "do-not-delete",
  );
  assert.equal(await readFile(join(backup, "old.txt"), "utf8"), "old-backup");
});
