import { installKit } from "./server/install";
import { projects, projectSkills } from "./server/projects";
import { cliRpc, projectsRpc, skillsRpc } from "./shared/skills";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { configure } from "./server/config";
import { modelsRpc } from "./shared/models";

export default function contribute(server: PluginServerContext) {
  const path = join(homedir(), ".config/software-factory/repos.json");
  let writing = false;
  async function manage<T>(action: string, fn: () => Promise<T>) {
    if (action === "status") return fn();
    if (writing) throw Error("另一个安装或卸载操作正在进行。");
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
  let busy = false;
  server.handle(modelsRpc, async (input, ctx) => {
    if (busy) throw Error("正在保存，请稍后重试。");
    if (input.save) busy = true;
    try {
      return await configure(path, ctx.paseo.providers, input);
    } finally {
      if (input.save) busy = false;
    }
  });
  return () => {};
}
