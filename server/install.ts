import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import {
  access,
  readFile,
  readdir,
  unlink,
  lstat,
  mkdir,
  mkdtemp,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import runtime from "./cli.json";
import {
  OFFLINE_BASE,
  resolveAllSources,
  toolEntries,
  toolModules,
  toolNames,
  type ResolvedSource,
  type ToolName,
} from "./sources";

const run = promisify(execFile);
const MARKER = ".paseo-software-factory";

export function computeRuntimeHash(
  files: Record<string, string | Buffer>,
): string {
  const hash = createHash("sha256");
  const keys = Object.keys(files).sort((a, b) => a.localeCompare(b));
  for (const file of keys) {
    const content = files[file];
    const buf =
      typeof content === "string" ? Buffer.from(content, "utf8") : content;
    hash.update(file);
    hash.update("\0");
    hash.update(String(buf.length));
    hash.update("\0");
    hash.update(buf);
    hash.update("\0");
  }
  return hash.digest("hex");
}

function runtimeFiles(name: ToolName): Record<string, string> {
  return JSON.parse(
    gunzipSync(Buffer.from(runtime[name].content, "base64")).toString("utf8"),
  );
}

function parseRuntimeMarker(
  raw: string,
  expectedRev: string,
): { kind: "json"; rev: string; hash: string } | { kind: "legacy" } | null {
  if (raw === expectedRev) return { kind: "legacy" };
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      typeof parsed.rev === "string" &&
      parsed.rev.length > 0 &&
      typeof parsed.hash === "string" &&
      /^[0-9a-f]{64}$/.test(parsed.hash)
    ) {
      return { kind: "json", rev: parsed.rev, hash: parsed.hash };
    }
  } catch {
    return null;
  }
  return null;
}

