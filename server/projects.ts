import { lstat, realpath } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { RpcInput } from "@getpaseo/plugin";
import type { skillsRpc } from "../shared/skills";
import { skills } from "./skills";
import {
  OFFLINE_BASE,
  resolveAllSources,
  toolNames,
  type ToolName,
} from "./sources";

type Projects = PluginHandlerContext["paseo"]["projects"];
export async function projects(api: Projects) {
  const { projects } = await api.list();
  return projects.map((p) => ({
    id: p.projectId,
    label: p.projectCustomName || p.projectDisplayName,
    path: p.projectRootPath,
  }));
}
export async function projectSkills(
  home: string,
  api: Projects,
  input: RpcInput<typeof skillsRpc>,
) {
  const userRoot = await realpath(home);
  let root = userRoot;
  if ("projectId" in input) {
    const project = (await projects(api)).find((p) => p.id === input.projectId);
    if (!project || !isAbsolute(project.path))
      throw Error("请选择有效的 Paseo 项目。");
    root = await realpath(project.path);
    if (root === userRoot || root === "/" || !(await lstat(root)).isDirectory())
      throw Error("不能将主目录或系统根目录用作项目。");
  } else if (input.global !== true) throw Error("未指定安装范围。");
  const agents = join(root, ".agents");
  const target = join(agents, "skills");
  for (const path of [agents, target]) {
    const info = await lstat(path).catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (info && !info.isDirectory())
      throw Error("技能路径包含链接或非目录，已停止。");
  }
  let factoryPath = "~/" + OFFLINE_BASE + "/software-factory";
  let localRepos: Partial<Record<ToolName, string>> | undefined;
  if (input.suite === "core") {
    const sources = await resolveAllSources(home, { validate: true });
    factoryPath = sources["software-factory"].displayPath;
    localRepos = {};
    for (const name of toolNames) {
      if (sources[name].mode === "local") {
        localRepos[name] = sources[name].dir;
      }
    }
  }
  return skills(target, input.action, factoryPath, input.suite, localRepos);
}
