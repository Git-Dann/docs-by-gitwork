"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { useAgents, useSaveAgent, useResetAgent, type AgentConfigRecord } from "@/hooks/use-agents";
import { SettingsCard } from "@/components/settings/settings-card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { fetchProviderModels, getIntegrations, type ModelOption } from "@/lib/api";
import { cn } from "@/lib/format";

const PRODUCT_LABELS: Record<string, string> = {
  pulse: "Pulse",
  study: "Study",
};

function errorText(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

export function AgentsPanel() {
  const { data: agents = [], isLoading } = useAgents();
  // Held by key, not as a snapshot: the row switch can change the record while the editor is open.
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const editing = agents.find((a) => a.agentKey === editingKey) ?? null;

  const byProduct = agents.reduce<Record<string, AgentConfigRecord[]>>((acc, a) => {
    if (!acc[a.product]) acc[a.product] = [];
    acc[a.product].push(a);
    return acc;
  }, {});

  if (isLoading) {
    return <LoadingState label="Loading agents…" className="py-8" />;
  }

  return (
    <div className="space-y-8">
      {Object.entries(byProduct).map(([product, productAgents]) => (
        <SettingsCard key={product} title={PRODUCT_LABELS[product] ?? product}>
          <ul className="divide-y divide-[var(--border-2)]">
            {productAgents.map((agent) => (
              <AgentRow key={agent.agentKey} agent={agent} onEdit={() => setEditingKey(agent.agentKey)} />
            ))}
          </ul>
        </SettingsCard>
      ))}

      {editing ? <AgentEditor key={editing.agentKey} agent={editing} onClose={() => setEditingKey(null)} /> : null}
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex max-w-full shrink-0 items-center truncate rounded-[4px] border border-[var(--border-2)] bg-[var(--surface-1)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-2)]">
      {children}
    </span>
  );
}

function AgentRow({ agent, onEdit }: { agent: AgentConfigRecord; onEdit: () => void }) {
  const saveAgent = useSaveAgent();
  const { success, error } = useToast();

  async function toggle(next: boolean) {
    try {
      await saveAgent.mutateAsync({ agentKey: agent.agentKey, enabled: next });
      success(next ? `${agent.name} is on` : `${agent.name} is off`);
    } catch (e) {
      error(`Couldn't switch ${agent.name} ${next ? "on" : "off"}`, errorText(e));
    }
  }

  return (
    <li className="flex items-center gap-3">
      {/* The whole row opens the editor; the switch sits beside it, not inside (a button can't
          hold a button). */}
      <button type="button" onClick={onEdit} className="group flex min-w-0 flex-1 items-center gap-3 py-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className={cn("text-sm font-semibold", agent.enabled ? "text-[var(--text-1)]" : "text-[var(--text-3)]")}>
              {agent.name}
            </span>
            {agent.systemPromptOverride !== null ? <Chip>Own prompt</Chip> : null}
            {agent.modelOverride !== null ? <Chip>Model: {agent.modelOverride}</Chip> : null}
          </span>
          <span className="mt-0.5 block truncate text-xs text-[var(--text-3)]">{agent.description}</span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-[var(--text-4)] transition group-hover:text-[var(--text-1)]" />
      </button>
      <Switch
        checked={agent.enabled}
        disabled={saveAgent.isPending}
        label={`${agent.name} on`}
        onChange={(next) => void toggle(next)}
      />
    </li>
  );
}