async function inspectRuntime(
  home: string,
  name: ToolName,
): Promise<"missing" | "ready" | "outdated" | "preserved"> {
  const target = join(home, OFFLINE_BASE, name);
  const info = await lstat(target).catch((e) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (!info) return "missing";
  if (!info.isDirectory()) return "preserved";

  const markerPath = join(target, MARKER);
  const markerInfo = await lstat(markerPath).catch((e) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (!markerInfo || !markerInfo.isFile()) return "preserved";
  const parsedMarker = parseRuntimeMarker(
    await readFile(markerPath, "utf8"),
    runtime[name].rev,
  );
  if (!parsedMarker) return "preserved";

  const diskFiles: Record<string, Buffer> = {};
  const pending = ["."];
  for (const sub of pending) {
    const entries = await readdir(join(target, sub), { withFileTypes: true });
    if (sub !== "." && entries.length === 0) return "preserved";
    for (const entry of entries) {
      const file = join(sub, entry.name).replaceAll("\\", "/");
      if (file === MARKER) continue;
      if (entry.isDirectory()) {
        pending.push(file);
        continue;
      }
      if (!entry.isFile()) return "preserved";
      diskFiles[file] = await readFile(join(target, file));
    }
  }

  const diskHash = computeRuntimeHash(diskFiles);
  const expectedHash = computeRuntimeHash(runtimeFiles(name));
  if (
    diskHash === expectedHash &&
    (parsedMarker.kind === "legacy" || parsedMarker.rev === runtime[name].rev)
  ) {
    return "ready";
  }
  if (parsedMarker.kind === "json" && diskHash === parsedMarker.hash) {
    return "outdated";
  }
  return "preserved";
}
const exists = async (path: string) =>
  lstat(path).then(
    () => true,
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    },
  );

function shellQuote(value: string) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

const HEADER = "#!/bin/sh\n# paseo-software-factory\n";

function offlineScript(name: ToolName) {
  return (
    HEADER +
    'export PYTHONPATH="$HOME/' +
    OFFLINE_BASE +
    "/" +
    name +
    '"\nexec python3 -B -m ' +
    toolModules[name] +
    '.cli "$@"\n'
  );
}

function localScript(name: ToolName, dir: string) {
  return (
    HEADER +
    "export PYTHONPATH=" +
    shellQuote(dir) +
    '\nexec python3 -B -c \'import os,runpy,sys;p=os.environ["PYTHONPATH"];sys.path=[p,*[x for x in sys.path if x not in ("",p)]];runpy.run_module("' +
    toolModules[name] +
    '.cli",run_name="__main__",alter_sys=True)\' "$@"\n'
  );
}

function scriptFor(source: ResolvedSource) {
  return source.mode === "local"
    ? localScript(source.name, source.dir)
    : offlineScript(source.name);
}

type ManagedScript = { mode: "offline" } | { mode: "local"; dir: string };

function parseManagedScript(text: string, name: ToolName): ManagedScript | null {
  if (text === offlineScript(name)) return { mode: "offline" };
  const prefix = HEADER + "export PYTHONPATH='";
  if (!text.startsWith(prefix)) return null;
  const mod = toolModules[name];
  const suffixes = [
    '\'\nexec python3 -B -c \'import os,runpy,sys;p=os.environ["PYTHONPATH"];sys.path=[p,*[x for x in sys.path if x not in ("",p)]];runpy.run_module("' +
      mod +
      '.cli",run_name="__main__",alter_sys=True)\' "$@"\n',
    "'\nexec python3 -B -c 'import os,runpy,sys;sys.path.insert(0,os.environ[\"PYTHONPATH\"]);runpy.run_module(\"" +
      mod +
      '.cli",run_name="__main__",alter_sys=True)\' "$@"\n',
    "'\nexec python3 -B -m " + mod + '.cli "$@"\n',
  ];
  for (const suffix of suffixes) {
    if (!text.endsWith(suffix)) continue;
    const quoted = text.slice(prefix.length, text.length - suffix.length);
    const dir = quoted.replace(/'\\''/g, "'");
    if (
      text ===
      HEADER + "export PYTHONPATH=" + shellQuote(dir) + suffix.slice(1)
    ) {
      return { mode: "local", dir };
    }
  }
  return null;
}

function matchesSource(parsed: ManagedScript | null, source: ResolvedSource) {
  if (!parsed) return false;
  if (source.mode === "offline") return parsed.mode === "offline";
  return parsed.mode === "local" && parsed.dir === source.dir;
}

async function readManagedScript(
  command: string,
  name: ToolName,
): Promise<ManagedScript | null> {
  if (!(await exists(command))) return null;
  const info = await lstat(command);
  if (!info.isFile()) return null;
  return parseManagedScript(await readFile(command, "utf8"), name);
}

async function ensureNoMismatchedScripts(
  bin: string,
  resolved: Record<ToolName, ResolvedSource>,
) {
  for (const name of toolNames) {
    const command = join(bin, name);
    const parsed = await readManagedScript(command, name);
    if (parsed && !matchesSource(parsed, resolved[name])) {
      throw new Error(
        `${name} 当前已由插件安装为其他来源，已保留原文件，请先按旧配置卸载后再切换：${command}`,
      );
    }
  }
}

async function writeStagedRuntime(parentDir: string, name: ToolName) {
  const files = runtimeFiles(name);
  await mkdir(parentDir, { recursive: true });
  const stage = await mkdtemp(join(parentDir, ".install-"));
  try {
    for (const [file, text] of Object.entries(files)) {
      const path = join(stage, file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text, { flag: "wx" });
    }
    await writeFile(
      join(stage, MARKER),
      JSON.stringify({
        rev: runtime[name].rev,
        hash: computeRuntimeHash(files),
      }) + "\n",
    );
    return stage;
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
}

export async function runtimeDir(
  home: string,
  name: ToolName,
  install: boolean,
) {
  const entry = toolEntries[name];
  const relative = OFFLINE_BASE + "/" + name;
  const target = join(home, relative);
  if (install && !(await exists(target))) {
    const stage = await writeStagedRuntime(dirname(target), name);
    try {
      await rename(stage, target);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  if (install && !(await exists(join(target, entry))))
    throw Error("运行时目录不完整，已保留：" + target);
  return relative;
}

async function replaceScript(path: string, text: string, mode: number) {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `.paseo-tmp-${randomBytes(6).toString("hex")}`);
  try {
    await writeFile(temp, text, { flag: "wx", mode });
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

async function createOnly(path: string, text: string, mode: number) {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, text, { flag: "wx", mode });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
}

type RunOptions = {
  cwd: string;
  timeout: number;
  env: NodeJS.ProcessEnv;
};

async function verifyCommand(
  command: string,
  name: ToolName,
  options: RunOptions,
) {
  try {
    const { stdout } = await run(command, ["--help"], options);
    if (!stdout.includes(name === "software-factory" ? "doctor" : "preflight"))
      throw new Error();
  } catch {
    throw new Error(name + " 无法运行，已保留原文件，请检查 " + command);
  }
}

export async function rollbackRuntimeSwap(
  target: string,
  runtimeBackup: string | null,
  runtimeSwapped: boolean,
): Promise<string | null> {
  if (runtimeSwapped) {
    await rm(target, { recursive: true, force: true }).catch(() => {});
    if (runtimeBackup) {
      try {
        await rename(runtimeBackup, target);
      } catch {
        return `已保留旧版备份供恢复：${runtimeBackup}`;
      }
    }
    return null;
  }
  if (runtimeBackup) {
    const occupied = await exists(target).catch(() => true);
    if (!occupied) {
      try {
        await rename(runtimeBackup, target);
        return null;
      } catch {
        return `无法自动恢复旧版备份，已保留供恢复：${runtimeBackup}`;
      }
    }
    return `目标目录已被占用，已保留旧版备份供恢复：${runtimeBackup}`;
  }
  return null;
}

async function updateTool(
  home: string,
  command: string,
  name: ToolName,
  source: ResolvedSource,
  expected: string,
  options: RunOptions,
): Promise<boolean> {
  const beforeParsed = await readManagedScript(command, name);
  if (!beforeParsed) return false;
  const beforeMismatched = !matchesSource(beforeParsed, source);
  const beforeRuntime =
    source.mode === "offline" ? await inspectRuntime(home, name) : null;
  const canUpdate =
    (beforeMismatched &&
      (source.mode === "local" || beforeRuntime !== "preserved")) ||
    (!beforeMismatched &&
      source.mode === "offline" &&
      beforeRuntime === "outdated");
  if (!canUpdate) return false;

  const oldScript = await readFile(command, "utf8");
  const target = join(home, OFFLINE_BASE, name);
  let runtimeBackup: string | null = null;
  let runtimeSwapped = false;
  let scriptReplaced = false;
  try {
    if (
      source.mode === "offline" &&
      (beforeRuntime === "missing" || beforeRuntime === "outdated")
    ) {
      const stage = await writeStagedRuntime(dirname(target), name);
      try {
        if (beforeRuntime === "outdated") {
          const backupPath = join(
            dirname(target),
            `.backup-${randomBytes(6).toString("hex")}`,
          );
          await rename(target, backupPath);
          runtimeBackup = backupPath;
        }
        await rename(stage, target);
        runtimeSwapped = true;
      } catch (error) {
        await rm(stage, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    }
    if (beforeMismatched) {
      await replaceScript(command, expected, 0o755);
      scriptReplaced = true;
    }
    await verifyCommand(command, name, options);
  } catch (error) {
    if (scriptReplaced) {
      await replaceScript(command, oldScript, 0o755).catch(() => {});
    }
    const recoveryNote = await rollbackRuntimeSwap(
      target,
      runtimeBackup,
      runtimeSwapped,
    );
    if (recoveryNote) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new Error(`${msg}（${recoveryNote}）`);
    }
    throw error;
  }

  // 提交点之后（新版已验证可用）：单独清理备份和旧运行时，失败不回滚新版，仅报告残留路径。
  const leftovers: string[] = [];
  if (runtimeBackup) {
    try {
      await rm(runtimeBackup, { recursive: true, force: true });
    } catch {
      leftovers.push(runtimeBackup);
    }
  }
  if (
    beforeMismatched &&
    beforeParsed.mode === "offline" &&
    source.mode === "local"
  ) {
    try {
      await removeRuntime(home, name);
    } catch {
      leftovers.push(target);
    }
  }
  if (leftovers.length > 0) {
    throw new Error(
      `${name} 新版已生效，但清理旧文件失败，请手动检查残留路径：${leftovers.join("、")}`,
    );
  }
  return true;
}

export async function installKit(
  home: string,
  action: "status" | "install" | "update" | "uninstall",
) {
  const install = action === "install";
  const update = action === "update";
  const bin = join(home, ".local/bin");
  const options: RunOptions = {
    cwd: home,
    timeout: 10000,
    env: {
      ...process.env,
      HOME: home,
      PYTHONPATH: "",
      PYTHONDONTWRITEBYTECODE: "1",
    },
  };
  const resolved = await resolveAllSources(home, {
    validate: install || update,
  });
  if (install || update)
    await run(
      "python3",
      ["-c", "import sys;sys.exit(sys.version_info < (3,10))"],
      options,
    ).catch(() => {
      throw new Error("请先安装 Python 3.10 或更高版本。");
    });
  if (install) {
    await ensureNoMismatchedScripts(bin, resolved);
  }
  const commands: string[] = [];
  const managed: string[] = [];
  const outdated: string[] = [];
  const updated: string[] = [];
  for (const name of toolNames) {
    const source = resolved[name];
    const command = join(bin, name);
    const expected = scriptFor(source);
    if (install) {
      if (source.mode === "offline") {
        await runtimeDir(home, name, true);
      }
      await createOnly(command, expected, 0o755);
      await verifyCommand(command, name, options);
    } else if (update) {
      if (await updateTool(home, command, name, source, expected, options)) {
        updated.push(name);
      }
    }
    const parsed = await readManagedScript(command, name);
    const mismatched = Boolean(parsed && !matchesSource(parsed, source));
    if (parsed && !mismatched) {
      if (action === "uninstall") {
        await unlink(command);
        if (parsed.mode === "offline") {
          await removeRuntime(home, name);
        }
      } else managed.push(name);
    }
    if (action !== "uninstall" && parsed) {
      if (mismatched) {
        if (
          source.mode === "local" ||
          (await inspectRuntime(home, name)) !== "preserved"
        ) {
          outdated.push(name);
        }
      } else if (
        source.mode === "offline" &&
        (await inspectRuntime(home, name)) === "outdated"
      ) {
        outdated.push(name);
      }
    }
    if (
      !mismatched &&
      (await exists(join(source.dir, toolEntries[name]))) &&
      (await access(command, 1).then(
        () => true,
        () => false,
      ))
    )
      commands.push(name);
  }
  const config = join(home, ".config/software-factory/repos.json");
  if (install) {
    const defaults = {
      whiteboard: { theme: "dark", follow_client: true },
      csr: { home: resolved["code-swarm-review"].displayPath },
      runner: { models: { flash: {}, pro: {}, cross_validation: {} } },
    };
    await createOnly(
      config,
      JSON.stringify({ version: 1, defaults, repos: {} }, null, 2) + "\n",
      0o600,
    );
  }
  return {
    managed,
    commands,
    outdated,
    updated,
    configured: await exists(config),
    onPath: process.env.PATH?.split(":").includes(bin) ?? false,
    sources: {
      "software-factory": {
        mode: resolved["software-factory"].mode,
        path: resolved["software-factory"].displayPath,
      },
      "code-swarm-review": {
        mode: resolved["code-swarm-review"].mode,
        path: resolved["code-swarm-review"].displayPath,
      },
    },
  };
}

// Remove only the unchanged, private snapshot. Never traverse a development checkout.
async function removeRuntime(home: string, name: ToolName) {
  const state = await inspectRuntime(home, name);
  if (state === "ready" || state === "outdated") {
    await rm(join(home, OFFLINE_BASE, name), { recursive: true });
  }
}
