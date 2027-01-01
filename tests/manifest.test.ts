import { test } from "node:test";
import assert from "node:assert/strict";
import manifest from "../paseo-plugin.json";

test("Paseo 以原插件 ID 识别「软件工厂」", () => {
  assert.equal(manifest.id, "paseo-factory-models");
  assert.equal(manifest.name, "软件工厂");
});
