import { createHash, randomBytes } from "node:crypto";
import {
  lstat,
  readdir,
  chmod,
  realpath,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import bundle from "./skills.json";
import type { ToolName } from "./sources";

type Files = Record<string, { content: string; executable: boolean }>;
const marker = ".paseo-software-factory";

function computeHash(
  files: Record<string, { content: string | Buffer; executable: boolean }>,
): string {
  const hash = createHash("sha256");
  const keys = Object.keys(files).sort((a, b) => a.localeCompare(b));
  for (const file of keys) {
    const entry = files[file];
    const buf =
      typeof entry.content === "string"
        ? Buffer.from(entry.content, "utf8")
        : entry.content;
    hash.update(file);
    hash.update("\0");
    hash.update(entry.executable ? "1" : "0");
    hash.update("\0");
    hash.update(String(buf.length));
    hash.update("\0");
    hash.update(buf);
    hash.update("\0");
  }
  return hash.digest("hex");
}

function parseMarker(
  raw: string,
  name: string,
): { kind: "json"; hash: string } | { kind: "legacy" } | null {
  if (raw === name + "\n") return { kind: "legacy" };
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.name === name &&
      typeof parsed.hash === "string" &&
      /^[0-9a-f]{64}$/.test(parsed.hash)
    ) {
      return { kind: "json", hash: parsed.hash };
    }
  } catch {
    return null;
  }
  return null;
}

type InspectState = "ready" | "outdated" | "missing" | "preserved";
type InspectDetail = {
  state: InspectState;
  files: string[];
  dirs: string[];
};

async function inspectDetailed(
  dir: string,
  name: string,
  expectedHash: string,
): Promise<InspectDetail> {
  const empty = (state: InspectState): InspectDetail => ({
    state,
    files: [],
    dirs: [],
  });
  const stat = await lstat(dir).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!stat) return empty("missing");
  if (!stat.isDirectory()) return empty("preserved");

  const markerPath = join(dir, marker);
  const markerStat = await lstat(markerPath).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!markerStat || !markerStat.isFile()) return empty("preserved");
  const parsedMarker = parseMarker(await readFile(markerPath, "utf8"), name);
  if (!parsedMarker) return empty("preserved");

  // Check parents before descendants, never traversing a replacement symlink.
  const diskFiles: Record<string, { content: Buffer; executable: boolean }> =
    {};
  const dirs: string[] = [];
  const pending = ["."];
  for (const sub of pending) {
    const entries = await readdir(join(dir, sub), { withFileTypes: true });
    if (sub !== "." && entries.length === 0) return empty("preserved");
    for (const entry of entries) {
      const file = join(sub, entry.name).replaceAll("\\", "/");
      if (file === marker) continue;
      if (entry.isDirectory()) {
        dirs.push(file);
        pending.push(file);
        continue;
      }
      if (!entry.isFile()) return empty("preserved");
      const target = join(dir, file);
      const mode = (await lstat(target)).mode;
      const hasExecBit = (mode & 0o111) !== 0;
      if (hasExecBit && (mode & 0o7777) !== 0o755) return empty("preserved");
      diskFiles[file] = {
        content: await readFile(target),
        executable: hasExecBit,
      };
    }
  }

  const diskHash = computeHash(diskFiles);
  const files = Object.keys(diskFiles);
  if (diskHash === expectedHash) return { state: "ready", files, dirs };
  if (parsedMarker.kind === "json" && diskHash === parsedMarker.hash) {
    return { state: "outdated", files, dirs };
  }
  return empty("preserved");
}

async function inspect(
  dir: string,
  name: string,
  expectedHash: string,
): Promise<InspectState> {
  return (await inspectDetailed(dir, name, expectedHash)).state;
}

