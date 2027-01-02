import { useState } from "react";
import { Platform, Text, TextInput, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
} from "@getpaseo/plugin/client/ui";
import { postMergeRpc, type PostMergeTarget } from "../shared/post-merge";

type Props = { hostId: string; theme: PluginTheme };

function normalizeLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function formatOptionLabel(target: PostMergeTarget): string {
  if (target.kind === "defaults") {
    return target.commands.length
      ? `${target.label}（已配置 ${target.commands.length} 条）`
      : target.label;
  }
  return target.overridesDefault ? `${target.label}（已单独配置）` : target.label;
}

export function PostMergeConfig({ hostId, theme }: Props) {
  const colors = theme.colors;
  const cache = useQueryClient();
  const queryKey = ["paseo-software-factory.post-merge", hostId];
  const request = useRpc(postMergeRpc);

  const query = useQuery({
    queryKey,
    queryFn: () => request({}),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });

  const [selectedKey, setSelectedKey] = useState("defaults");
  const [draft, setDraft] = useState<string>();

  const data = query.data;
  const targets = data?.targets ?? [];
  const activeTarget =
    targets.find((item) => item.key === selectedKey) ?? targets[0];

  const save = useMutation({
    mutationFn: (payload: {
      version: string;
      targetKey: string;
      root?: string;
      lines: string[];
    }) => request({ save: payload }),
    onSuccess: (result, variables) => {
      cache.setQueryData(queryKey, result);
      void cache.invalidateQueries({
        queryKey: ["paseo-software-factory", hostId],
      });
      const matched =
        result.targets.find((item) => item.key === variables.targetKey) ??
        (variables.root
          ? result.targets.find((item) => item.root === variables.root)
          : undefined);
      if (matched) setSelectedKey(matched.key);
      setDraft(undefined);
    },
  });

  const savedText = activeTarget ? activeTarget.commands.join("\n") : "";
  const text = draft ?? savedText;
  const normalizedDraft = normalizeLines(text);
  const dirty =
    activeTarget !== undefined &&
    (normalizedDraft.length !== activeTarget.commands.length ||
      normalizedDraft.some((line, idx) => line !== activeTarget.commands[idx]));

  const busy = save.isPending || query.isFetching;
  const isDefaults = !activeTarget || activeTarget.kind === "defaults";

  const scopeHint = isDefaults
    ? "对未单独配置收尾命令的仓库生效。"
    : `${activeTarget.root ? activeTarget.root + " · " : ""}${
        activeTarget.overridesDefault
          ? "当前已单独配置，覆盖全局默认。"
          : "当前继承全局默认配置。"
      }`;

  return (
    <SettingsSection title="合入后收尾">
      <SettingsCard>
        {data && activeTarget && (
          <>
            <SettingsSelect
              label="配置范围"
              hint={scopeHint}
              value={activeTarget.key}
              options={targets.map((item) => ({
                value: item.key,
                label: formatOptionLabel(item),
              }))}
              disabled={busy}
              onValueChange={(value) => {
                save.reset();
                setSelectedKey(value);
                setDraft(undefined);
              }}
            />
            <View
              style={{
                height: 1,
                backgroundColor: colors.border,
                marginHorizontal: 16,
                marginVertical: 4,
              }}
            />
            <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 6 }}>
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: colors.foregroundMuted,
                }}
              >
                收尾命令
              </Text>
              <TextInput
                multiline
                editable={!busy}
                value={text}
                onChangeText={(value) => {
                  save.reset();
                  setDraft(value);
                }}
                placeholder={
                  "每行一条命令，例如：\nnpm run build\npaseo plugin install ."
                }
                placeholderTextColor={colors.foregroundMuted}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                style={{
                  minHeight: 108,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface0,
                  color: colors.foreground,
                  fontFamily: Platform.select({
                    ios: "Menlo",
                    android: "monospace",
                    default: "monospace",
                  }),
                  fontSize: 12,
                  lineHeight: 18,
                  textAlignVertical: "top",
                  opacity: busy ? 0.6 : 1,
                }}
              />
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 17,
                  color: colors.foregroundMuted,
                }}
              >
                {isDefaults
                  ? "PR 合入后在仓库主目录按顺序执行。每行一条命令，留空表示默认不执行收尾命令。"
                  : "PR 合入后在仓库主目录按顺序执行。每行一条命令，单仓留空保存即清除覆盖并回退继承全局默认。"}
              </Text>
            </View>
            <View
              style={{
                height: 1,
                backgroundColor: colors.border,
                marginHorizontal: 16,
                marginVertical: 4,
              }}
            />
            <SettingsAction
              label={
                save.isSuccess
                  ? "已保存"
                  : isDefaults
                    ? "保存全局默认"
                    : "保存当前仓库"
              }
              hint={
                isDefaults
                  ? "保存到本机 repos.json，写入前自动备份为 repos.json.before-plugin。"
                  : normalizedDraft.length > 0
                    ? "仅保存到本机 repos.json，不修改目标业务仓库文件。"
                    : "留空保存将清除单仓配置，回退继承全局默认。"
              }
              actionLabel={save.isPending ? "保存中…" : "保存"}
              disabled={!dirty || busy}
              onPress={() => {
                save.mutate({
                  version: data.version,
                  targetKey: activeTarget.key,
                  root: activeTarget.root,
                  lines: text.split(/\r?\n/),
                });
              }}
            />
          </>
        )}
        <SettingsAction
          label={query.isFetching ? "正在读取配置…" : "重新加载"}
          hint={
            dirty
              ? "丢弃未保存的编辑，重新读取配置和项目列表。"
              : "重新读取本机 repos.json 与 Paseo 项目列表。"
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
