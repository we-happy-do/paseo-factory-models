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
    function source(name, repo) {
      const local = join(code, name);
      if (existsSync(join(local, ".git"))) return local;
      if (!repo || !/^[-.\w]+\/[-.\w]+$/.test(repo) || repo.startsWith("-"))
        throw Error(
          "请先将已授权的 software-factory 克隆到 ~/code/software-factory，或设置 PASEO_FACTORY_REPO=owner/repo",
        );
      const dest = join(temp, name);
      execFileSync("gh", ["repo", "clone", repo, dest, "--", "--depth=1"], {
        stdio: "inherit",
      });
      return dest;
    }
    process.env.PFM_FACTORY = source(
      "software-factory",
      process.env.PASEO_FACTORY_REPO,
    );
    process.env.PFM_CSR = source(
      "code-swarm-review",
      "we-happy-do/code-swarm-review",
    );
    await import("./bundle-cli.mjs");
    await import("./bundle-skills.mjs");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
