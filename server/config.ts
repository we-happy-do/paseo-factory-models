import {
  readFile,
  writeFile,
  rename,
  unlink,
  copyFile,
  chmod,
} from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { RpcInput } from "@getpaseo/plugin";
import {
  roles,
  modelsRpc,
  whiteboardSyncRpc,
  type Appearance,
  type WhiteboardMode,
  type Role,
} from "../shared/models";

function byRole<T>(get: (role: Role) => T) {
  return Object.fromEntries(roles.map((role) => [role, get(role)])) as Record<
    Role,
    T
  >;
}
export const configVersion = (raw: string) =>
  createHash("sha256").update(raw).digest("hex");
export const CONFIG_CONFLICT = "配置已被修改，请重新加载后再选择。";
const version = configVersion;
const conflict = CONFIG_CONFLICT;

export async function configure(
  path: string,
  api: PluginHandlerContext["paseo"]["providers"],
  input: RpcInput<typeof modelsRpc>,
) {
  const { save } = modelsRpc.input.parse(input);
  const raw = await readFile(path, "utf8").catch(() => {
    throw Error("无法读取 repos.json。首次使用请先在下方一键安装。");
  });
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw Error("repos.json 格式错误");
  }
  const runner = config?.defaults?.runner;
  if (
    roles.some(
      (role) =>
        !runner?.models?.[role] ||
        typeof runner.models[role] !== "object" ||
        Array.isArray(runner.models[role]),
    )
  )
    throw Error("请先配置软件工厂的三档模型。");
  if (save && save.version !== version(raw)) throw Error(conflict);
  const current = byRole((role) => runner.models[role]);
  const provider = (role: Role): string =>
    current[role].provider || runner.default_provider;
  const selected = byRole((role) =>
    current[role].model ? provider(role) + "/" + current[role].model : "",
  );
  const { entries } = await api.waitForReady({ timeoutMs: 10000 });
  const catalog = entries.flatMap((entry) => {
    if (!entry.enabled || entry.status !== "ready") return [];
    const models = (entry.models ?? []).filter((m) => m.isSelectable !== false);
    const shown = entry.shownModels;
    const currentModels = models.filter((m) => !m.legacy);
    const visible = shown?.length
      ? shown.flatMap((id) => models.filter((m) => m.id === id))
      : currentModels.length
        ? currentModels
        : models;
    const id = entry.provider;
    const label =
      id === "better-paseo-antigravity" ? "Antigravity" : entry.label || id;
    return visible.map((m) => ({
      provider: id,
      model: m.id,
      value: id + "/" + m.id,
      label: label + " · " + m.label,
      levels: m.thinkingOptions?.map((o) => o.id),
    }));
  });
  let changed = false;
  const options = byRole((role) => {
    const level =
      current[role].thinking ||
      (runner.default_thinking === undefined
        ? "medium"
        : runner.default_thinking);
    const items = catalog.filter((m) => !level || m.levels?.includes(level));
    const pick = save?.selected[role];
    if (pick !== undefined && pick !== selected[role]) {
      const match = items.find((m) => m.value === pick);
      if (!match) throw Error("模型不可用或不支持当前思考强度，请重新加载。");
      Object.assign(current[role], {
        provider: match.provider,
        model: match.model,
      });
      changed = true;
      selected[role] = pick;
    }
    return items.map(({ label, value }) => ({ label, value }));
  });
  const board = config.defaults.whiteboard;
  let theme: Appearance = board?.theme === "light" ? "light" : "dark";
  let mode: WhiteboardMode = board?.follow_client === true ? "auto" : theme;
  if (save?.whiteboard !== undefined) {
    mode = save.whiteboard;
    theme = mode === "auto" ? (save.clientAppearance ?? theme) : mode;
    const follow_client = mode === "auto";
    if (board?.theme !== theme || board.follow_client !== follow_client) {
      config.defaults.whiteboard = { ...board, theme, follow_client };
      changed = true;
    }
  }
  const saved = changed ? await writeConfig(path, raw, config, true) : raw;
  return {
    version: version(saved),
    whiteboard: { mode, theme },
    selected,
    options,
    warning: roles.some((role) => !options[role].length)
      ? "部分档位没有可选模型，请检查 Paseo 的模型显示设置和思考强度。"
      : "",
  };
}

export async function syncWhiteboard(path: string, appearance: Appearance) {
  whiteboardSyncRpc.input.parse({ appearance });
  const raw = await readFile(path, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (raw === undefined) return false;
  const config = JSON.parse(raw);
  const board = config?.defaults?.whiteboard;
  if (board?.follow_client !== true || board.theme === appearance) return false;
  board.theme = appearance;
  await writeConfig(path, raw, config, false);
  return true;
}

export async function writeConfig(
  path: string,
  raw: string,
  config: unknown,
  backup: boolean,
) {
  const tmp = path + "." + randomUUID();
  const saved = JSON.stringify(config, null, 2) + "\n";
  try {
    await writeFile(tmp, saved, { mode: 0o600, flag: "wx" });
    if ((await readFile(path, "utf8")) !== raw) throw Error(conflict);
    if (backup) {
      await copyFile(path, path + ".before-plugin");
      await chmod(path + ".before-plugin", 0o600);
    }
    await rename(tmp, path);
    return saved;
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
