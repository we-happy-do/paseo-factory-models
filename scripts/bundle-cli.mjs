import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const payload = {};
for (const [name, dir] of [
  ["software-factory", "factory"],
  ["code-swarm-review", "core"],
]) {
  const cwd = dir === "factory" ? process.env.PFM_FACTORY : process.env.PFM_CSR;
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const rev = git("rev-parse", "HEAD").trim();
  const paths = git("ls-tree", "-r", "--name-only", rev, "--", dir)
    .trim()
    .split("\n");
  if (
    !paths.includes(dir + "/cli.py") ||
    paths.some((path) => !/^\w+(\/\w+)+\.py$/.test(path))
  )
    throw Error("请检查运行时文件清单");
  const files = Object.fromEntries(
    paths.map((path) => [path, git("show", rev + ":" + path)]),
  );
  if (dir === "factory") {
    const template = JSON.parse(
      git("show", rev + ":config/repos.example.json"),
    );
    template.repos = {};
    files["config/repos.example.json"] = JSON.stringify(template, null, 2);
  } else files.LICENSE = git("show", rev + ":LICENSE");
  payload[name] = {
    rev,
    content: gzipSync(JSON.stringify(files)).toString("base64"),
  };
  console.log(name, rev, paths.length);
}
writeFileSync(
  new URL("../server/cli.json", import.meta.url),
  JSON.stringify(payload),
);
