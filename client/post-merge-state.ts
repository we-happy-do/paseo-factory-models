import type { PostMergeTarget } from "../shared/post-merge";

export function factoryQueryKeys(hostId: string) {
  return {
    root: ["paseo-software-factory", hostId] as const,
    models: ["paseo-software-factory", hostId, "models"] as const,
    postMerge: ["paseo-software-factory", hostId, "post-merge"] as const,
  };
}

export function normalizeLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function postMergeEditorState(
  activeTarget: PostMergeTarget | undefined,
  draft: string | undefined,
) {
  const savedText = activeTarget ? activeTarget.commands.join("\n") : "";
  const text = draft ?? savedText;
  const normalizedDraft = normalizeLines(text);
  const dirty =
    activeTarget !== undefined &&
    (normalizedDraft.length !== activeTarget.commands.length ||
      normalizedDraft.some((line, idx) => line !== activeTarget.commands[idx]));
  const isDefaults = !activeTarget || activeTarget.kind === "defaults";
  const canClearOverride =
    !isDefaults &&
    Boolean(activeTarget?.overridesDefault) &&
    normalizedDraft.length === 0;
  return {
    text,
    normalizedDraft,
    dirty,
    isDefaults,
    canClearOverride,
    canSave: dirty || canClearOverride,
  };
}
