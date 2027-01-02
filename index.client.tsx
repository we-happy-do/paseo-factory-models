import { SkillInstaller } from "./client/skills";
import { PostMergeConfig } from "./client/post-merge";
import { factoryQueryKeys } from "./client/post-merge-state";
import brand from "./client/icon.svg";
import { ScrollView, Text, View } from "react-native";
import factoryIcon from "./client/factory.svg";
import type {
  PluginClientContext,
  PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import {
  Icon,
  SettingsSection,
  SettingsCard,
  SettingsSelect,
  SettingsAction,
  SidebarRow,
} from "@getpaseo/plugin/client/ui";
import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  modelsRpc,
  roles,
  whiteboardSyncRpc,
  type Appearance,
  type WhiteboardMode,
  type Selection,
} from "./shared/models";

const titles = {
  flash: ["Flash", "本地修复、CI 修复"],
  pro: ["Pro", "开发、返工、审查整改"],
  cross_validation: ["交叉验证", "视觉验收、PR 审查"],
};
// Paseo renders an initial for directory installs in its own settings header.
function ModelScreen({ host, layout, theme }: PluginSurfaceProps) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 16 : 28 }}
    >
      <View
        style={{ width: "100%", maxWidth: 720, alignSelf: "center", gap: 20 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Icon icon={{ svg: brand }} size={44} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text
              style={{
                fontSize: 20,
                fontWeight: "600",
                color: theme.colors.foreground,
              }}
            >
              软件工厂
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 13,
                color: theme.colors.foreground,
                opacity: 0.65,
              }}
            >
              {host.label}
            </Text>
          </View>
        </View>
        <Form key={host.id} hostId={host.id} theme={theme} />
        <PostMergeConfig
          key={"post-merge-" + host.id}
          hostId={host.id}
          theme={theme}
        />
        <SkillInstaller
          theme={theme}
          key={"skills-" + host.id}
          hostId={host.id}
        />
      </View>
    </ScrollView>
  );
}
function ModelSettings({ host, theme }: PluginSurfaceProps) {
  return (
    <>
      <Form key={host.id} hostId={host.id} theme={theme} />
      <PostMergeConfig
        key={"post-merge-" + host.id}
        hostId={host.id}
        theme={theme}
      />
      <SkillInstaller
        theme={theme}
        key={"skills-" + host.id}
        hostId={host.id}
      />
    </>
  );
}
function Form({ hostId, theme }: { hostId: string; theme: PluginTheme }) {
  const appearance: Appearance | undefined = theme.appearance;
  const colors = theme.colors;
  const cache = useQueryClient();
  const queryKeys = factoryQueryKeys(hostId);
  const queryKey = queryKeys.models;
  const request = useRpc(modelsRpc);
  const query = useQuery({
    queryKey,
    queryFn: () => request({}),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  const [draft, setDraft] = useState<{
    selected: Selection;
    whiteboard: WhiteboardMode;
    version: string;
  }>();
  const save = useMutation({
    mutationFn: (pending: NonNullable<typeof draft>) =>
      request({ save: { ...pending, clientAppearance: appearance } }),
    onSuccess: (result) => {
      cache.setQueryData(queryKey, result);
      void cache.invalidateQueries({
        queryKey: queryKeys.postMerge,
      });
      setDraft(undefined);
    },
  });
  const data = query.data;
  const selected = draft?.selected ?? data?.selected;
  const whiteboard = draft?.whiteboard ?? data?.whiteboard.mode;
  const dirty =
    whiteboard !== data?.whiteboard.mode ||
    roles.some((r) => selected?.[r] !== data?.selected[r]);
  const busy = save.isPending || query.isFetching;
  return (
    <SettingsSection title="默认配置">
      <SettingsCard>
        {data && selected && (
          <>
            <Text
              style={{
                paddingHorizontal: 16,
                paddingTop: 12,
                paddingBottom: 4,
                fontSize: 12,
                fontWeight: "600",
                color: colors.foregroundMuted,
              }}
            >
              默认模型
            </Text>
            {roles.map((role) => (
              <SettingsSelect
                key={role}
                label={titles[role][0]}
                hint={titles[role][1]}
                value={
                  data.options[role].some((o) => o.value === selected[role])
                    ? selected[role]
                    : selected[role]
                      ? "当前模型已隐藏或不可用"
                      : "请选择模型"
                }
                options={data.options[role]}
                disabled={busy || !data.options[role].length}
                onValueChange={(v) => {
                  save.reset();
                  setDraft({
                    version: draft?.version ?? data.version,
                    selected: { ...selected, [role]: v },
                    whiteboard: whiteboard ?? data.whiteboard.mode,
                  });
                }}
              />
            ))}
          </>
        )}
        {data && selected && whiteboard && (
          <>
            <View
              style={{
                height: 1,
                backgroundColor: colors.border,
                marginHorizontal: 16,
                marginVertical: 4,
              }}
            />
            <Text
              style={{
                paddingHorizontal: 16,
                paddingTop: 10,
                paddingBottom: 4,
                fontSize: 12,
                fontWeight: "600",
                color: colors.foregroundMuted,
              }}
            >
              手绘白板
            </Text>
            <SettingsSelect<WhiteboardMode>
              label="白板主题"
              value={whiteboard}
              options={[
                { value: "auto", label: "跟随客户端" },
                { value: "dark", label: "深色（深炭灰）" },
                { value: "light", label: "浅色（暖白）" },
              ]}
              hint={
                (whiteboard === "auto"
                  ? appearance
                    ? `客户端当前为${appearance === "dark" ? "深色" : "浅色"}。`
                    : "客户端未提供明暗，沿用当前主题，默认深色。"
                  : "") + "仅影响新画的白板图，历史图片保持原样。"
              }
              disabled={busy}
              onValueChange={(value) => {
                save.reset();
                setDraft({
                  version: draft?.version ?? data.version,
                  selected,
                  whiteboard: value,
                });
              }}
            />
          </>
        )}
        {data && (
          <View
            style={{
              height: 1,
              backgroundColor: colors.border,
              marginHorizontal: 16,
              marginVertical: 4,
            }}
          />
        )}
        {data && (
          <SettingsAction
            label={save.isSuccess ? "已保存" : "应用到所有仓库"}
            hint="保存默认模型和白板主题。已有的仓库和阶段覆盖仍优先。"
            actionLabel={save.isPending ? "保存中…" : "保存"}
            disabled={!dirty || busy}
            onPress={() => draft && save.mutate(draft)}
          />
        )}
        <SettingsAction
          label={query.isFetching ? "正在读取配置…" : "重新加载"}
          hint={
            dirty
              ? "丢弃未保存的选择，重新读取配置和模型列表。"
              : data?.warning || "从 Paseo 获取支持当前思考强度的模型。"
          }
          error={save.error?.message || query.error?.message}
          actionLabel="刷新"
          disabled={busy}
          onPress={() => {
            save.reset();
            setDraft(undefined);
            void query.refetch();
          }}
        />
      </SettingsCard>
    </SettingsSection>
  );
}

export default function contribute(client: PluginClientContext) {
  const title = "软件工厂";
  const icon = { svg: factoryIcon };
  client.addScreen({ id: "models", title, Component: ModelScreen });
  client.addSettingsScreen({
    id: "models",
    title,
    icon,
    Component: ModelSettings,
  });
  client.addCommandCenterItem({
    id: "models",
    title,
    icon,
    context: "global",
    onSelect: ({ openScreen }) => openScreen({ screenId: "models" }),
  });
  client.addSidebarHeaderItem({
    id: "models",
    title,
    Component: ({ openScreen, currentScreen, theme, host }) => {
      const sync = useRpc(whiteboardSyncRpc);
      const cache = useQueryClient();
      const appearance = theme.appearance;
      useEffect(() => {
        if (appearance !== "dark" && appearance !== "light") return;
        void sync({ appearance })
          .then((changed) => {
            if (changed)
              return cache.invalidateQueries({
                queryKey: factoryQueryKeys(host.id).root,
              });
          })
          .catch(() => {});
      }, [appearance, host.id, sync, cache]);
      return (
        <SidebarRow
          icon={icon}
          active={currentScreen?.screenId === "models"}
          onPress={() => openScreen({ screenId: "models" })}
        />
      );
    },
  });
  return () => {};
}
