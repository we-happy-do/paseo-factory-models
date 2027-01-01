import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
const action = z.enum(["status", "install", "uninstall"]);
const list = z.array(z.string());
export const cliRpc = defineRpc({
  name: "factory.cli",
  permissions: "daemon.manage",
  input: z.object({ action }).strict(),
  output: z.object({
    commands: list,
    managed: list,
    configured: z.boolean(),
    onPath: z.boolean(),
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
const includeSuperpowers = z.boolean().optional();
export const skillsRpc = defineRpc({
  name: "factory.skills",
  permissions: "daemon.manage",
  input: z.union([
    z
      .object({ action, includeSuperpowers, projectId: z.string().min(1) })
      .strict(),
    z.object({ action, includeSuperpowers, global: z.literal(true) }).strict(),
  ]),
  output: z.object({
    total: z.number().int().positive(),
    installed: list,
    ready: list,
    missing: list,
    preserved: list,
    managed: list,
  }),
});
