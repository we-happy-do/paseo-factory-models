import { readFile, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

export const toolNames = ["software-factory", "code-swarm-review"] as const;
export type ToolName = (typeof toolNames)[number];
export type SourceMode = "offline" | "local";

export const OFFLINE_BASE = ".local/share/paseo-software-factory";
export const toolModules: Record<ToolName, string> = {
  "software-factory": "factory",
  "code-swarm-review": "core",
};
export const toolEntries: Record<ToolName, string> = {
  "software-factory": "factory/cli.py",
  "code-swarm-review": "core/cli.py",
};

const configKeys: Record<ToolName, "factory" | "csr"> = {
  "software-factory": "factory",
  "code-swarm-review": "csr",
};

export type ResolvedSource = {
  name: ToolName;
  mode: SourceMode;
  dir: string;
  displayPath: string;
};

async function readReposConfig(home: string): Promise<Record<string, unknown>> {
  const path = join(home, ".config/software-factory/repos.json");
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(
      `无法读取 ~/.config/software-factory/repos.json：${e instanceof Error ? e.message : String(e)}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "~/.config/software-factory/repos.json 解析失败（JSON 格式无效），已停止操作以保留现场。",
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      "~/.config/software-factory/repos.json 格式无效（根节点须为 JSON 对象），已停止操作以保留现场。",
    );
  }
  return parsed as Record<string, unknown>;
}

function getConfiguredHome(
  config: Record<string, unknown>,
  name: ToolName,
): string {
  const defaults = config.defaults;
  if (!defaults || typeof defaults !== "object" || Array.isArray(defaults)) {
    return "";
  }
  const section = (defaults as Record<string, unknown>)[configKeys[name]];
  if (!section || typeof section !== "object" || Array.isArray(section)) {
    return "";
  }
  const raw = (section as Record<string, unknown>).home;
  return typeof raw === "string" ? raw.trim() : "";
}

function expandPath(
  home: string,
  name: ToolName,
  raw: string,
): { dir: string; displayPath: string } {
  const trimmed = raw.replace(/\/+$/, "") || "/";
  if (trimmed === "~") {
    return { dir: resolve(home), displayPath: "~" };
  }
  if (trimmed.startsWith("~/")) {
    return {
      dir: resolve(home, trimmed.slice(2)),
      displayPath: trimmed,
    };
  }
  if (isAbsolute(trimmed)) {
    const abs = resolve(trimmed);
    return { dir: abs, displayPath: abs };
  }
  throw Error(
    `${name} 本地源码路径配置无效（${raw}）：请使用绝对路径或以 ~/ 开头的路径。`,
  );
}

async function isDir(path: string): Promise<boolean> {
  return stat(path).then(
    (info) => info.isDirectory(),
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    },
  );
}

async function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (info) => info.isFile(),
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    },
  );
}

async function resolveFromConfig(
  home: string,
  config: Record<string, unknown>,
  name: ToolName,
  options?: { validate?: boolean },
): Promise<ResolvedSource> {
  const offlineDir = resolve(home, OFFLINE_BASE, name);
  const offlineDisplay = "~/" + OFFLINE_BASE + "/" + name;
  const raw = getConfiguredHome(config, name);
  if (!raw) {
    return {
      name,
      mode: "offline",
      dir: offlineDir,
      displayPath: offlineDisplay,
    };
  }
  const expanded = expandPath(home, name, raw);
  if (expanded.dir === offlineDir) {
    return {
      name,
      mode: "offline",
      dir: offlineDir,
      displayPath: offlineDisplay,
    };
  }
  if (options?.validate) {
    const entry = toolEntries[name];
    if (!(await isDir(expanded.dir))) {
      throw Error(
        `${name} 本地源码路径不存在或不是目录（${raw}），请检查 ~/.config/software-factory/repos.json。`,
      );
    }
    if (!(await isFile(join(expanded.dir, entry)))) {
      throw Error(
        `${name} 本地源码路径无效（${raw}），缺少入口文件 ${entry}，请检查 ~/.config/software-factory/repos.json。`,
      );
    }
  }
  return {
    name,
    mode: "local",
    dir: expanded.dir,
    displayPath: expanded.displayPath,
  };
}

export async function resolveSource(
  home: string,
  name: ToolName,
  options?: { validate?: boolean },
): Promise<ResolvedSource> {
  const config = await readReposConfig(home);
  return resolveFromConfig(home, config, name, options);
}

export async function resolveAllSources(
  home: string,
  options?: { validate?: boolean },
): Promise<Record<ToolName, ResolvedSource>> {
  const config = await readReposConfig(home);
  const result = {} as Record<ToolName, ResolvedSource>;
  for (const name of toolNames) {
    result[name] = await resolveFromConfig(home, config, name, options);
  }
  return result;
}
