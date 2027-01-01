import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const bundled = ["cli", "skills"].every((name) =>
  existsSync(join(root, "server", name + ".json")),
);
if (!bundled || process.argv.includes("--refresh")) {
  const temp = mkdtempSync(join(tmpdir(), "paseo-factory-build-"));
  try {
    const code = join(homedir(), "code");
    function source(name, owner = "we-happy-do") {
      const local = join(code, name);
      if (owner === "we-happy-do" && existsSync(join(local, ".git")))
        return local;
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
    process.env.PFM_FACTORY = source("software-factory");
    process.env.PFM_CSR = source("code-swarm-review");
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
    await import("./bundle-skills.mjs");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