export async function removeVerifiedManagedFiles(
  dir: string,
  files: string[],
  dirs: string[],
): Promise<void> {
  try {
    for (const file of files) {
      await unlink(join(dir, file));
    }
    await unlink(join(dir, marker));
    const deepestFirst = [...dirs].sort(
      (a, b) => b.split("/").length - a.split("/").length,
    );
    for (const sub of deepestFirst) {
      await rmdir(join(dir, sub));
    }
    await rmdir(dir);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(
      `清理隔离目录时发现未核验文件或无法移除，已保留目录供恢复：${dir}（${msg}）`,
    );
  }
}

async function restoreIsolatedDir(
  isolated: string,
  original: string,
): Promise<void> {
  const occupied = await lstat(original).then(
    () => true,
    (e) => (e.code === "ENOENT" ? false : true),
  );
  if (occupied) {
    throw new Error(
      `目标目录已被占用，无法恢复隔离目录，已保留供手动恢复：${isolated}`,
    );
  }
  try {
    await rename(isolated, original);
  } catch {
    throw new Error(
      `恢复隔离目录失败，已保留供手动恢复：${isolated}`,
    );
  }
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
  action: "status" | "install" | "update" | "uninstall",
  factoryPath = "~/code/software-factory",
  suite: "core" | "superpowers" = "core",
  localRepos?: Partial<Record<ToolName, string>>,
) {
  const result: {
    installed: string[];
    ready: string[];
    outdated: string[];
    updated: string[];
    missing: string[];
    preserved: string[];
    managed: string[];
  } = {
    installed: [],
    managed: [],
    ready: [],
    outdated: [],
    updated: [],
    missing: [],
    preserved: [],
  };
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
    const expectedHash = computeHash(files);
    const owned: Files = {
      ...files,
      [marker]: {
        content: JSON.stringify({ name, hash: expectedHash }) + "\n",
        executable: false,
      },
    };
    let state = await inspect(dir, name, expectedHash);
    if (action === "uninstall" && (state === "ready" || state === "outdated")) {
      const quarantine = join(
        root,
        `.factory-uninstall-${randomBytes(6).toString("hex")}`,
      );
      await rename(dir, quarantine);
      const verified = await inspectDetailed(quarantine, name, expectedHash);
      if (verified.state === "ready" || verified.state === "outdated") {
        await removeVerifiedManagedFiles(
          quarantine,
          verified.files,
          verified.dirs,
        );
        state = "missing";
      } else {
        await restoreIsolatedDir(quarantine, dir);
        state = "preserved";
      }
    }
    let didUpdate = false;
    if (
      (action === "install" && state === "missing") ||
      (action === "update" && state === "outdated")
    ) {
      await mkdir(root, { recursive: true });
      const stage = await mkdtemp(join(root, ".factory-install-"));
      try {
        for (const [file, { content, executable }] of Object.entries(owned)) {
          const path = join(stage, file);
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, content, { flag: "wx" });
          if (executable) await chmod(path, 0o755);
        }
        const current = await inspect(dir, name, expectedHash);
        if (action === "install" && current === "missing") {
          await rename(stage, dir);
        } else if (action === "update" && current === "outdated") {
          const backup = join(
            root,
            `.factory-backup-${randomBytes(6).toString("hex")}`,
          );
          await rename(dir, backup);
          const verified = await inspectDetailed(backup, name, expectedHash);
          if (verified.state !== "outdated") {
            await restoreIsolatedDir(backup, dir);
          } else {
            try {
              await rename(stage, dir);
            } catch (error) {
              await restoreIsolatedDir(backup, dir);
              throw error;
            }
            didUpdate = true;
            await removeVerifiedManagedFiles(
              backup,
              verified.files,
              verified.dirs,
            );
          }
        }
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
      state = await inspect(dir, name, expectedHash);
    }
    if (didUpdate) result.updated.push(name);
    if (state === "ready" || state === "outdated") result.managed.push(name);
    if (
      state === "ready" ||
      state === "outdated" ||
      (state === "preserved" &&
        (await localSkill(root, name, files, suite === "superpowers")))
    )
      result.installed.push(name);
    result[state].push(name);
  }
  return { ...result, total: Object.keys(selected).length };
}
