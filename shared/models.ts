import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const roles = ["flash", "pro", "cross_validation"] as const;
export type Role = (typeof roles)[number];
const selection = z.record(z.enum(roles), z.string());
export type Selection = z.infer<typeof selection>;
export const whiteboardModes = ["auto", "dark", "light"] as const;
export type WhiteboardMode = (typeof whiteboardModes)[number];
const mode = z.enum(whiteboardModes);
const appearance = z.enum(["dark", "light"]);
export type Appearance = z.infer<typeof appearance>;
export const whiteboardSyncRpc = defineRpc({
  name: "factory.whiteboard.sync",
  input: z.object({ appearance }),
  output: z.boolean(),
});
const state = z.object({
  version: z.string(),
  selected: selection,
  options: z.record(
    z.enum(roles),
    z.array(z.object({ label: z.string(), value: z.string() })),
  ),
  whiteboard: z.object({ mode, theme: appearance }),
  warning: z.string(),
});
export const modelsRpc = defineRpc({
  name: "factory.models",
  input: z.object({
    save: z
      .object({
        version: z.string(),
        selected: selection,
        whiteboard: mode.optional(),
        clientAppearance: appearance.optional(),
      })
      .optional(),
  }),
  output: state,
});
