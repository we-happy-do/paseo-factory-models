import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
const action = z.enum(["status", "install", "update", "uninstall"]);
const list = z.array(z.string());
const sourceMode = z.enum(["offline", "local"]);
const sourceInfo = z.object({ mode: sourceMode, path: z.string() });
export const cliRpc = defineRpc({
  name: "factory.cli",
  permissions: "daemon.manage",
  input: z.object({ action }).strict(),
  output: z.object({
    commands: list,
    managed: list,
    outdated: list,
    updated: list,
    configured: z.boolean(),
    onPath: z.boolean(),
    sources: z.object({
      "software-factory": sourceInfo,
      "code-swarm-review": sourceInfo,
    }),
  }),
});
export const projectsRpc = defineRpc({
  name: "factory.projects",
  permissions: "daemon.manage",
  input: z.object({}).strict(),
  output: z.array(
    z.object({ id: z.string(), label: z.string(), path: z.string() }),
  ),
});
const suite = z.enum(["core", "superpowers"]).default("core");
export const skillsRpc = defineRpc({
  name: "factory.skills",
  permissions: "daemon.manage",
  input: z.union([
    z.object({ action, suite, projectId: z.string().min(1) }).strict(),
    z.object({ action, suite, global: z.literal(true) }).strict(),
  ]),
  output: z.object({
    total: z.number().int().positive(),
    installed: list,
    ready: list,
    outdated: list,
    updated: list,
    missing: list,
    preserved: list,
    managed: list,
  }),
});
