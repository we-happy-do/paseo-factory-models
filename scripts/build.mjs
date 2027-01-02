import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  bundleSkills,
  coreNames,
  resolveRepoFromConfig,
} from "./bundle-skills.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

function validGroup(group, validFile) {
  return (
    group &&
    typeof group === "object" &&
    !Array.isArray(group) &&
    Object.keys(group).length > 0 &&
    Object.values(group).every(
      (files) => files?.["SKILL.md"] && Object.values(files).every(validFile),
    )
  );
}

function hasCurrentSkills() {
  try {
    const { core, superpowers } = JSON.parse(
      readFileSync(join(root, "server/skills.json"), "utf8"),
    );
    return (
      validGroup(core, (text) => typeof text === "string") &&
      Object.keys(core).length === coreNames.length &&
      coreNames.every((name) => Object.hasOwn(core, name)) &&
      superpowers?.["using-superpowers"] &&
      validGroup(
        superpowers,
        (file) =>
          typeof file?.content === "string" &&
          typeof file.executable === "boolean",
      )
    );
  } catch {
    return false;
  }
}

if (
  process.argv.includes("--refresh") ||
  !existsSync(join(root, "server/cli.json")) ||
  !hasCurrentSkills()
) {
  const temp = mkdtempSync(join(tmpdir(), "paseo-factory-build-"));
  try {
    const home = homedir();
    const code = join(home, "code");
    function source(name, owner = "we-happy-do", envKey = "") {
      if (envKey && process.env[envKey]?.trim()) {
        return process.env[envKey].trim();
      }
      if (owner === "we-happy-do") {
        const fromConfig = resolveRepoFromConfig(name, home);
        if (fromConfig) return fromConfig;
        const local = join(code, name);
        if (existsSync(join(local, ".git"))) return local;
      }
      const dest = join(temp, name);
      execFileSync(
        "git",
        [
          "clone",
          "--depth=1",
          "https://github.com/" + owner + "/" + name + ".git",
          dest,
        ],
        { stdio: "inherit" },
      );
      return dest;
    }
    process.env.PFM_FACTORY = source(
      "software-factory",
      "we-happy-do",
      "PFM_FACTORY",
    );
    process.env.PFM_CSR = source(
      "code-swarm-review",
      "we-happy-do",
      "PFM_CSR",
    );
    if (!process.env.PFM_SUPERPOWERS) {
      const local = join(homedir(), ".agents", "skills");
      // The global directory can contain unrelated personal skills.
      const suite = [
        "brainstorming",
        "diagnosing-superpowers",
        "dispatching-parallel-agents",
        "executing-plans",
        "finishing-a-development-branch",
        "receiving-code-review",
        "requesting-code-review",
        "subagent-driven-development",
        "systematic-debugging",
        "test-driven-development",
        "using-git-worktrees",
        "using-superpowers",
        "verification-before-completion",
        "writing-plans",
        "writing-skills",
      ];
      if (suite.every((name) => existsSync(join(local, name, "SKILL.md")))) {
        process.env.PFM_SUPERPOWERS = local;
        process.env.PFM_LOCAL_SUITE = suite.join(",");
      } else {
        process.env.PFM_SUPERPOWERS = join(
          source("superpowers", "obra"),
          "skills",
        );
      }
    }
    await import("./bundle-cli.mjs");
    bundleSkills();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
