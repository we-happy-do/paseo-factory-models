import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, stat, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configure, syncWhiteboard } from "../server/config";

function snapshot(shownModels?: string[]) {
  const entries = ["a", "b", "pi", "disabled"].map((provider) => ({
    provider,
    label: provider,
    enabled: provider !== "disabled",
    status: "ready",
    shownModels: provider === "pi" ? ["google/test"] : shownModels,
    models: (provider === "pi"
      ? ["google/test", "hidden"]
      : ["fast", "deep"]
    ).map((id) => ({
      id,
      label: id,
      thinkingOptions: [{ id: "medium" }],
    })),
  }));
  return { waitForReady: async () => ({ entries }) } as unknown as Parameters<
    typeof configure
  >[1];
}
const api = snapshot();
async function fixture(t: import("node:test").TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "paseo-software-factory-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, "repos.json");
  const runner = {
    default_provider: "a",
    default_thinking: "medium",
    models: {
      flash: { model: "fast" },
      pro: { provider: "b", model: "deep", thinking: "medium" },
      cross_validation: { provider: "b", model: "deep" },
    },
    stage_overrides: { reviewing: { timeout_sec: 3600 } },
  };
  const config = {
    defaults: { runner },
    repos: { sample: { root: "/example" } },
  };
  const raw = JSON.stringify(config);
  await writeFile(path, raw);
  const { version, selected } = await configure(path, api, {});
  const save = { version, selected: { ...selected, pro: "a/fast" } };
  return { path, save, config, raw };
}
test("仅切换 Pro，保留备份及其他字段", async (t) => {
  const { path, save, config, raw } = await fixture(t);
  const result = await configure(path, api, { save });
  assert.deepEqual(result.selected, save.selected);
  Object.assign(config.defaults.runner.models.pro, {
    provider: "a",
    model: "fast",
  });
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), config);
  assert.equal(await readFile(path + ".before-plugin", "utf8"), raw);
  await assert.rejects(configure(path, api, { save }), /已被修改/);
});
test("拒绝未知模型，不写入配置", async (t) => {
  const { path, save, raw } = await fixture(t);
  save.selected.pro = "b/not-found";
  await assert.rejects(configure(path, api, { save }), /不可用/);
  assert.equal(await readFile(path, "utf8"), raw);
});
test("只显示兼容当前思考强度的模型", async (t) => {
  const { path, config } = await fixture(t);
  config.defaults.runner.models.pro.thinking = "high";
  await writeFile(path, JSON.stringify(config));
  const { options } = await configure(path, api, {});
  assert.equal(options.pro.length, 0);

  assert.equal(options.flash.length, 5);
});

test("自动发现 Pi，按展示偏好过滤，保留带斜杠的模型 ID", async (t) => {
  const { path, save } = await fixture(t);
  const source = snapshot(["deep"]);
  const { options } = await configure(path, source, {});
  assert.deepEqual(
    options.flash.map((o) => o.value),
    ["a/deep", "b/deep", "pi/google/test"],
  );
  await assert.rejects(configure(path, source, { save }), /不可用/);
  save.selected.pro = "pi/google/test";
  await configure(path, source, { save });
  const models = JSON.parse(await readFile(path, "utf8")).defaults.runner
    .models;
  assert.deepEqual(models.pro, {
    provider: "pi",
    model: "google/test",
    thinking: "medium",
  });
  assert.equal(models.flash.model, "fast");
});

test("旧配置默认固定深色，已有浅色保持固定，读取不改写", async (t) => {
  const { path, config, raw } = await fixture(t);
  assert.deepEqual((await configure(path, api, {})).whiteboard, {
    mode: "dark",
    theme: "dark",
  });
  assert.equal(await readFile(path, "utf8"), raw);
  Object.assign(config.defaults, { whiteboard: { theme: "light" } });
  const legacy = JSON.stringify(config);
  await writeFile(path, legacy);
  assert.deepEqual((await configure(path, api, {})).whiteboard, {
    mode: "light",
    theme: "light",
  });
  assert.equal(await readFile(path, "utf8"), legacy);
});

test("单独保存固定主题，保留其他字段和手动备份", async (t) => {
  const { path, config } = await fixture(t);
  Object.assign(config.defaults, {
    whiteboard: { extra: 1, follow_client: true },
  });
  await writeFile(path, JSON.stringify(config));
  for (const theme of ["light", "dark"] as const) {
    const before = await readFile(path, "utf8");
    const { version, selected } = await configure(path, api, {});
    const result = await configure(path, api, {
      save: { version, selected, whiteboard: theme, clientAppearance: "dark" },
    });
    assert.deepEqual(result.whiteboard, { mode: theme, theme });
    Object.assign(config.defaults, {
      whiteboard: { extra: 1, theme, follow_client: false },
    });
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), config);
    assert.equal(await readFile(path + ".before-plugin", "utf8"), before);
  }
});

test("跟随模式保存客户端明暗，未知时沿用当前主题或默认深色", async (t) => {
  const { path, save } = await fixture(t);
  for (const [clientAppearance, theme] of [
    [undefined, "dark"],
    ["light", "light"],
    [undefined, "light"],
  ] as const) {
    const result = await configure(path, api, {
      save: { ...save, whiteboard: "auto", clientAppearance },
    });
    assert.deepEqual(result.whiteboard, { mode: "auto", theme });
    assert.deepEqual(
      JSON.parse(await readFile(path, "utf8")).defaults.whiteboard,
      { theme, follow_client: true },
    );
    save.version = result.version;
  }
});

test("静默同步只在跟随且明暗改变时写入，保留备份并拒绝过期保存", async (t) => {
  const { path, save, raw } = await fixture(t);
  const state = await configure(path, api, {
    save: { ...save, whiteboard: "auto" },
  });
  assert.equal(state.whiteboard?.mode, "auto");
  const before = await stat(path);
  await syncWhiteboard(path, "dark");
  assert.equal((await stat(path)).ino, before.ino);
  await syncWhiteboard(path, "light");
  const current = await configure(path, api, {});
  assert.deepEqual(current.whiteboard, { mode: "auto", theme: "light" });
  assert.deepEqual(current.selected, save.selected);
  assert.equal(await readFile(path + ".before-plugin", "utf8"), raw);
  await assert.rejects(
    configure(path, api, {
      save: { ...save, version: state.version, whiteboard: "dark" },
    }),
    /已被修改/,
  );
});

test("固定模式与缺失文件不触发静默写入", async (t) => {
  const { path, raw } = await fixture(t);
  await syncWhiteboard(path, "light");
  assert.equal(await readFile(path, "utf8"), raw);
  await rm(path);
  await syncWhiteboard(path, "light");
  await assert.rejects(stat(path), { code: "ENOENT" });
  await assert.rejects(stat(path + ".before-plugin"), { code: "ENOENT" });
});

test("非法主题和客户端明暗不写入配置", async (t) => {
  const { path, save, raw } = await fixture(t);
  await assert.rejects(
    configure(path, api, {
      save: { ...save, whiteboard: "system" as never },
    }),
  );
  await assert.rejects(
    configure(path, api, {
      save: { ...save, whiteboard: "auto", clientAppearance: "auto" as never },
    }),
  );
  assert.equal(await readFile(path, "utf8"), raw);
});
