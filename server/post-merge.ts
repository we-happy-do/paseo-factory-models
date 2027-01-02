import { readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, resolve } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { RpcInput } from "@getpaseo/plugin";
import {
  postMergeRpc,
  type PostMergeState,
  type PostMergeTarget,
} from "../shared/post-merge";
import { CONFIG_CONFLICT, configVersion, writeConfig } from "./config";
import { projects } from "./projects";

type ProjectsApi = PluginHandlerContext["paseo"]["projects"];
type JsonRecord = Record<string, unknown>;

const SAFE_SHELL_ARG = /^[a-zA-Z0-9_@%+=:,./~-]+$/;

function isPlainObject(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function shellQuote(arg: string): string {
  if (arg === "") return "''";
  if (SAFE_SHELL_ARG.test(arg)) return arg;
  return "'" + arg.replace(/'/g, "'\\''") + "'";
}

export function formatCommands(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length === 0) continue;
    if (!item.every((part): part is string => typeof part === "string")) {
      continue;
    }
    if (item.length === 3 && item[0] === "bash" && item[1] === "-lc") {
      const cmd = item[2].trim();
      if (cmd) result.push(cmd);
      continue;
    }
    const line = item.map(shellQuote).join(" ").trim();
    if (line) result.push(line);
  }
  return result;
}

export function parseCommandLines(lines: string[]): string[][] {
  return lines
    .flatMap((line) => line.split(/\r?\n/))
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => ["bash", "-lc", line]);
}

async function normalizePath(home: string, raw: string): Promise<string | null> {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let expanded: string;
  if (trimmed === "~") {
    expanded = resolve(home);
  } else if (trimmed.startsWith("~/")) {
    expanded = resolve(home, trimmed.slice(2));
  } else if (isAbsolute(trimmed)) {
    expanded = resolve(trimmed);
  } else {
    return null;
  }
  return realpath(expanded).catch(() => expanded);
}

function generateRepoKey(repos: JsonRecord, rootPath: string): string {
  const rawBase = basename(rootPath)
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = !rawBase || rawBase === "defaults" ? "repo" : rawBase;
  if (!(base in repos)) return base;
  let i = 2;
  while (`${base}-${i}` in repos) i++;
  return `${base}-${i}`;
}

async function buildTargets(
  config: JsonRecord,
  home: string,
  projectsApi?: ProjectsApi,
): Promise<PostMergeTarget[]> {
  const normHome = await realpath(resolve(home)).catch(() => resolve(home));
  const defaultsObj = isPlainObject(config.defaults) ? config.defaults : {};
  const defaultsTarget: PostMergeTarget = {
    key: "defaults",
    kind: "defaults",
    label: "全局默认",
    commands: formatCommands(defaultsObj.post_merge_commands),
    overridesDefault: false,
  };

  let paseoList: Array<{ id: string; label: string; path: string }> = [];
  if (projectsApi) {
    paseoList = await projects(projectsApi).catch(() => []);
  }

  const paseoByNorm = new Map<
    string,
    { id: string; label: string; path: string }
  >();
  for (const item of paseoList) {
    const norm = await normalizePath(home, item.path);
    if (!norm || norm === "/" || norm === normHome) continue;
    if (!paseoByNorm.has(norm)) {
      paseoByNorm.set(norm, item);
    }
  }

  const targets: PostMergeTarget[] = [defaultsTarget];
  const seenPaths = new Set<string>();
  const reposObj = isPlainObject(config.repos) ? config.repos : {};

  for (const [repoName, entry] of Object.entries(reposObj)) {
    if (!isPlainObject(entry)) continue;
    const rawRoot = typeof entry.root === "string" ? entry.root.trim() : "";
    const norm = rawRoot ? await normalizePath(home, rawRoot) : null;
    const matched = norm ? paseoByNorm.get(norm) : undefined;
    if (norm) seenPaths.add(norm);
    targets.push({
      key: "repo:" + repoName,
      kind: "repo",
      label: matched?.label || repoName,
      root: rawRoot || undefined,
      commands: formatCommands(entry.post_merge_commands),
      overridesDefault: Array.isArray(entry.post_merge_commands),
    });
  }

  for (const [norm, item] of paseoByNorm.entries()) {
    if (seenPaths.has(norm)) continue;
    seenPaths.add(norm);
    targets.push({
      key: "paseo:" + item.id,
      kind: "repo",
      label: item.label || basename(norm),
      root: item.path,
      commands: [],
      overridesDefault: false,
    });
  }

  return targets;
}

