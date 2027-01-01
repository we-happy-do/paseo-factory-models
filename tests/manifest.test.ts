import { test } from "node:test";
import assert from "node:assert/strict";
import pkg from "../package.json";
import manifest from "../paseo-plugin.json";

test("「软件工厂」的插件 ID 与 npm 包名一致", () => {
  assert.equal(manifest.id, "paseo-software-factory");
  assert.equal(pkg.name, manifest.id);
  assert.equal(manifest.name, "软件工厂");
});
