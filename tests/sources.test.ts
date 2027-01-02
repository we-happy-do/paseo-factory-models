import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OFFLINE_BASE,
  resolveAllSources,
  resolveSource,
} from "../server/sources";

async function sandbox(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "paseo-sources-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

async function writeRepos(home: string, data: unknown) {
  const dir = join(home, ".config/software-factory");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "repos.json"), JSON.stringify(data, null, 2));
}

test("缺少 repos.json 或未配置路径时默认判定为离线快照模式", async (t) => {
  const home = await sandbox(t);
  const sources = await resolveAllSources(home, { validate: true });
  assert.equal(sources["software-factory"].mode, "offline");
  assert.equal(
    sources["software-factory"].dir,
    join(home, OFFLINE_BASE, "software-factory"),
  );
  assert.equal(
    sources["software-factory"].displayPath,
    "~/.local/share/paseo-software-factory/software-factory",
  );
  assert.equal(sources["code-swarm-review"].mode, "offline");
  assert.equal(
    sources["code-swarm-review"].dir,
    join(home, OFFLINE_BASE, "code-swarm-review"),
  );
});

test("配置为空或指向离线目录时判定为离线快照模式", async (t) => {
  const home = await sandbox(t);
  await writeRepos(home, {
    version: 1,
    defaults: {
      factory: { home: "   " },
      csr: { home: "~/.local/share/paseo-software-factory/code-swarm-review/" },
    },
  });
  const sources = await resolveAllSources(home, { validate: true });
  assert.equal(sources["software-factory"].mode, "offline");
  assert.equal(sources["code-swarm-review"].mode, "offline");

  await writeRepos(home, {
    version: 1,
    defaults: {
      factory: { home: join(home, OFFLINE_BASE, "software-factory") },
    },
  });
  const factory = await resolveSource(home, "software-factory", {
    validate: true,
  });
  assert.equal(factory.mode, "offline");
});

test("支持 ~/ 与绝对路径配置本地源码目录并校验入口文件", async (t) => {
  const home = await sandbox(t);
  const localFactory = join(home, "workspaces/my-factory");
  const localCsr = await mkdtemp(join(tmpdir(), "paseo-external-csr-"));
  t.after(() => rm(localCsr, { recursive: true, force: true }));

  await mkdir(join(localFactory, "factory"), { recursive: true });
  await writeFile(join(localFactory, "factory/cli.py"), "");
  await mkdir(join(localCsr, "core"), { recursive: true });
  await writeFile(join(localCsr, "core/cli.py"), "");

  await writeRepos(home, {
    version: 1,
    defaults: {
      factory: { home: "~/workspaces/my-factory/" },
      csr: { home: localCsr },
    },
  });

  const sources = await resolveAllSources(home, { validate: true });
  assert.equal(sources["software-factory"].mode, "local");
  assert.equal(sources["software-factory"].dir, localFactory);
  assert.equal(
    sources["software-factory"].displayPath,
    "~/workspaces/my-factory",
  );
  assert.equal(sources["code-swarm-review"].mode, "local");
  assert.equal(sources["code-swarm-review"].dir, localCsr);
  assert.equal(sources["code-swarm-review"].displayPath, localCsr);
});

test("本地路径无效或缺少入口文件时返回清晰中文错误，不回退到 ~/code", async (t) => {
  const home = await sandbox(t);
  // 即使 ~/code/software-factory 存在也不允许静默回退
  await mkdir(join(home, "code/software-factory/factory"), { recursive: true });
  await writeFile(join(home, "code/software-factory/factory/cli.py"), "");

  await writeRepos(home, {
    version: 1,
    defaults: {
      factory: { home: "~/missing-factory" },
    },
  });
  await assert.rejects(
    resolveSource(home, "software-factory", { validate: true }),
    /software-factory.*无效|不存在|factory\/cli\.py/,
  );

  // 目录存在但缺少入口文件
  const emptyDir = join(home, "empty-csr");
  await mkdir(emptyDir, { recursive: true });
  await writeRepos(home, {
    version: 1,
    defaults: {
      csr: { home: emptyDir },
    },
  });
  await assert.rejects(
    resolveSource(home, "code-swarm-review", { validate: true }),
    /code-swarm-review.*core\/cli\.py/,
  );

  // 相对路径拒绝
  await writeRepos(home, {
    version: 1,
    defaults: {
      factory: { home: "relative/factory" },
    },
  });
  await assert.rejects(
    resolveSource(home, "software-factory", { validate: true }),
    /绝对路径|~\//,
  );
});

test("repos.json 非法 JSON 或非对象时报错，不静默回退到离线模式", async (t) => {
  const home = await sandbox(t);
  const dir = join(home, ".config/software-factory");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "repos.json"), "custom");
  await assert.rejects(
    resolveAllSources(home, { validate: false }),
    /repos\.json.*解析|无效|损坏/,
  );
  await assert.rejects(
    resolveAllSources(home, { validate: true }),
    /repos\.json.*解析|无效|损坏/,
  );
  await writeFile(join(dir, "repos.json"), "[]");
  await assert.rejects(
    resolveAllSources(home, { validate: false }),
    /repos\.json.*对象|格式|无效/,
  );
});
