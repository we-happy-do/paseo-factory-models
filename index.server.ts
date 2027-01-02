import { installKit } from "./server/install";
import { projects, projectSkills } from "./server/projects";
import { cliRpc, projectsRpc, skillsRpc } from "./shared/skills";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { configure, syncWhiteboard } from "./server/config";
import { configurePostMerge } from "./server/post-merge";
import { modelsRpc, whiteboardSyncRpc } from "./shared/models";
import { postMergeRpc } from "./shared/post-merge";

export default function contribute(server: PluginServerContext) {
  const path = join(homedir(), ".config/software-factory/repos.json");
  let writing = false;
  async function manage<T>(action: string, fn: () => Promise<T>) {
    if (action === "status") return fn();
    if (writing) throw Error("另一个安装、更新或卸载操作正在进行。");
    writing = true;
    try {
      return await fn();
    } finally {
      writing = false;
    }
  }
  server.handle(cliRpc, ({ action }) =>
    manage(action, () => installKit(homedir(), action)),
  );
  server.handle(projectsRpc, (_, ctx) => projects(ctx.paseo.projects));
  server.handle(skillsRpc, (input, ctx) =>
    manage(input.action, () =>
      projectSkills(homedir(), ctx.paseo.projects, input),
    ),
  );
  let pending = Promise.resolve();
  function serialize<T>(operation: () => Promise<T>) {
    const result = pending.then(operation);
    pending = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  server.handle(modelsRpc, (input, ctx) => {
    const run = () => configure(path, ctx.paseo.providers, input);
    return input.save ? serialize(run) : pending.then(run);
  });
  server.handle(postMergeRpc, (input, ctx) => {
    const run = () =>
      configurePostMerge(path, homedir(), ctx.paseo.projects, input);
    return input.save ? serialize(run) : pending.then(run);
  });
  server.handle(whiteboardSyncRpc, ({ appearance }) =>
    serialize(() => syncWhiteboard(path, appearance)),
  );
  return () => {};
}
