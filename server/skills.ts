import {
  lstat,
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

export async function skills(
  root: string,
  action: "status" | "install" | "uninstall",
  factoryPath = "~/code/software-factory",
) {
  const result: {
    ready: string[];
    missing: string[];
    preserved: string[];
    managed: string[];
  } = { managed: [], ready: [], missing: [], preserved: [] };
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
    result[state].push(name);
  }
  return result;
}
