import { useRpc } from "@getpaseo/plugin/client";
import {
  SettingsSection,
  SettingsCard,
  SettingsAction,
  Icon,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { cliRpc, projectsRpc, skillsRpc } from "../shared/skills";

import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, View, Text } from "react-native";
type Props = { hostId: string; theme: PluginTheme };
export function SkillInstaller({ hostId, theme }: Props) {
  const cache = useQueryClient();
  const cli = useRpc(cliRpc);
  const [confirm, setConfirm] = useState(false);
  const cliKey = ["factory.cli", hostId];
  const tools = useQuery({
    queryKey: cliKey,
    queryFn: () => cli({ action: "status" }),
    retry: false,
  });
  const change = useMutation({
    mutationFn: (action: "install" | "uninstall") => cli({ action }),
    onSuccess: (result) => {
      cache.setQueryData(cliKey, result);
      if (!tools.data?.configured)
        void cache.invalidateQueries({
          queryKey: ["paseo-factory-models", hostId],
        });
    },
    onSettled: () => {
      setConfirm(false);
      void tools.refetch();
    },
  });
  const t = tools.data,
    busy = change.isPending;
  const installed = t?.commands.length === 2 && t.configured;
  const external = installed && !t.managed.length;
  useEffect(() => {
    if (!confirm) return;
    const timer = setTimeout(() => setConfirm(false), 6000);
    return () => clearTimeout(timer);
  }, [confirm]);
  const cliLabel = tools.isError
    ? "重试"
    : busy
      ? change.variables === "install"
        ? "安装中…"
        : "卸载中…"
      : !t
        ? "检查中…"
        : !installed
          ? "安装"
          : external
            ? "外部安装"
            : confirm
              ? "确认卸载"
              : "卸载";
  return (
    <>
      <SettingsSection title="主机命令行工具">
        <SettingsCard>
          <SettingsAction
            label={t ? `CLI  ${t.commands.length}/2` : "检查 CLI"}
            hint={
              confirm && installed
                ? "仅卸载 " +
                  t.managed.join("、") +
                  "，保留配置和外部命令。6 秒后自动取消。"
                : external
                  ? "当前命令由其他工具管理。"
                  : "软件工厂和 CSR · 所有项目共用" +
                    (t && !t.onPath ? "。请将 ~/.local/bin 加入 PATH。" : "")
            }
            error={tools.error?.message || change.error?.message}
            actionLabel={cliLabel}
            disabled={busy || tools.isFetching || (!tools.isError && external)}
            onPress={() => {
              if (tools.isError) void tools.refetch();
              else if (!installed) change.mutate("install");
              else if (!external && confirm) change.mutate("uninstall");
              else if (!external) setConfirm(true);
            }}
          />
        </SettingsCard>
      </SettingsSection>
      <SkillScopes hostId={hostId} theme={theme} locked={busy} />
    </>
  );
}

function SkillScopes({ hostId, theme, locked }: Props & { locked: boolean }) {
  const colors = theme.colors;
  const list = useRpc(projectsRpc),
    request = useRpc(skillsRpc);
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<"install" | "uninstall">("install");
  const [confirm, setConfirm] = useState(false);
  const cache = useQueryClient();
  const [includeSuperpowers, setIncludeSuperpowers] = useState(true);
  const key = ["factory.scopes", hostId, includeSuperpowers];
  const target = (id: string) =>
    id
      ? { projectId: id, includeSuperpowers }
      : { global: true as const, includeSuperpowers };
  const query = useQuery({
    queryKey: key,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const choices = [
        { id: "", label: "全局安装", path: "~/.agents/skills/" },
        ...(await list({})).filter((p) => p.id.length > 0),
      ];
      return Promise.all(
        choices.map(async (row) => {
          try {
            return {
              ...row,
              state: await request({ ...target(row.id), action: "status" }),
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
    },
  });
  const rows = query.data ?? [];
  const selection = rows.filter((r) => picked.includes(r.id));
  const scope = picked.includes("") ? "全局" : `${selection.length} 个项目`;
  const install =
    mode === "install" ? selection.filter((r) => r.state?.missing.length) : [];
  const remove =
    mode === "uninstall"
      ? selection.filter((r) => r.state?.managed.length)
      : [];
  const change = useMutation({
    mutationFn: async (action: "install" | "uninstall") => {
      const failures: string[] = [];
      const items = action === "install" ? install : remove;
      for (const row of items) {
        try {
          const state = await request({ ...target(row.id), action });
          cache.setQueryData<typeof rows>(key, (old) =>
            old?.map((r) => (r.id === row.id ? { ...r, state } : r)),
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
      setConfirm(false);
      void query.refetch();
    },
  });
  const busy = locked || query.isFetching || change.isPending;
  const toggle = (id: string, next: "install" | "uninstall") => {
    change.reset();
    setConfirm(false);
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
  const result = change.data;
  return (
    <SettingsSection title="Skills 安装范围">
      <SettingsCard>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel="同时安装 Superpowers 技能套件"
          accessibilityState={{ checked: includeSuperpowers, disabled: busy }}
          disabled={busy}
          onPress={() => {
            setPicked([]);
            setConfirm(false);
            change.reset();
            setIncludeSuperpowers((value) => !value);
          }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <CheckBox theme={theme} checked={includeSuperpowers} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text
              style={{
                color: colors.foreground,
                fontSize: 14,
                fontWeight: "600",
              }}
            >
              同时安装 Superpowers 技能套件
            </Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              含
              using-superpowers、brainstorming、TDD、调试和验证等技能。保留本地版本。使用其他技能体系时可取消勾选，安装和卸载都只处理
              5 个自有技能。
            </Text>
          </View>
        </Pressable>
        {rows.map(({ id, label, path, state, error }) => {
          const pending = picked.includes(id);
          const count = state?.installed.length ?? 0;
          const checked = pending ? mode === "install" : count === state?.total;
          const mixed = !pending && count > 0 && count < (state?.total ?? 0);
          const readOnly =
            !!state && !state.missing.length && !state.managed.length;
          const disabled = busy || !state || readOnly;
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
                      count === state?.total
                        ? colors.statusSuccess
                        : colors.foregroundMuted,
                  }}
                >
                  {pending
                    ? mode === "install"
                      ? "待安装 · "
                      : "待卸载 · "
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
            query.isError
              ? "无法读取项目"
              : selection.length
                ? (confirm
                    ? "确认卸载 · "
                    : mode === "install"
                      ? "待安装 · "
                      : "待卸载 · ") + scope
                : "勾选范围安装，取消勾选范围卸载"
          }
          hint={
            remove.length
              ? "只卸载插件安装且未修改的 Skills。"
              : result
                ? (result.action === "install" ? "已安装" : "已卸载") +
                  " · " +
                  result.count +
                  " 处"
                : "对勾表示已装齐，横线表示部分安装。灰色勾选项由外部管理。"
          }
          error={
            query.error?.message ||
            result?.failures.join("\n") ||
            change.error?.message
          }
          actionLabel={
            busy
              ? "处理中…"
              : !selection.length
                ? "刷新"
                : remove.length
                  ? confirm
                    ? "确认卸载"
                    : "卸载"
                  : "安装"
          }
          disabled={
            busy || (!!selection.length && !(install.length || remove.length))
          }
          onPress={() => {
            if (!selection.length) void query.refetch();
            else if (remove.length && !confirm) setConfirm(true);
            else change.mutate(mode);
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
