// Only package the shared distribution, never local settings or credentials.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
const root = join(homedir(), "code/home_repo/.agents/skills");
const names = [
  "factory-deliver",
  "factory-simplify",
  "factory-retro",
  "csr-swarm-review",
  "csr-pr-comment-resolver",
];
const bundle = {};
for (const name of names) {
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
  bundle[name] = files;
}
writeFileSync(
  new URL("../server/skills.json", import.meta.url),
  JSON.stringify(bundle, null, 2) + "\n",
);
