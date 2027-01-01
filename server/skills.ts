import {
  lstat,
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

async function inspect(
  dir: string,
  files: Record<string, string>,
): Promise<"ready" | "missing" | "preserved"> {
  const stat = await lstat(dir).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!stat) return "missing";
  if (!stat.isDirectory()) return "preserved";
  for (const [file, content] of Object.entries(files)) {
    const target = join(dir, file);
    for (const path of new Set([dirname(target), target])) {
      const info = await lstat(path).catch(() => null);
      if (
        !info ||
        info.isSymbolicLink() ||
        (path === target ? !info.isFile() : !info.isDirectory())
      )
        return "preserved";
    }
    if ((await readFile(target, "utf8")) !== content) return "preserved";
  }
  return "ready";
}

// Recognize complete local variants without treating them as owned by the plugin.
async function localSkill(
  root: string,
  name: string,
  files: Record<string, string>,
) {
  const dir = join(root, name);
  try {
    const resolved = await realpath(dir);
    const repoSource = join(dirname(dirname(root)), "skills", name);
    if (resolved !== dir && resolved !== repoSource) return false;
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

export async function skills(
  root: string,
  action: "status" | "install" | "uninstall",
  factoryPath = "~/code/software-factory",
) {
  const result: {
    installed: string[];
    ready: string[];
    missing: string[];
    preserved: string[];
    managed: string[];
  } = { installed: [], managed: [], ready: [], missing: [], preserved: [] };
  for (const [name, original] of Object.entries(bundle)) {
    const files = Object.fromEntries(
      Object.entries(original).map(([file, text]) => [
        file,
        text.replaceAll("~/code/software-factory", factoryPath),
      ]),
    );
    const dir = join(root, name);
    const marker = ".paseo-factory-models";
    const owned = { ...files, [marker]: name + "\n" };
    let state = await inspect(dir, files);
    if (
      action === "uninstall" &&
      state === "ready" &&
      (await inspect(dir, owned)) === "ready"
    ) {
      for (const file of Object.keys(owned)) await unlink(join(dir, file));
      for (const sub of [
        ...(Object.keys(files).some((f) => f.startsWith("references/"))
          ? [join(dir, "references")]
          : []),
        dir,
      ]) {
        await rmdir(sub).catch((e) => {
          if (!["ENOENT", "ENOTEMPTY", "ENOTDIR"].includes(e.code)) throw e;
        });
      }
      state = await inspect(dir, files);
    }
    if (action === "install" && state === "missing") {
      await mkdir(root, { recursive: true });
      const stage = await mkdtemp(join(root, ".factory-install-"));
      try {
        for (const [file, content] of Object.entries(owned)) {
          const path = join(stage, file);
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, content, { flag: "wx" });
        }
        if ((await inspect(dir, files)) === "missing") await rename(stage, dir);
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
      state = await inspect(dir, files);
    }
    if (state === "ready" && (await inspect(dir, owned)) === "ready")
      result.managed.push(name);
    if (
      state === "ready" ||
      (state === "preserved" && (await localSkill(root, name, files)))
    )
      result.installed.push(name);
    result[state].push(name);
  }
  return result;
}
