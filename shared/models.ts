import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const roles = ["flash", "pro", "cross_validation"] as const;
export type Role = (typeof roles)[number];
const selection = z.record(z.enum(roles), z.string());
export type Selection = z.infer<typeof selection>;
const state = z.object({
  version: z.string(),
  selected: selection,
  options: z.record(
    z.enum(roles),
    z.array(z.object({ label: z.string(), value: z.string() })),
  ),
  warning: z.string(),
});
export const modelsRpc = defineRpc({
  name: "factory.models",
  input: z.object({
    save: z.object({ version: z.string(), selected: selection }).optional(),
  }),
  output: state,
});
