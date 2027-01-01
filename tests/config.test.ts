import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configure } from "../server/config";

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
  const folder = await mkdtemp(join(tmpdir(), "factory-models-"));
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