/** The workspace's provider, then its models: the same two calls Settings → AI makes. */
function useWorkspaceModels() {
  return useQuery<ModelOption[]>({
    queryKey: ["settings", "agents", "models"],
    queryFn: async () => {
      const integrations = await getIntegrations();
      return fetchProviderModels(integrations.aiProvider);
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}

type Confirm = null | "discard" | "reset";

function AgentEditor({ agent, onClose }: { agent: AgentConfigRecord; onClose: () => void }) {
  const saveAgent = useSaveAgent();
  const resetAgent = useResetAgent();
  const models = useWorkspaceModels();
  const { success, error } = useToast();
  const [prompt, setPrompt] = useState(agent.systemPromptOverride ?? "");
  const [model, setModel] = useState(agent.modelOverride ?? "");
  const [confirm, setConfirm] = useState<Confirm>(null);

  const promptDirty = agent.hasPrompt && prompt !== (agent.systemPromptOverride ?? "");
  const modelDirty = model !== (agent.modelOverride ?? "");
  const isDirty = promptDirty || modelDirty;
  const hasOverride = agent.systemPromptOverride !== null || agent.modelOverride !== null || !agent.enabled;

  // The saved model stays choosable even when the provider no longer lists it.
  const options = models.data ?? [];
  const listed = options.some((m) => m.id === model);

  // Escape, the backdrop and Cancel all come here: a pasted prompt is never thrown away silently.
  function requestClose() {
    if (confirm) {
      setConfirm(null);
      return;
    }
    if (isDirty) setConfirm("discard");
    else onClose();
  }

  async function handleSave() {
    try {
      await saveAgent.mutateAsync({
        agentKey: agent.agentKey,
        ...(promptDirty ? { systemPromptOverride: prompt.trim() || null } : {}),
        ...(modelDirty ? { modelOverride: model || null } : {}),
      });
      success(`${agent.name} saved`);
      onClose();
    } catch (e) {
      error(`Couldn't save ${agent.name}`, errorText(e));
    }
  }

  async function handleReset() {
    try {
      await resetAgent.mutateAsync(agent.agentKey);
      success(`${agent.name} is back to its defaults`);
      onClose();
    } catch (e) {
      error(`Couldn't reset ${agent.name}`, errorText(e));
      setConfirm(null);
    }
  }

  return (
    <Modal
      open
      onClose={requestClose}
      title={agent.name}
      panelClassName={cn("w-full max-w-xl", agent.hasPrompt && "app-dialog-fixed")}
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
        <p className="text-sm text-[var(--text-3)]">{agent.description}</p>

        {agent.hasPrompt ? (
          <div>
            <label htmlFor="agent-prompt" className="app-field-label">
              Own prompt
            </label>
            <p className="mb-2 text-xs text-[var(--text-3)]">Replaces the built-in prompt. Leave it empty to use ours.</p>
            <textarea
              id="agent-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Paste a prompt here…"
              className="app-textarea font-mono text-xs"
              rows={12}
            />
            {prompt ? (
              <p className="mt-1 text-xs text-[var(--text-3)]">
                {prompt.length.toLocaleString()} characters · {prompt.split(/\s+/).filter(Boolean).length.toLocaleString()} words
              </p>
            ) : null}
          </div>
        ) : null}

        <div>
          <label htmlFor="agent-model" className="app-field-label">
            Model
          </label>
          <select id="agent-model" value={model} onChange={(e) => setModel(e.target.value)} className="app-select">
            <option value="">Workspace default</option>
            {model && !listed ? <option value={model}>{model}</option> : null}
            {options.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          {models.isLoading ? (
            <p className="mt-1 text-xs text-[var(--text-3)]">Loading models…</p>
          ) : models.isError ? (
            <p className="mt-1 text-xs text-[var(--text-3)]">
              Couldn&apos;t load the model list{errorText(models.error) ? `: ${errorText(models.error)}` : ""}.
            </p>
          ) : null}
        </div>
      </div>

      <div className="shrink-0 border-t border-[var(--border-2)] px-5 py-3">
        {confirm === "discard" ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-[var(--text-1)]">Discard your changes?</p>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setConfirm(null)}>
                Keep editing
              </Button>
              <Button type="button" variant="danger" onClick={onClose}>
                Discard
              </Button>
            </div>
          </div>
        ) : confirm === "reset" ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 text-sm text-[var(--text-1)]">
              Reset {agent.name}? Its own prompt and model go, and it&apos;s switched on.
            </p>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button type="button" variant="danger" loading={resetAgent.isPending} onClick={() => void handleReset()}>
                Reset
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {hasOverride ? (
              <Button type="button" variant="tertiary" onClick={() => setConfirm("reset")}>
                Reset to default
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={requestClose}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                loading={saveAgent.isPending}
                disabled={!isDirty}
                onClick={() => void handleSave()}
              >
                Save
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
