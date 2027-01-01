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

const run = promisify(execFile);
const names = ["software-factory", "code-swarm-review"] as const;
type Name = (typeof names)[number];
const modules = { "software-factory": "factory", "code-swarm-review": "core" };
const exists = async (path: string) =>
  lstat(path).then(
    () => true,
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    },
  );
const base = ".local/share/paseo-factory-models";

export async function runtimeDir(home: string, name: Name, install: boolean) {
  const entry = modules[name] + "/cli.py";
  const checkout = "code/" + name;
  if (await exists(join(home, checkout, entry))) return checkout;
  const relative = base + "/" + name;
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
      await writeFile(join(stage, ".paseo-factory-models"), runtime[name].rev);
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
  if (install)
    await run(
      "python3",
      ["-c", "import sys;sys.exit(sys.version_info < (3,10))"],
      options,
    ).catch(() => {
      throw Error("请先安装 Python 3.10 或更高版本。");
    });
  const commands: string[] = [];
  const managed: string[] = [];
  const paths = { ...modules };
  for (const name of names) {
    const relative = await runtimeDir(home, name, install);
    paths[name] = relative;
    const command = join(bin, name);
    const script = (location: string) =>
      '#!/bin/sh\n# paseo-factory-models\nexport PYTHONPATH="$HOME/' +
      location +
      '"\nexec python3 -B -m ' +
      modules[name] +
      '.cli "$@"\n';
    if (install) {
      await createOnly(command, script(relative), 0o755);
      try {
        const { stdout } = await run(command, ["--help"], options);
        if (
          !stdout.includes(name === "software-factory" ? "doctor" : "preflight")
        )
          throw Error();
      } catch {
        throw Error(name + " 无法运行，已保留原文件，请检查 " + command);
      }
    }
    if ((await exists(command)) && (await lstat(command)).isFile()) {
      const text = await readFile(command, "utf8");
      if (
        [base + "/" + name, "code/" + name].some((loc) => text === script(loc))
      ) {
        if (action === "uninstall") {
          await unlink(command);
          await removeRuntime(home, name);
        } else managed.push(name);
      }
    }
    if (
      (await exists(join(home, relative, modules[name] + "/cli.py"))) &&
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
      csr: { home: "~/" + paths["code-swarm-review"] },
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
  };
}

// Remove only the unchanged, private snapshot. Never traverse a development checkout.
async function removeRuntime(home: string, name: Name) {
  const target = join(home, base, name);
  const marker = ".paseo-factory-models";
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
