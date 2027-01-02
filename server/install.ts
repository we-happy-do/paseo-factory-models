import { execFile } from "node:child_process";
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

export async function runtimeDir(
  home: string,
  name: ToolName,
  install: boolean,
) {
  const entry = toolEntries[name];
  const relative = OFFLINE_BASE + "/" + name;
  const target = join(home, relative);
  if (install && !(await exists(target))) {
    const files: Record<string, string> = JSON.parse(
      gunzipSync(Buffer.from(runtime[name].content, "base64")).toString("utf8"),
    );
    await mkdir(dirname(target), { recursive: true });
    const stage = await mkdtemp(join(dirname(target), ".install-"));
    try {
      for (const [file, text] of Object.entries(files)) {
        const path = join(stage, file);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, text, { flag: "wx" });
      }
      await writeFile(join(stage, ".paseo-software-factory"), runtime[name].rev);
      await rename(stage, target);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  if (install && !(await exists(join(target, entry))))
    throw Error("运行时目录不完整，已保留：" + target);
  return relative;
}

async function createOnly(path: string, text: string, mode: number) {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, text, { flag: "wx", mode });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
}

export async function installKit(
  home: string,
  action: "status" | "install" | "uninstall",
) {
  const install = action === "install";
  const bin = join(home, ".local/bin");
  const options = {
    cwd: home,
    timeout: 10000,
    env: {
      ...process.env,
      HOME: home,
      PYTHONPATH: "",
      PYTHONDONTWRITEBYTECODE: "1",
    },
  };
  const resolved = await resolveAllSources(home, { validate: install });
  if (install)
    await run(
      "python3",
      ["-c", "import sys;sys.exit(sys.version_info < (3,10))"],
      options,
    ).catch(() => {
      throw Error("请先安装 Python 3.10 或更高版本。");
    });
  if (install) {
    await ensureNoMismatchedScripts(bin, resolved);
  }
  const commands: string[] = [];
  const managed: string[] = [];
  for (const name of toolNames) {
    const source = resolved[name];
    if (source.mode === "offline") {
      await runtimeDir(home, name, install);
    }
    const command = join(bin, name);
    const expected = scriptFor(source);
    if (install) {
      await createOnly(command, expected, 0o755);
      try {
        const { stdout } = await run(command, ["--help"], options);
        if (
          !stdout.includes(name === "software-factory" ? "doctor" : "preflight")
        )
          throw new Error();
      } catch {
        throw new Error(name + " 无法运行，已保留原文件，请检查 " + command);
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
  const target = join(home, OFFLINE_BASE, name);
  const marker = ".paseo-software-factory";
  if (!(await exists(target)) || !(await lstat(target)).isDirectory()) return;
  const files: Record<string, string> = JSON.parse(
    gunzipSync(Buffer.from(runtime[name].content, "base64")).toString("utf8"),
  );
  files[marker] = runtime[name].rev;
  const entries = await readdir(target, {
    recursive: true,
    withFileTypes: true,
  });
  const seen = new Set<string>();
  for (const item of entries) {
    const file = join(item.parentPath, item.name).slice(target.length + 1);
    if (
      item.isDirectory() &&
      Object.keys(files).some((f) => f.startsWith(file + "/"))
    )
      continue;
    if (
      !item.isFile() ||
      !Object.hasOwn(files, file) ||
      (await readFile(join(target, file), "utf8")) !== files[file]
    )
      return;
    seen.add(file);
  }
  if (seen.size === Object.keys(files).length)
    await rm(target, { recursive: true });
}
