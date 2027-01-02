import {
  lstat,
  readdir,
  chmod,
  realpath,
  unlink,
  rmdir,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import bundle from "./skills.json";
import type { ToolName } from "./sources";

type Files = Record<string, { content: string; executable: boolean }>;
const marker = ".paseo-software-factory";

async function inspect(
  dir: string,
  files: Files,
  dirs: Set<string>,
): Promise<"ready" | "missing" | "preserved"> {
  const stat = await lstat(dir).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!stat) return "missing";
  if (!stat.isDirectory()) return "preserved";
  // Check parents before descendants, never traversing a replacement symlink.
  let seen = 0;
  const pending = ["."];
  for (const sub of pending) {
    for (const entry of await readdir(join(dir, sub), {
      withFileTypes: true,
    })) {
      const file = join(sub, entry.name);
      if (entry.isDirectory() && dirs.has(file)) {
        pending.push(file);
        continue;
      }
      if (!entry.isFile() || !Object.hasOwn(files, file)) return "preserved";
      const target = join(dir, file);
      const expected = files[file];
      const mode = (await lstat(target)).mode;
      if (
        (expected.executable
          ? (mode & 0o7777) !== 0o755
          : (mode & 0o111) !== 0) ||
        !(await readFile(target)).equals(Buffer.from(expected.content))
      )
        return "preserved";
      seen++;
    }
  }
  return seen === Object.keys(files).length ? "ready" : "preserved";
}

// Recognize complete local variants without treating them as owned by the plugin.
async function localSkill(
  root: string,
  name: string,
  files: Files,
  superpower: boolean,
) {
  const dir = join(root, name);
  try {
    const resolved = await realpath(dir);
    const repoSource = join(dirname(dirname(root)), "skills", name);
    if (!superpower && resolved !== dir && resolved !== repoSource)
      return false;
    for (const file of Object.keys(files)) {
      const target = join(resolved, file);
      if ((await realpath(target)) !== target) return false;
      const info = await lstat(target);
      if (!info.isFile() || !info.size) return false;
    }
    const text = await readFile(join(resolved, "SKILL.md"), "utf8");
    const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    return (
      header?.match(/^name:[ \t]*["']?([a-z0-9-]+)["']?[ \t]*$/m)?.[1] === name
    );
  } catch {
    return false;
  }
}

async function readLocalSkill(
  dir: string,
): Promise<Record<string, string> | null> {
  const hasSkill = await lstat(join(dir, "SKILL.md")).then(
    (info) => info.isFile(),
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    },
  );
  if (!hasSkill) return null;
  const files: Record<string, string> = {};
  for (const entry of await readdir(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const full = join(entry.parentPath, entry.name);
    files[full.slice(dir.length + 1).replaceAll("\\", "/")] = await readFile(
      full,
      "utf8",
    );
  }
  if (!Object.hasOwn(files, "SKILL.md")) return null;
  return files;
}

export async function skills(
  root: string,
  action: "status" | "install" | "uninstall",
  factoryPath = "~/code/software-factory",
  suite: "core" | "superpowers" = "core",
  localRepos?: Partial<Record<ToolName, string>>,
) {
  const result: {
    installed: string[];
    ready: string[];
    missing: string[];
    preserved: string[];
    managed: string[];
  } = { installed: [], managed: [], ready: [], missing: [], preserved: [] };
  const selected: Record<string, Files> = {};
  if (suite === "superpowers") {
    Object.assign(selected, bundle.superpowers);
  } else {
    for (const [name, original] of Object.entries(bundle.core)) {
      const tool: ToolName = name.startsWith("factory-")
        ? "software-factory"
        : "code-swarm-review";
      const localDir = localRepos?.[tool];
      const sourceFiles =
        (localDir ? await readLocalSkill(join(localDir, "skills", name)) : null) ??
        original;
      selected[name] = Object.fromEntries(
        Object.entries(sourceFiles).map(([file, text]) => [
          file,
          {
            content: text.replaceAll("~/code/software-factory", factoryPath),
            executable: false,
          },
        ]),
      );
    }
  }
  for (const [name, files] of Object.entries(selected)) {
    const dir = join(root, name);
    const owned = {
      ...files,
      [marker]: { content: name + "\n", executable: false },
    };
    const dirs = new Set(["."]);
    for (const file of Object.keys(files)) {
      let parent = ".";
      for (const part of file.split("/").slice(0, -1)) {
        parent = join(parent, part);
        dirs.add(parent);
      }
    }
    let state = await inspect(dir, owned, dirs);
    if (action === "uninstall" && state === "ready") {
      for (const file of Object.keys(owned)) await unlink(join(dir, file));
      for (const sub of [...dirs].reverse()) await rmdir(join(dir, sub));
      state = "missing";
    }
    if (action === "install" && state === "missing") {
      await mkdir(root, { recursive: true });
      const stage = await mkdtemp(join(root, ".factory-install-"));
      try {
        for (const [file, { content, executable }] of Object.entries(owned)) {
          const path = join(stage, file);
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, content, { flag: "wx" });
          if (executable) await chmod(path, 0o755);
        }
        if ((await inspect(dir, owned, dirs)) === "missing")
          await rename(stage, dir);
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
      state = await inspect(dir, owned, dirs);
    }
    if (state === "ready") result.managed.push(name);
    if (
      state === "ready" ||
      (state === "preserved" &&
        (await localSkill(root, name, files, suite === "superpowers")))
    )
      result.installed.push(name);
    result[state].push(name);
  }
  return { ...result, total: Object.keys(selected).length };
}
