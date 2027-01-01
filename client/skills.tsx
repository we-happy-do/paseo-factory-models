import { useRpc } from "@getpaseo/plugin/client";
import {
  SettingsSection,
  SettingsCard,
  SettingsAction,
  SettingsSelect,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { cliRpc, projectsRpc, skillsRpc } from "../shared/skills";

export function SkillInstaller({ hostId }: { hostId: string }) {
  const cache = useQueryClient();
  const list = useRpc(projectsRpc),
    cli = useRpc(cliRpc),
    skills = useRpc(skillsRpc);
  const [projectId, select] = useState("");
  const [confirm, setConfirm] = useState<"cli" | "skills" | null>(null);
  const projects = useQuery({
    queryKey: ["projects.factory", hostId],
    queryFn: () => list({}),
    retry: false,
  });
  const project = projects.data?.find((p) => p.id === projectId);
  const cliKey = ["factory.cli", hostId],
    skillKey = ["factory.skills", hostId, projectId];
  const tools = useQuery({
    queryKey: cliKey,
    queryFn: () => cli({ action: "status" }),
    retry: false,
  });
  const local = useQuery({
    queryKey: skillKey,
    queryFn: () => skills({ projectId, action: "status" }),
    enabled: !!project,
    retry: false,
  });
  const change = useMutation({
    mutationFn: async ({
      scope,
      action,
    }: {
      scope: "cli" | "skills";
      action: "install" | "uninstall";
    }) => {
      if (scope === "cli") {
        const result = await cli({ action });
        cache.setQueryData(cliKey, result);
        if (!tools.data?.configured)
          void cache.invalidateQueries({
            queryKey: ["paseo-factory-models", hostId],
          });
      } else cache.setQueryData(skillKey, await skills({ projectId, action }));
    },
    onSettled: () => {
      setConfirm(null);
      void tools.refetch();
      if (project) void local.refetch();
    },
  });
  const busy = change.isPending;
  const t = tools.data,
    s = local.data;
  function remove(scope: "cli" | "skills", names: string[]) {
    if (!names.length) return null;
    return (
      <SettingsAction
        label={
          confirm === scope
            ? "确认卸载？"
            : scope === "cli"
              ? "卸载主机 CLI"
              : "卸载项目 Skills"
        }
        hint={names.join("、")}
        disabled={busy}
        actionLabel={confirm === scope ? "确认卸载" : "卸载"}
        onPress={() =>
          confirm === scope
            ? change.mutate({ scope, action: "uninstall" })
            : setConfirm(scope)
        }
      />
    );
  }
  return (
    <>
      <SettingsSection title="主机命令行工具">
        <SettingsCard>
          <SettingsAction
            label={t ? `CLI  ${t.commands.length}/2` : "检查 CLI"}
            hint={
              confirm === "cli"
                ? "所有项目共用这些命令。保留配置、源码仓和已有外部命令。"
                : "软件工厂和 CSR。安装到 ~/.local/bin，不安装 Skills。" +
                  (t && !t.onPath ? " 请将此目录加入 PATH。" : "")
            }
            error={
              tools.error?.message ||
              (change.variables?.scope === "cli" ? change.error?.message : null)
            }
            actionLabel={
              confirm === "cli"
                ? "取消"
                : tools.isError
                  ? "重试"
                  : t?.commands.length === 2 && t.configured
                    ? "已安装"
                    : "安装 CLI"
            }
            disabled={
              busy ||
              tools.isFetching ||
              (confirm !== "cli" && t?.commands.length === 2 && t.configured)
            }
            onPress={() =>
              confirm === "cli"
                ? setConfirm(null)
                : tools.isError
                  ? void tools.refetch()
                  : change.mutate({ scope: "cli", action: "install" })
            }
          />
          {t && remove("cli", t.managed)}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="项目 Skills">
        <SettingsCard>
          <SettingsSelect
            label="Paseo 项目"
            hint={
              project
                ? project.path + "/.agents/skills/"
                : "选择项目后手动安装，仅作用于该项目。"
            }
            value={project?.id ?? "请选择项目"}
            options={(projects.data ?? []).map((p) => ({
              label: p.label,
              value: p.id,
            }))}
            disabled={busy || !projects.data?.length}
            error={projects.error?.message}
            onValueChange={(id) => {
              select(id);
              setConfirm(null);
              change.reset();
            }}
          />
          {project && (
            <SettingsAction
              label={s ? `Skills  ${s.ready.length}/5` : "检查项目"}
              hint={
                s?.preserved.length
                  ? "保留同名或已修改内容：" + s.preserved.join("、")
                  : "交付、简化、复盘、审查与整改。保留项目已有内容。"
              }
              error={
                local.error?.message ||
                (change.variables?.scope === "skills"
                  ? change.error?.message
                  : null)
              }
              actionLabel={
                confirm === "skills"
                  ? "取消"
                  : local.isError
                    ? "重试"
                    : s && !s.missing.length
                      ? "重新检查"
                      : "安装到项目"
              }
              disabled={busy || local.isFetching}
              onPress={() =>
                confirm === "skills"
                  ? setConfirm(null)
                  : s?.missing.length
                    ? change.mutate({ scope: "skills", action: "install" })
                    : void local.refetch()
              }
            />
          )}
          {project && s && remove("skills", s.managed)}
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
