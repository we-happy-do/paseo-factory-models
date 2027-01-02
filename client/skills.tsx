import { useRpc } from "@getpaseo/plugin/client";
import {
  SettingsSection,
  SettingsCard,
  SettingsAction,
  Icon,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { whiteboardSyncRpc } from "../shared/models";
import { cliRpc, projectsRpc, skillsRpc } from "../shared/skills";

import type { PluginTheme, RpcOutput } from "@getpaseo/plugin";
import { Pressable, View, Text } from "react-native";

type Props = { hostId: string; theme: PluginTheme };
type Suite = "core" | "superpowers";
type SkillState = RpcOutput<typeof skillsRpc>;
type ScopeRow = {
  id: string;
  label: string;
  path: string;
  state: SkillState | null;
  error: string;
};
type ScopesBySuite = Record<Suite, ScopeRow[]>;

function cliModeSummary(sources: RpcOutput<typeof cliRpc>["sources"]) {
  const sfLocal = sources["software-factory"].mode === "local";
  const csrLocal = sources["code-swarm-review"].mode === "local";
  if (sfLocal && csrLocal) return "软件工厂和 CSR · 本地源码直连";
  if (sfLocal) return "软件工厂本地源码直连 · CSR 离线快照";
  if (csrLocal) return "软件工厂离线快照 · CSR 本地源码直连";
  return "软件工厂和 CSR · 所有项目共用";
}

function SectionDivider({ color }: { color: string }) {
  return (
    <View
      style={{
        height: 1,
        backgroundColor: color,
        marginHorizontal: 16,
        marginVertical: 4,
      }}
    />
  );
}

function SubHeading({ title, color }: { title: string; color: string }) {
  return (
    <Text
      style={{
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 4,
        fontSize: 12,
        fontWeight: "600",
        color,
      }}
    >
      {title}
    </Text>
  );
}

export function SkillInstaller({ hostId, theme }: Props) {
  const colors = theme.colors;
  const cache = useQueryClient();
  const cli = useRpc(cliRpc);
  const list = useRpc(projectsRpc);
  const request = useRpc(skillsRpc);
  const sync = useRpc(whiteboardSyncRpc);

  const [cliConfirm, setCliConfirm] = useState(false);
  const [suite, setSuite] = useState<Suite>("core");
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<"install" | "uninstall">("install");
  const [skillConfirm, setSkillConfirm] = useState(false);

  const cliKey = ["factory.cli", hostId];
  const scopesKey = ["factory.scopes", hostId];

  const tools = useQuery({
    queryKey: cliKey,
    queryFn: () => cli({ action: "status" }),
    retry: false,
  });

  const scopes = useQuery({
    queryKey: scopesKey,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<ScopesBySuite> => {
      const choices = [
        { id: "", label: "全局安装", path: "~/.agents/skills/" },
        ...(await list({})).filter((p) => p.id.length > 0),
      ];
      const fetchSuite = (s: Suite) =>
        Promise.all(
          choices.map(async (row): Promise<ScopeRow> => {
            try {
              const target = row.id
                ? { projectId: row.id, suite: s }
                : { global: true as const, suite: s };
              return {
                ...row,
                state: await request({ ...target, action: "status" }),
                error: "",
              };
            } catch (e) {
              return {
                ...row,
                state: null,
                error: e instanceof Error ? e.message : "无法读取",
              };
            }
          }),
        );
      const [core, superpowers] = await Promise.all([
        fetchSuite("core"),
        fetchSuite("superpowers"),
      ]);
      return { core, superpowers };
    },
  });

  const cliChange = useMutation({
    mutationFn: (action: "install" | "uninstall") => cli({ action }),
    onSuccess: async (result, action) => {
      cache.setQueryData(cliKey, result);
      if (!tools.data?.configured) {
        // 侧栏首次挂载时，安装程序可能还没有创建 repos.json。
        const appearance = theme.appearance;
        if (action === "install" && result.configured && appearance)
          await sync({ appearance }).catch(() => {});
        void cache.invalidateQueries({
          queryKey: ["paseo-software-factory", hostId],
        });
      }
    },
    onSettled: () => {
      setCliConfirm(false);
      void tools.refetch();
      void scopes.refetch();
    },
  });

  const t = tools.data;
  const rows = scopes.data?.[suite] ?? [];
  const selection = rows.filter((r) => picked.includes(r.id));
  const scopeLabel = picked.includes("")
    ? "全局"
    : `${selection.length} 个项目`;
  const toInstall =
    mode === "install" ? selection.filter((r) => r.state?.missing.length) : [];
  const toRemove =
    mode === "uninstall"
      ? selection.filter((r) => r.state?.managed.length)
      : [];

  const targetFor = (id: string, s: Suite) =>
    id ? { projectId: id, suite: s } : { global: true as const, suite: s };

  const skillChange = useMutation({
    mutationFn: async (action: "install" | "uninstall") => {
      const failures: string[] = [];
      const items = action === "install" ? toInstall : toRemove;
      for (const row of items) {
        try {
          const state = await request({ ...targetFor(row.id, suite), action });
          cache.setQueryData<ScopesBySuite>(scopesKey, (old) =>
            old
              ? {
                  ...old,
                  [suite]: old[suite].map((r) =>
                    r.id === row.id ? { ...r, state } : r,
                  ),
                }
              : old,
          );
        } catch (e) {
          failures.push(
            row.label + "：" + (e instanceof Error ? e.message : "操作失败"),
          );
        }
      }
      return { action, failures, count: items.length - failures.length };
    },
    onSettled: () => {
      setPicked([]);
      setSkillConfirm(false);
      void scopes.refetch();
    },
  });

  const cliOutdated = t?.outdated.length ?? 0;
  const outdatedSkillTargets: {
    id: string;
    label: string;
    suite: Suite;
  }[] = [];
  if (scopes.data) {
    for (const s of ["core", "superpowers"] as const) {
      for (const row of scopes.data[s]) {
        if (row.state?.outdated.length) {
          outdatedSkillTargets.push({ id: row.id, label: row.label, suite: s });
        }
      }
    }
  }
  const hasUpdates = cliOutdated > 0 || outdatedSkillTargets.length > 0;
  const allRows = scopes.data
    ? [...scopes.data.core, ...scopes.data.superpowers]
    : [];
  const hasInstalled =
    (t?.commands.length ?? 0) > 0 ||
    allRows.some((r) => (r.state?.installed.length ?? 0) > 0);

  const updateAll = useMutation({
    mutationFn: async () => {
      const failures: string[] = [];
      let cliUpdated = 0;
      let skillsUpdated = 0;
      if (cliOutdated > 0) {
        try {
          const next = await cli({ action: "update" });
          cache.setQueryData(cliKey, next);
          cliUpdated = next.updated.length;
        } catch (e) {
          failures.push(
            "CLI：" + (e instanceof Error ? e.message : "更新失败"),
          );
        }
      }
      for (const item of outdatedSkillTargets) {
        try {
          const state = await request({
            ...targetFor(item.id, item.suite),
            action: "update",
          });
          cache.setQueryData<ScopesBySuite>(scopesKey, (old) =>
            old
              ? {
                  ...old,
                  [item.suite]: old[item.suite].map((r) =>
                    r.id === item.id ? { ...r, state } : r,
                  ),
                }
              : old,
          );
          if (state.updated.length > 0) skillsUpdated++;
        } catch (e) {
          failures.push(
            item.label + "：" + (e instanceof Error ? e.message : "更新失败"),
          );
        }
      }
      return { cliUpdated, skillsUpdated, failures };
    },
    onSettled: () => {
      setCliConfirm(false);
      setPicked([]);
      setSkillConfirm(false);
      void tools.refetch();
      void scopes.refetch();
      void cache.invalidateQueries({
        queryKey: ["paseo-software-factory", hostId],
      });
    },
  });

  useEffect(() => {
    if (!cliConfirm) return;
    const timer = setTimeout(() => setCliConfirm(false), 6000);
    return () => clearTimeout(timer);
  }, [cliConfirm]);

  const anyBusy =
    cliChange.isPending ||
    skillChange.isPending ||
    updateAll.isPending ||
    tools.isFetching ||
    scopes.isFetching;

  const installed = t?.commands.length === 2 && t.configured;
  const external = installed && !t.managed.length;
  const cliLabel = tools.isError
    ? "重试"
    : cliChange.isPending
      ? cliChange.variables === "install"
        ? "安装中…"
        : "卸载中…"
      : !t
        ? "检查中…"
        : !installed
          ? "安装"
          : external
            ? "外部安装"
            : cliConfirm
              ? "确认卸载"
              : "卸载";

  const checkErrors: string[] = [];
  if (tools.error) {
    checkErrors.push(
      "CLI：" + (tools.error instanceof Error ? tools.error.message : "检查失败"),
    );
  }
  if (scopes.error) {
    checkErrors.push(
      "Skills：" +
        (scopes.error instanceof Error ? scopes.error.message : "检查失败"),
    );
  }
  const seenRowErrors = new Set<string>();
  for (const row of allRows) {
    if (!row.error) continue;
    const msg = `${row.label}：${row.error}`;
    if (seenRowErrors.has(msg)) continue;
    seenRowErrors.add(msg);
    checkErrors.push(msg);
  }
  const hasCheckErrors =
    tools.isError || scopes.isError || checkErrors.length > 0;

  const updateParts = [
    cliOutdated > 0 ? `CLI ${cliOutdated} 项` : "",
    outdatedSkillTargets.length > 0
      ? `Skills ${outdatedSkillTargets.length} 处`
      : "",
  ].filter(Boolean);
  const updateLabel = hasUpdates
    ? `可更新 · ${updateParts.join(" / ")}${hasCheckErrors ? "（部分检测失败）" : ""}`
    : tools.isLoading || scopes.isLoading
      ? "检查版本状态…"
      : hasCheckErrors
        ? "版本检测失败"
        : hasInstalled
          ? "已是最新"
          : "尚未安装";

  const updateResult = updateAll.data;
  const updateResultParts = updateResult
    ? [
        updateResult.cliUpdated > 0 ? `CLI ${updateResult.cliUpdated} 项` : "",
        updateResult.skillsUpdated > 0
          ? `Skills ${updateResult.skillsUpdated} 处`
          : "",
      ].filter(Boolean)
    : [];
  const updateHint = updateAll.isPending
    ? "正在更新插件管理且未修改的 CLI 与 Skills…"
    : updateResult && updateResultParts.length > 0
      ? `已更新 · ${updateResultParts.join(" / ")}。外部工具与用户自改技能已保留。`
      : updateResult && updateResult.failures.length === 0
        ? "未发现需要更新的受管项，外部工具与用户自改技能已保留。"
        : "仅更新插件管理且未修改的内容，外部工具与用户自改技能安全保留。";

  const toggle = (id: string, next: "install" | "uninstall") => {
    skillChange.reset();
    setSkillConfirm(false);
    setMode(next);
    setPicked((prev) =>
      mode !== next
        ? [id]
        : prev.includes(id)
          ? prev.filter((x) => x !== id)
          : id
            ? [...prev.filter(Boolean), id]
            : [""],
    );
  };
  const skillResult = skillChange.data;

  return (
    <SettingsSection title="工具与技能">
      <SettingsCard>
        <SettingsAction
          label={updateLabel}
          hint={updateHint}
          error={
            updateResult?.failures.join("\n") ||
            updateAll.error?.message ||
            (checkErrors.length > 0 ? checkErrors.join("\n") : undefined)
          }
          actionLabel={
            updateAll.isPending
              ? "更新中…"
              : hasUpdates
                ? "更新"
                : hasCheckErrors
                  ? "重试"
                  : "检查更新"
          }
          disabled={anyBusy}
          onPress={() => {
            if (hasUpdates) {
              updateAll.mutate();
            } else {
              updateAll.reset();
              void tools.refetch();
              void scopes.refetch();
            }
          }}
        />
        <SectionDivider color={colors.border} />
        <SubHeading title="主机命令行工具" color={colors.foregroundMuted} />
        <SettingsAction
          label={
            t
              ? `CLI  ${t.commands.length}/2${t.outdated.length ? " · 可更新" : ""}`
              : "检查 CLI"
          }
          hint={
            cliConfirm && installed
              ? "仅卸载 " +
                t.managed.join("、") +
                "，保留配置和外部命令。6 秒后自动取消。"
              : external
                ? "当前命令由其他工具管理。"
                : (t
                    ? cliModeSummary(t.sources)
                    : "软件工厂和 CSR · 所有项目共用") +
                  (t && !t.onPath ? "。请将 ~/.local/bin 加入 PATH。" : "")
          }
          error={tools.error?.message || cliChange.error?.message}
          actionLabel={cliLabel}
          disabled={anyBusy || (!tools.isError && external)}
          onPress={() => {
            if (tools.isError) void tools.refetch();
            else if (!installed) cliChange.mutate("install");
            else if (!external && cliConfirm) cliChange.mutate("uninstall");
            else if (!external) setCliConfirm(true);
          }}
        />
        <SectionDivider color={colors.border} />
        <SubHeading title="Skills 安装范围" color={colors.foregroundMuted} />
        <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
          <View
            accessibilityRole="tablist"
            style={{
              flexDirection: "row",
              backgroundColor: colors.surface2,
              borderRadius: 9,
              padding: 3,
            }}
          >
            {(["core", "superpowers"] as const).map((value) => {
              const selected = suite === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="tab"
                  accessibilityState={{ selected, disabled: anyBusy }}
                  disabled={anyBusy}
                  onPress={() => {
                    if (selected) return;
                    setPicked([]);
                    setSkillConfirm(false);
                    skillChange.reset();
                    setSuite(value);
                  }}
                  style={{
                    flex: 1,
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: 36,
                    borderRadius: 6,
                    backgroundColor: selected ? colors.accent : "transparent",
                  }}
                >
                  <Text
                    style={{
                      color: selected
                        ? colors.accentForeground
                        : colors.foreground,
                      fontSize: 14,
                      fontWeight: selected ? "600" : "400",
                    }}
                  >
                    {value === "core" ? "软件工厂" : "Superpowers"}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
            {suite === "core"
              ? "包含工厂交付、减法审查、复盘、手绘白板图和 CSR 审查技能。"
              : "包含头脑风暴、TDD、调试和验证等通用方法技能。"}
          </Text>
        </View>
        {rows.map(({ id, label, path, state, error }) => {
          const pending = picked.includes(id);
          const count = state?.installed.length ?? 0;
          const outdatedCount = state?.outdated.length ?? 0;
          const checked = pending ? mode === "install" : count === state?.total;
          const mixed = !pending && count > 0 && count < (state?.total ?? 0);
          const readOnly =
            !!state && !state.missing.length && !state.managed.length;
          const disabled = anyBusy || !state || readOnly;
          return (
            <Pressable
              key={id || "global"}
              accessibilityRole="checkbox"
              accessibilityLabel={label}
              accessibilityState={{
                checked: mixed ? "mixed" : checked,
                disabled,
              }}
              disabled={disabled}
              onPress={() =>
                toggle(id, state?.missing.length ? "install" : "uninstall")
              }
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 16,
                minHeight: 46,
                paddingVertical: 9,
                backgroundColor: pending ? colors.surface2 : "transparent",
              }}
            >
              <CheckBox
                theme={theme}
                checked={checked}
                mixed={mixed}
                readOnly={readOnly}
              />
              <View style={{ flex: 1, gap: 3 }}>
                <Text
                  style={{
                    color: colors.foreground,
                    fontSize: 14,
                    fontWeight: checked ? "600" : "400",
                  }}
                >
                  {label}
                </Text>
                {(!id || pending) && (
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                    {id ? path + "/.agents/skills/" : path + " · 所有项目共享"}
                  </Text>
                )}
                {!!error && (
                  <Text style={{ fontSize: 12, color: colors.statusDanger }}>
                    {error}
                  </Text>
                )}
                {(pending || mixed) && !!state?.preserved.length && (
                  <Text style={{ fontSize: 12, color: colors.foregroundMuted }}>
                    保留已有内容：{state.preserved.join("、")}
                  </Text>
                )}
              </View>
              {state && (
                <Text
                  style={{
                    fontSize: 13,
                    color:
                      !pending && outdatedCount > 0
                        ? colors.statusWarning
                        : count === state.total
                          ? colors.statusSuccess
                          : colors.foregroundMuted,
                  }}
                >
                  {pending
                    ? mode === "install"
                      ? "待安装 · "
                      : "待卸载 · "
                    : outdatedCount > 0
                      ? "可更新 · "
                      : readOnly
                        ? "非插件管理 · "
                        : ""}
                  {count}/{state.total}
                </Text>
              )}
            </Pressable>
          );
        })}
        <SettingsAction
          label={
            scopes.isError
              ? "无法读取项目"
              : selection.length
                ? (skillConfirm
                    ? "确认卸载 · "
                    : mode === "install"
                      ? "待安装 · "
                      : "待卸载 · ") + scopeLabel
                : "勾选范围安装，取消勾选范围卸载"
          }
          hint={
            toRemove.length
              ? "只卸载插件安装且未修改的 Skills。"
              : skillResult
                ? (skillResult.action === "install" ? "已安装" : "已卸载") +
                  " · " +
                  skillResult.count +
                  " 处"
                : "对勾表示已装齐，横线表示部分安装。灰色勾选项由外部管理。"
          }
          error={
            scopes.error?.message ||
            skillResult?.failures.join("\n") ||
            skillChange.error?.message
          }
          actionLabel={
            anyBusy
              ? "处理中…"
              : !selection.length
                ? "刷新"
                : toRemove.length
                  ? skillConfirm
                    ? "确认卸载"
                    : "卸载"
                  : "安装"
          }
          disabled={
            anyBusy ||
            (!!selection.length && !(toInstall.length || toRemove.length))
          }
          onPress={() => {
            if (!selection.length) void scopes.refetch();
            else if (toRemove.length && !skillConfirm) setSkillConfirm(true);
            else skillChange.mutate(mode);
          }}
        />
      </SettingsCard>
    </SettingsSection>
  );
}

function CheckBox({
  theme,
  checked,
  mixed = false,
  readOnly = false,
}: {
  theme: PluginTheme;
  checked: boolean;
  mixed?: boolean;
  readOnly?: boolean;
}) {
  const colors = theme.colors;
  return (
    <View
      style={{
        width: 19,
        height: 19,
        borderRadius: 5,
        borderWidth: 1.5,
        borderColor:
          checked || mixed
            ? readOnly
              ? colors.foregroundMuted
              : colors.accent
            : colors.foregroundMuted,
        backgroundColor:
          checked || mixed
            ? readOnly
              ? colors.foregroundMuted
              : colors.accent
            : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {(checked || mixed) && (
        <Icon
          name={mixed ? "Minus" : "Check"}
          color={readOnly ? colors.surface0 : colors.accentForeground}
          size={15}
        />
      )}
    </View>
  );
}
