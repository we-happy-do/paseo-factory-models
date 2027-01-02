import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const postMergeTarget = z.object({
  key: z.string(),
  kind: z.enum(["defaults", "repo"]),
  label: z.string(),
  root: z.string().optional(),
  commands: z.array(z.string()),
  overridesDefault: z.boolean(),
});

export type PostMergeTarget = z.infer<typeof postMergeTarget>;

const postMergeState = z.object({
  version: z.string(),
  targets: z.array(postMergeTarget),
});

export type PostMergeState = z.infer<typeof postMergeState>;

export const postMergeRpc = defineRpc({
  name: "factory.post-merge",
  input: z.object({
    save: z
      .object({
        version: z.string(),
        targetKey: z.string().min(1),
        root: z.string().optional(),
        lines: z.array(z.string()),
      })
      .optional(),
  }),
  output: postMergeState,
});