export async function configurePostMerge(
  path: string,
  home: string,
  projectsApi: ProjectsApi | undefined,
  input: RpcInput<typeof postMergeRpc>,
): Promise<PostMergeState> {
  const { save } = postMergeRpc.input.parse(input);
  const raw = await readFile(path, "utf8").catch(() => {
    throw Error("无法读取 repos.json。首次使用请先在下方一键安装。");
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw Error("repos.json 格式错误");
  }
  if (!isPlainObject(parsed)) {
    throw Error("repos.json 格式错误");
  }
  const config = parsed;
  if (save && save.version !== configVersion(raw)) {
    throw Error(CONFIG_CONFLICT);
  }

  let changed = false;
  if (save) {
    const nextCommands = parseCommandLines(save.lines);
    if (save.targetKey === "defaults") {
      if (!isPlainObject(config.defaults)) config.defaults = {};
      const defaultsObj = config.defaults as JsonRecord;
      const prevJson = JSON.stringify(defaultsObj.post_merge_commands ?? null);
      const nextJson = JSON.stringify(nextCommands);
      if (prevJson !== nextJson) {
        defaultsObj.post_merge_commands = nextCommands;
        changed = true;
      }
    } else if (save.targetKey.startsWith("repo:")) {
      const repoName = save.targetKey.slice("repo:".length);
      const reposObj = isPlainObject(config.repos) ? config.repos : null;
      const entry = reposObj && isPlainObject(reposObj[repoName]) ? reposObj[repoName] : null;
      if (!entry) {
        throw Error("未找到对应的仓库配置，请刷新后重试。");
      }
      if (nextCommands.length === 0) {
        if ("post_merge_commands" in entry) {
          delete entry.post_merge_commands;
          changed = true;
        }
      } else {
        const prevJson = JSON.stringify(entry.post_merge_commands ?? null);
        const nextJson = JSON.stringify(nextCommands);
        if (prevJson !== nextJson) {
          entry.post_merge_commands = nextCommands;
          changed = true;
        }
      }
    } else if (save.targetKey.startsWith("paseo:")) {
      const normHome = await realpath(resolve(home)).catch(() => resolve(home));
      const rawRoot = typeof save.root === "string" ? save.root.trim() : "";
      const normRoot = await normalizePath(home, rawRoot);
      if (!normRoot || normRoot === "/" || normRoot === normHome) {
        throw Error("不能将主目录、系统根目录或无效路径作为项目目录。");
      }
      // Check if already registered under repos by normalized path
      if (!isPlainObject(config.repos)) config.repos = {};
      const reposObj = config.repos as JsonRecord;
      let existingEntry: JsonRecord | null = null;
      for (const entry of Object.values(reposObj)) {
        if (!isPlainObject(entry) || typeof entry.root !== "string") continue;
        const entryNorm = await normalizePath(home, entry.root);
        if (entryNorm && entryNorm === normRoot) {
          existingEntry = entry;
          break;
        }
      }
      if (existingEntry) {
        if (nextCommands.length === 0) {
          if ("post_merge_commands" in existingEntry) {
            delete existingEntry.post_merge_commands;
            changed = true;
          }
        } else {
          const prevJson = JSON.stringify(
            existingEntry.post_merge_commands ?? null,
          );
          const nextJson = JSON.stringify(nextCommands);
          if (prevJson !== nextJson) {
            existingEntry.post_merge_commands = nextCommands;
            changed = true;
          }
        }
      } else if (nextCommands.length > 0) {
        const repoKey = generateRepoKey(reposObj, normRoot);
        reposObj[repoKey] = {
          root: rawRoot,
          post_merge_commands: nextCommands,
        };
        changed = true;
      }
    } else {
      throw Error("未知的配置范围，请刷新后重试。");
    }
  }

  const saved = changed ? await writeConfig(path, raw, config, true) : raw;
  const targets = await buildTargets(config, home, projectsApi);
  return {
    version: configVersion(saved),
    targets,
  };
}
