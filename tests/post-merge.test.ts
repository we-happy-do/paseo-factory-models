import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, stat, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QueryClient } from "@tanstack/react-query";
import {
  configurePostMerge,
  formatCommands,
  parseCommandLines,
} from "../server/post-merge";
import {
  factoryQueryKeys,
  postMergeEditorState,
} from "../client/post-merge-state";

type ProjectsApi = Parameters<typeof configurePostMerge>[2];

function mockProjects(
  items: Array<{ id: string; label: string; path: string }>,
): ProjectsApi {
  return {
    list: async () => ({
      projects: items.map((p) => ({
        projectId: p.id,
        projectDisplayName: p.label,
        projectCustomName: null,
        projectRootPath: p.path,
      })),
    }),
  } as unknown as ProjectsApi;
}

async function fixture(
  t: import("node:test").TestContext,
  configOverride?: Record<string, unknown>,
) {
  const folder = await mkdtemp(join(tmpdir(), "paseo-post-merge-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const home = join(folder, "home");
  await mkdir(home, { recursive: true });
  const repoA = join(home, "code", "repo-a");
  const repoB = join(home, "code", "repo-b");
  await mkdir(repoA, { recursive: true });
  await mkdir(repoB, { recursive: true });

  const path = join(folder, "repos.json");
  const config = configOverride ?? {
    version: 1,
    defaults: {
      runner: {
        default_provider: "a",
        models: {
          flash: { model: "fast" },
          pro: { model: "deep" },
          cross_validation: { model: "deep" },
        },
      },
      post_merge_commands: [
        ["bash", "-lc", "npm run build && paseo plugin install ."],
        ["python3", "scripts/sync.py", "--msg", "hello world"],
      ],
    },
    repos: {
      "repo-a": {
        root: "~/code/repo-a",
        branch: "main",
        post_merge_commands: [["bash", "-lc", "echo repo-a done"]],
      },
    },
  };
  const raw = JSON.stringify(config, null, 2) + "\n";
  await writeFile(path, raw, { mode: 0o600 });
  return { folder, home, repoA, repoB, path, config, raw };
}

test("命令格式双向转换：bash -lc 还原、argv 安全转义与空行过滤", () => {
  assert.deepEqual(
    formatCommands([
      ["bash", "-lc", "npm run build && paseo plugin install ."],
      ["python3", "scripts/sync.py"],
      ["echo", "hello world", "it's ok", "$HOME", ""],
    ]),
    [
      "npm run build && paseo plugin install .",
      "python3 scripts/sync.py",
      "echo 'hello world' 'it'\\''s ok' '$HOME' ''",
    ],
  );
  assert.deepEqual(formatCommands(undefined), []);
  assert.deepEqual(formatCommands("invalid"), []);

  assert.deepEqual(
    parseCommandLines([
      "  npm run build  ",
      "",
      "   ",
      "paseo plugin install .\n\necho ok",
    ]),
    [
      ["bash", "-lc", "npm run build"],
      ["bash", "-lc", "paseo plugin install ."],
      ["bash", "-lc", "echo ok"],
    ],
  );
});

test("读取全局默认、已登记仓库与 Paseo 项目按规范化路径去重并过滤非法路径", async (t) => {
  const { home, repoA, repoB, path } = await fixture(t);
  const api = mockProjects([
    { id: "p-a", label: "Repo A Display", path: repoA + "/" },
    { id: "p-b", label: "Repo B", path: repoB },
    { id: "p-b-dup", label: "Repo B Dup", path: repoB },
    { id: "p-root", label: "Root", path: "/" },
    { id: "p-home", label: "Home", path: home },
    { id: "p-rel", label: "Relative", path: "relative/path" },
  ]);

  const state = await configurePostMerge(path, home, api, {});
  assert.ok(state.version.length === 64);
  assert.equal(state.targets.length, 3);

  assert.deepEqual(state.targets[0], {
    key: "defaults",
    kind: "defaults",
    label: "全局默认",
    commands: [
      "npm run build && paseo plugin install .",
      "python3 scripts/sync.py --msg 'hello world'",
    ],
    overridesDefault: false,
  });

  assert.equal(state.targets[1].kind, "repo");
  assert.equal(state.targets[1].label, "Repo A Display");
  assert.equal(state.targets[1].root, "~/code/repo-a");
  assert.deepEqual(state.targets[1].commands, ["echo repo-a done"]);
  assert.equal(state.targets[1].overridesDefault, true);

  assert.equal(state.targets[2].kind, "repo");
  assert.equal(state.targets[2].label, "Repo B");
  assert.equal(state.targets[2].root, repoB);
  assert.deepEqual(state.targets[2].commands, []);
  assert.equal(state.targets[2].overridesDefault, false);
});

test("保存全局默认与清空为空数组，保留其他配置并生成 0600 备份", async (t) => {
  const { home, path, raw } = await fixture(t);
  const api = mockProjects([]);

  const initial = await configurePostMerge(path, home, api, {});
  const saved = await configurePostMerge(path, home, api, {
    save: {
      version: initial.version,
      targetKey: "defaults",
      lines: ["  git status  ", "", "npm test"],
    },
  });

  assert.deepEqual(saved.targets[0].commands, ["git status", "npm test"]);
  const onDisk = JSON.parse(await readFile(path, "utf8"));
  assert.deepEqual(onDisk.defaults.post_merge_commands, [
    ["bash", "-lc", "git status"],
    ["bash", "-lc", "npm test"],
  ]);
  assert.equal(onDisk.defaults.runner.default_provider, "a");
  assert.equal(onDisk.repos["repo-a"].branch, "main");
  assert.equal(await readFile(path + ".before-plugin", "utf8"), raw);
  assert.equal((await stat(path + ".before-plugin")).mode & 0o777, 0o600);

  const cleared = await configurePostMerge(path, home, api, {
    save: {
      version: saved.version,
      targetKey: "defaults",
      lines: ["   ", ""],
    },
  });
  assert.deepEqual(cleared.targets[0].commands, []);
  const clearedOnDisk = JSON.parse(await readFile(path, "utf8"));
  assert.deepEqual(clearedOnDisk.defaults.post_merge_commands, []);
});

test("单仓保存与清空回退继承全局默认，保留该仓其他字段", async (t) => {
  const { home, path } = await fixture(t);
  const api = mockProjects([]);

  const initial = await configurePostMerge(path, home, api, {});
  const repoTarget = initial.targets.find((item) => item.kind === "repo")!;

  const updated = await configurePostMerge(path, home, api, {
    save: {
      version: initial.version,
      targetKey: repoTarget.key,
      lines: ["npm run check"],
    },
  });
  const updatedRepo = updated.targets.find((item) => item.key === repoTarget.key)!;
  assert.deepEqual(updatedRepo.commands, ["npm run check"]);
  assert.equal(updatedRepo.overridesDefault, true);

  const cleared = await configurePostMerge(path, home, api, {
    save: {
      version: updated.version,
      targetKey: repoTarget.key,
      lines: [],
    },
  });
  const clearedRepo = cleared.targets.find((item) => item.key === repoTarget.key)!;
  assert.deepEqual(clearedRepo.commands, []);
  assert.equal(clearedRepo.overridesDefault, false);

  const onDisk = JSON.parse(await readFile(path, "utf8"));
  assert.equal("post_merge_commands" in onDisk.repos["repo-a"], false);
  assert.equal(onDisk.repos["repo-a"].branch, "main");
  assert.equal(onDisk.repos["repo-a"].root, "~/code/repo-a");
});

test("未登记 Paseo 项目保存非空命令时自动在 repos.json 建条目并处理键名冲突，不修改目标仓库", async (t) => {
  const { home, repoB, path, raw } = await fixture(t);
  // Create a second directory with the same basename "repo-a" to trigger key collision
  const otherRepoA = join(home, "other", "repo-a");
  await mkdir(otherRepoA, { recursive: true });

  const api = mockProjects([
    { id: "p-b", label: "Repo B", path: repoB },
    { id: "p-a2", label: "Other Repo A", path: otherRepoA },
  ]);

  const initial = await configurePostMerge(path, home, api, {});
  const targetB = initial.targets.find((item) => item.root === repoB)!;
  const targetA2 = initial.targets.find((item) => item.root === otherRepoA)!;

  // Empty save on unregistered project is a no-op (does not register or rewrite)
  const noop = await configurePostMerge(path, home, api, {
    save: {
      version: initial.version,
      targetKey: targetB.key,
      root: targetB.root,
      lines: ["   "],
    },
  });
  assert.equal(noop.version, initial.version);
  assert.equal(await readFile(path, "utf8"), raw);

  // Non-empty save auto-registers repo-b
  const afterB = await configurePostMerge(path, home, api, {
    save: {
      version: initial.version,
      targetKey: targetB.key,
      root: targetB.root,
      lines: ["npm run bundle"],
    },
  });
  const onDiskB = JSON.parse(await readFile(path, "utf8"));
  assert.deepEqual(onDiskB.repos["repo-b"], {
    root: repoB,
    post_merge_commands: [["bash", "-lc", "npm run bundle"]],
  });
  const registeredB = afterB.targets.find((item) => item.root === repoB)!;
  assert.equal(registeredB.overridesDefault, true);
  assert.deepEqual(registeredB.commands, ["npm run bundle"]);

  // Non-empty save on colliding basename "repo-a" creates unique key "repo-a-2"
  await configurePostMerge(path, home, api, {
    save: {
      version: afterB.version,
      targetKey: targetA2.key,
      root: targetA2.root,
      lines: ["echo other"],
    },
  });
  const onDiskA2 = JSON.parse(await readFile(path, "utf8"));
  assert.equal(onDiskA2.repos["repo-a"].root, "~/code/repo-a");
  assert.deepEqual(onDiskA2.repos["repo-a-2"], {
    root: otherRepoA,
    post_merge_commands: [["bash", "-lc", "echo other"]],
  });
});

test("版本冲突检测拒绝过期保存且不覆盖文件", async (t) => {
  const { home, path } = await fixture(t);
  const api = mockProjects([]);

  const initial = await configurePostMerge(path, home, api, {});
  await configurePostMerge(path, home, api, {
    save: {
      version: initial.version,
      targetKey: "defaults",
      lines: ["echo v2"],
    },
  });
  const v2Raw = await readFile(path, "utf8");

  await assert.rejects(
    configurePostMerge(path, home, api, {
      save: {
        version: initial.version,
        targetKey: "defaults",
        lines: ["echo stale"],
      },
    }),
    /已被修改/,
  );
  assert.equal(await readFile(path, "utf8"), v2Raw);
});

test("缺失或损坏的 repos.json 报错并拒绝非法 root", async (t) => {
  const { home, path } = await fixture(t);
  const api = mockProjects([]);

  const initial = await configurePostMerge(path, home, api, {});
  await assert.rejects(
    configurePostMerge(path, home, api, {
      save: {
        version: initial.version,
        targetKey: "paseo:bad",
        root: home,
        lines: ["echo nope"],
      },
    }),
    /无效|主目录|根目录/,
  );

  await writeFile(path, "{bad json");
  await assert.rejects(configurePostMerge(path, home, api, {}), /格式错误/);

  await rm(path);
  await assert.rejects(configurePostMerge(path, home, api, {}), /无法读取/);
});

test("共享前缀 queryKey 支持根前缀联合失效且互失效不触发自身重复请求", async () => {
  const keys = factoryQueryKeys("host-1");
  assert.deepEqual(keys.root, ["paseo-software-factory", "host-1"]);
  assert.deepEqual(keys.models, ["paseo-software-factory", "host-1", "models"]);
  assert.deepEqual(keys.postMerge, [
    "paseo-software-factory",
    "host-1",
    "post-merge",
  ]);

  const client = new QueryClient();
  client.setQueryData(keys.models, { version: "v1" });
  client.setQueryData(keys.postMerge, { version: "v1" });

  await client.invalidateQueries({ queryKey: keys.root });
  assert.equal(client.getQueryState(keys.models)?.isInvalidated, true);
  assert.equal(client.getQueryState(keys.postMerge)?.isInvalidated, true);

  client.setQueryData(keys.models, { version: "v2" });
  client.setQueryData(keys.postMerge, { version: "v2" });
  await client.invalidateQueries({ queryKey: keys.postMerge });
  assert.equal(client.getQueryState(keys.models)?.isInvalidated, false);
  assert.equal(client.getQueryState(keys.postMerge)?.isInvalidated, true);

  client.setQueryData(keys.models, { version: "v3" });
  client.setQueryData(keys.postMerge, { version: "v3" });
  await client.invalidateQueries({ queryKey: keys.models });
  assert.equal(client.getQueryState(keys.models)?.isInvalidated, true);
  assert.equal(client.getQueryState(keys.postMerge)?.isInvalidated, false);
});

test("单仓显式空数组覆盖时 dirty 保持 false 但允许留空保存清除覆盖", () => {
  const emptyOverrideRepo = {
    key: "repo:repo-a",
    kind: "repo" as const,
    label: "repo-a",
    root: "~/code/repo-a",
    commands: [],
    overridesDefault: true,
  };
  const state = postMergeEditorState(emptyOverrideRepo, undefined);
  assert.equal(state.dirty, false);
  assert.equal(state.canClearOverride, true);
  assert.equal(state.canSave, true);

  const inheritedRepo = { ...emptyOverrideRepo, overridesDefault: false };
  const inheritedState = postMergeEditorState(inheritedRepo, undefined);
  assert.equal(inheritedState.dirty, false);
  assert.equal(inheritedState.canClearOverride, false);
  assert.equal(inheritedState.canSave, false);

  const defaultsEmpty = {
    key: "defaults",
    kind: "defaults" as const,
    label: "全局默认",
    commands: [],
    overridesDefault: false,
  };
  const defaultsState = postMergeEditorState(defaultsEmpty, undefined);
  assert.equal(defaultsState.dirty, false);
  assert.equal(defaultsState.canClearOverride, false);
  assert.equal(defaultsState.canSave, false);

  const editedRepo = postMergeEditorState(emptyOverrideRepo, "echo hi");
  assert.equal(editedRepo.dirty, true);
  assert.equal(editedRepo.canClearOverride, false);
  assert.equal(editedRepo.canSave, true);
});

test("服务端支持清除单仓显式空数组覆盖 post_merge_commands: []", async (t) => {
  const { home, path } = await fixture(t, {
    version: 1,
    defaults: {
      post_merge_commands: [["bash", "-lc", "echo default"]],
    },
    repos: {
      "repo-a": {
        root: "~/code/repo-a",
        post_merge_commands: [],
      },
    },
  });
  const api = mockProjects([]);

  const initial = await configurePostMerge(path, home, api, {});
  const repoTarget = initial.targets.find((item) => item.key === "repo:repo-a")!;
  assert.deepEqual(repoTarget.commands, []);
  assert.equal(repoTarget.overridesDefault, true);

  const cleared = await configurePostMerge(path, home, api, {
    save: {
      version: initial.version,
      targetKey: repoTarget.key,
      lines: [],
    },
  });
  const clearedRepo = cleared.targets.find((item) => item.key === "repo:repo-a")!;
  assert.deepEqual(clearedRepo.commands, []);
  assert.equal(clearedRepo.overridesDefault, false);

  const onDisk = JSON.parse(await readFile(path, "utf8"));
  assert.equal("post_merge_commands" in onDisk.repos["repo-a"], false);
});
