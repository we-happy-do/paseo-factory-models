import { isUtf8 } from "node:buffer";
// Only package the shared distribution, never local settings or credentials.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { existsSync, statSync } from "node:fs";
const root = join(homedir(), "code/home_repo/.agents/skills");
export const coreNames = [
  "factory-deliver",
  "factory-simplify",
  "factory-retro",
  "factory-whiteboard",
  "csr-swarm-review",
  "csr-pr-comment-resolver",
];

function collectCore() {
  const core = {};
  for (const name of coreNames) {
    const factory = name.startsWith("factory-");
    const shared = join(root, name);
    const dir = existsSync(join(shared, "SKILL.md"))
      ? shared
      : join(
          factory ? process.env.PFM_FACTORY : process.env.PFM_CSR,
          "skills",
          name,
        );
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
