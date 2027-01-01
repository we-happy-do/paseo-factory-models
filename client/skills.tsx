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
  const [confirm, setConfirm] = useState(false);
  const cache = useQueryClient();
  const key = ["factory.scopes", hostId];
  const target = (id: string) =>
    id ? { projectId: id } : { global: true as const };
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
  const install = selection.filter((r) => r.state?.missing.length);
  const remove = selection.filter((r) => r.state?.managed.length);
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
      setConfirm(false);
      void query.refetch();
    },
  });
  const busy = locked || query.isFetching || change.isPending;
  const toggle = (id: string) => {
    change.reset();
    setConfirm(false);
    setPicked((prev) =>
      prev.includes(id)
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
        {rows.map(({ id, label, path, state, error }) => {
          const checked = picked.includes(id);
          return (
            <Pressable
              key={id || "global"}
              accessibilityRole="checkbox"
              accessibilityLabel={label}
              accessibilityState={{ checked, disabled: busy || !state }}
              disabled={busy || !state}
              onPress={() => toggle(id)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 16,
                minHeight: 46,
                paddingVertical: 9,
                backgroundColor: checked ? colors.surface2 : "transparent",
              }}
            >
              <View
                style={{
                  width: 19,
                  height: 19,
                  borderRadius: 5,
                  borderWidth: 1.5,
                  borderColor: checked ? colors.accent : colors.foregroundMuted,
                  backgroundColor: checked ? colors.accent : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {checked && (
                  <Icon
                    name="Check"
                    color={colors.accentForeground}
                    size={15}
                  />
                )}
              </View>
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
                {(!id || checked) && (
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                    {id ? path + "/.agents/skills/" : path + " · 所有项目共享"}
                  </Text>
                )}
                {!!error && (
                  <Text style={{ fontSize: 12, color: colors.statusDanger }}>
                    {error}
                  </Text>
                )}
                {checked && !!state?.preserved.length && (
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
                      state.ready.length === 5
                        ? colors.statusSuccess
                        : colors.foregroundMuted,
                  }}
                >
                  {state.ready.length}/5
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
                ? "已选 · " + scope
                : "勾选一个或多个项目，或单选全局"
          }
          hint={
            confirm
              ? "只卸载所选范围内由插件安装且未修改的 Skills。"
              : result
                ? (result.action === "install" ? "已安装" : "已卸载") +
                  " · " +
                  result.count +
                  " 处"
                : "右侧为已就绪数量。仅补齐缺少的 Skills。"
          }
          error={
            query.error?.message ||
            result?.failures.join("\n") ||
            change.error?.message
          }
          actionLabel={
            confirm
              ? "取消"
              : query.isError || !selection.length
                ? "刷新"
                : change.isPending
                  ? "处理中…"
                  : install.length
                    ? "安装"
                    : "无需安装"
          }
          disabled={
            busy ||
            (!confirm &&
              !query.isError &&
              selection.length > 0 &&
              !install.length)
          }
          onPress={() =>
            confirm
              ? setConfirm(false)
              : query.isError || !selection.length
                ? void query.refetch()
                : change.mutate("install")
          }
        />
        {!!remove.length && (
          <SettingsAction
            label={
              "卸载 · " +
              (picked.includes("")
                ? "全局"
                : remove.map((p) => p.label).join("、"))
            }
            actionLabel={confirm ? "确认卸载" : "卸载"}
            disabled={busy}
            onPress={() =>
              confirm ? change.mutate("uninstall") : setConfirm(true)
            }
          />
        )}
      </SettingsCard>
    </SettingsSection>
  );
}
