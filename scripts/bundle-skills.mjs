import { isUtf8 } from "node:buffer";
// Only package the shared distribution, never local settings or credentials.
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

const OFFLINE_BASE = ".local/share/paseo-software-factory";
const CONFIG_KEYS = {
  "software-factory": "factory",
  "code-swarm-review": "csr",
};
const ENV_KEYS = {
  "software-factory": "PFM_FACTORY",
  "code-swarm-review": "PFM_CSR",
};

export const coreNames = [
  "factory-deliver",
  "factory-simplify",
  "factory-retro",
  "factory-whiteboard",
  "csr-swarm-review",
  "csr-pr-comment-resolver",
];

export function resolveRepoFromConfig(name, home = homedir()) {
  const key = CONFIG_KEYS[name];
  if (!key) return null;
  try {
    const raw = readFileSync(
      join(home, ".config/software-factory/repos.json"),
      "utf8",
    );
    const config = JSON.parse(raw);
    const configured = config?.defaults?.[key]?.home;
    if (typeof configured !== "string" || !configured.trim()) return null;
    const trimmed = configured.trim().replace(/\/+$/, "") || "/";
    let dir;
    if (trimmed === "~") dir = resolve(home);
    else if (trimmed.startsWith("~/")) dir = resolve(home, trimmed.slice(2));
    else if (isAbsolute(trimmed)) dir = resolve(trimmed);
    else return null;
    if (dir === resolve(home, OFFLINE_BASE, name)) return null;
    return existsSync(join(dir, ".git")) ? dir : null;
  } catch {
    return null;
  }
}

function resolveLocalRepo(name, home = homedir()) {
  const envDir = process.env[ENV_KEYS[name]]?.trim();
  if (envDir) return envDir;
  const fromConfig = resolveRepoFromConfig(name, home);
  if (fromConfig) return fromConfig;
  const fallback = join(home, "code", name);
  return existsSync(join(fallback, ".git")) ? fallback : null;
}

function collectCore() {
  const home = homedir();
  const homeRepoSkills = join(home, "code/home_repo/.agents/skills");
  const repos = {
    "software-factory": resolveLocalRepo("software-factory", home),
    "code-swarm-review": resolveLocalRepo("code-swarm-review", home),
  };
  const core = {};
  for (const name of coreNames) {
    const tool = name.startsWith("factory-")
      ? "software-factory"
      : "code-swarm-review";
    const fromRepo = repos[tool] ? join(repos[tool], "skills", name) : null;
    const shared = join(homeRepoSkills, name);
    const dir =
      fromRepo && existsSync(join(fromRepo, "SKILL.md")) ? fromRepo : shared;
    const files = {};
    for (const entry of readdirSync(dir, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (entry.isDirectory()) continue;
      if (!entry.isFile() || !entry.name.endsWith(".md"))
        throw Error("请先核对新增的非 Markdown 文件：" + entry.name);
      const path = join(entry.parentPath, entry.name);
      files[path.slice(dir.length + 1)] = readFileSync(path, "utf8");
    }
    if (!files["SKILL.md"]?.includes("name: " + name)) throw Error(name);
    core[name] = files;
  }
  return core;
}

function collect(dir, files, prefix = "") {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = entry.name;
    if (
      [
        ".git",
        "node_modules",
        ".paseo-software-factory",
        ".config.json",
      ].includes(name) ||
      name.startsWith(".env") ||
      /\.(key|pem)$/.test(name)
    )
      continue;
    const path = join(dir, name);
    const relative = prefix + name;
    if (entry.isDirectory()) collect(path, files, relative + "/");
    else if (entry.isFile()) {
      const bytes = readFileSync(path);
      if (bytes.includes(0) || !isUtf8(bytes)) continue;
      files[relative] = {
        content: bytes.toString("utf8"),
        executable: !!(statSync(path).mode & 0o111),
      };
    }
  }
}

export function bundleSkills() {
  const core = collectCore();
  const base = process.env.PFM_SUPERPOWERS;
  const suite = existsSync(join(base, "using-superpowers", "SKILL.md"))
    ? base
    : join(base, "skills");
  const superpowers = {};
  for (const name of process.env.PFM_LOCAL_SUITE?.split(",") ??
    readdirSync(suite)) {
    const dir = join(suite, name);
    if (
      !/^[a-z0-9-]+$/.test(name) ||
      coreNames.includes(name) ||
      !existsSync(join(dir, "SKILL.md"))
    )
      continue;
    const files = {};
    collect(dir, files);
    if (!files["SKILL.md"]?.content.includes("name: " + name)) throw Error(name);
    superpowers[name] = files;
  }
  if (!superpowers["using-superpowers"]) throw Error("缺少 using-superpowers");
  const bundle = {
    core,
    superpowers,
    source: "https://github.com/obra/superpowers",
  };
  writeFileSync(
    new URL("../server/skills.json", import.meta.url),
    JSON.stringify(bundle, null, 2) + "\n",
  );
}

if (process.argv[1] === import.meta.filename) bundleSkills();
