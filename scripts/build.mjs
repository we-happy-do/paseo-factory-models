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
    function source(name) {
      const local = join(code, name);
      if (existsSync(join(local, ".git"))) return local;
      const dest = join(temp, name);
      execFileSync(
        "git",
        [
          "clone",
          "--depth=1",
          "https://github.com/we-happy-do/" + name + ".git",
          dest,
        ],
        { stdio: "inherit" },
      );
      return dest;
    }
    process.env.PFM_FACTORY = source("software-factory");
    process.env.PFM_CSR = source("code-swarm-review");
    await import("./bundle-cli.mjs");
    await import("./bundle-skills.mjs");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
