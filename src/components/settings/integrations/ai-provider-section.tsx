"use client";

/**
 * Settings → Integrations → AI provider. One provider is the default and every AI feature uses it
 * (Docs AI, Care, Dispatch, Pulse…), with no fallback to another. Each row holds that provider's
 * key and model; the default is chosen on the row itself ("Make default"), not in a second
 * control above the list, which is how the provider used to be picked in two places and the
 * active model shown three times.
 */

import { useState } from "react";
import { ArrowPathIcon } from "@heroicons/react/24/outline";
import {
  fetchProviderModels,
  getIntegrations,
  saveIntegrations,
  type IntegrationsResponse,
  type ModelOption,
} from "@/lib/api";
import { cn } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";

type AiProvider = IntegrationsResponse["aiProvider"];

const PROVIDERS: { id: AiProvider; label: string; keyPlaceholder: string }[] = [
  { id: "ANTHROPIC", label: "Claude", keyPlaceholder: "sk-ant-api03-…" },
  { id: "OPENAI", label: "OpenAI", keyPlaceholder: "sk-…" },
  { id: "GEMINI", label: "Gemini (Google)", keyPlaceholder: "AIza…" },
  { id: "LOCAL", label: "Local model (Ollama / LM Studio)", keyPlaceholder: "" },
];

function errorText(error: unknown) {
  return error instanceof Error && error.message ? error.message : "Please try again.";
}

function providerState(provider: AiProvider, config: IntegrationsResponse) {
  const keySource =
    provider === "ANTHROPIC" ? config.anthropicKeySource
    : provider === "OPENAI" ? config.openaiKeySource
    : provider === "GEMINI" ? config.geminiKeySource
    : null;
  const model =
    // The route fills in Foundry's default where the business hasn't chosen, so there's no second
    // list of defaults here to go out of date.
    (provider === "ANTHROPIC" ? config.anthropicModel
    : provider === "OPENAI" ? config.openaiModel
    : provider === "GEMINI" ? config.geminiModel
    : config.localLlmModel) ?? "";
  const configured = Boolean(keySource) || (provider === "LOCAL" && Boolean(config.localLlmUrl));
  return { keySource, model, configured };
}

export function AiProviderSection({
  config,
  onSaved,
}: {
  config: IntegrationsResponse;
  onSaved: (updated: IntegrationsResponse) => void;
}) {
  const toast = useToast();
  const [switching, setSwitching] = useState<AiProvider | null>(null);

  async function makeDefault(provider: (typeof PROVIDERS)[number]) {
    setSwitching(provider.id);
    try {
      await saveIntegrations({ aiProvider: provider.id });
      onSaved(await getIntegrations());
      toast.success(`${provider.label} is now the default`);
    } catch (error) {
      toast.error("Couldn't change the AI provider", errorText(error));
    } finally {
      setSwitching(null);
    }
  }

  return (
    <SettingsCard title="AI provider" description="The AI Foundry uses everywhere.">
      <ul className="divide-y divide-[var(--border-3)] rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)]">
        {PROVIDERS.map((provider) => (
          <ProviderRow
            key={provider.id}
            provider={provider}
            config={config}
            isDefault={config.aiProvider === provider.id}
            switching={switching === provider.id}
            switchDisabled={switching !== null}
            onMakeDefault={() => void makeDefault(provider)}
            onSaved={onSaved}
          />
        ))}
      </ul>
    </SettingsCard>
  );
}

function ProviderRow({
  provider,
  config,
  isDefault,
  switching,
  switchDisabled,
  onMakeDefault,
  onSaved,
}: {
  provider: (typeof PROVIDERS)[number];
  config: IntegrationsResponse;
  isDefault: boolean;
  switching: boolean;
  switchDisabled: boolean;
  onMakeDefault: () => void;
  onSaved: (updated: IntegrationsResponse) => void;
}) {
  const toast = useToast();
  const { keySource, model, configured } = providerState(provider.id, config);
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState("");
  const [selectedModel, setSelectedModel] = useState("");
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);

  const isLocal = provider.id === "LOCAL";
  const hasSavedKey = Boolean(keySource);

  function openEdit() {
    setKey("");
    setSelectedModel(model);
    setUrl(config.localLlmUrl ?? "");
    setEditing(true);
  }

  async function handleSave() {
    setSaving(true);
    try {
      // The aiProvider is never sent from here: the default is chosen with "Make default".
      const payload: Parameters<typeof saveIntegrations>[0] = {};
      const newKey = key.trim();
      if (provider.id === "ANTHROPIC") {
        if (newKey) payload.anthropicApiKey = newKey;
        if (selectedModel) payload.anthropicModel = selectedModel;
      }
      if (provider.id === "OPENAI") {
        if (newKey) payload.openaiApiKey = newKey;
        if (selectedModel) payload.openaiModel = selectedModel;
      }
      if (provider.id === "GEMINI") {
        if (newKey) payload.geminiApiKey = newKey;
        if (selectedModel) payload.geminiModel = selectedModel;
      }
      if (isLocal) {
        if (url.trim()) payload.localLlmUrl = url.trim();
        if (selectedModel) payload.localLlmModel = selectedModel;
      }
      if (Object.keys(payload).length > 0) await saveIntegrations(payload);
      onSaved(await getIntegrations());
      setEditing(false);
      setKey("");
      toast.success(`${provider.label} saved`);
    } catch (error) {
      toast.error(`Couldn't save ${provider.label}`, errorText(error));
    } finally {
      setSaving(false);
    }
  }

  const status = configured
    ? keySource === "env"
      ? `Key set on the server · ${model}`
      : `${isLocal ? "Set up" : "Key saved"} · ${model}`
    : "Not set up";

  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-[var(--text-1)]">{provider.label}</p>
            {isDefault ? (
              <span className="inline-flex shrink-0 items-center rounded-[4px] border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                Default
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 break-words text-xs text-[var(--text-4)]">{status}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {!isDefault ? (
            <Button
              type="button"
              variant="tertiary"
              size="sm"
              onClick={onMakeDefault}
              loading={switching}
              disabled={!configured || switchDisabled}
              title={configured ? undefined : `Set up ${provider.label} first`}
            >
              Make default
            </Button>
          ) : null}
          {!editing ? (
            <Button type="button" variant="secondary" size="sm" onClick={openEdit}>
              Edit
            </Button>
          ) : null}
        </div>
      </div>

      {editing ? (
        <div className="space-y-4 border-t border-[var(--border-3)] bg-[var(--surface-1)] px-4 py-4">
          {!isLocal ? (
            <label className="block space-y-1.5">
              <span className="app-field-label">API key</span>
              {keySource === "env" ? (
                <p className="text-sm text-[var(--text-3)]">Set on the server, so it can&apos;t be changed here.</p>
              ) : (
                <input
                  type="password"
                  autoComplete="off"
                  className="app-input font-mono text-base sm:text-sm"
                  placeholder={hasSavedKey ? "Paste a new key to replace" : provider.keyPlaceholder}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  disabled={saving}
                />
              )}
            </label>
          ) : (
            <label className="block space-y-1.5">
              <span className="app-field-label">Server address</span>
              <input
                className="app-input font-mono text-base sm:text-sm"
                placeholder="http://localhost:11434/v1"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={saving}
              />
              <span className="block text-xs text-[var(--text-4)]">
                Ollama, LM Studio or any OpenAI-compatible server.
              </span>
            </label>
          )}

          <ModelPicker
            provider={provider.id}
            currentModel={model}
            selectedModel={selectedModel}
            onSelect={setSelectedModel}
            disabled={saving}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="primary" size="sm" onClick={() => void handleSave()} loading={saving}>
              Save
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function ModelPicker({
  provider,
  currentModel,
  selectedModel,
  onSelect,
  disabled,
}: {
  provider: AiProvider;
  currentModel: string;
  selectedModel: string;
  onSelect: (model: string) => void;
  disabled: boolean;
}) {
  const toast = useToast();
  const [models, setModels] = useState<ModelOption[] | null>(null);
  const [loading, setLoading] = useState(false);

  async function loadModels() {
    setLoading(true);
    try {
      setModels(await fetchProviderModels(provider));
    } catch (error) {
      toast.error("Couldn't load the model list", errorText(error));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="app-field-label">Model</span>
        <Button
          type="button"
          variant="tertiary"
          size="xs"
          onClick={() => void loadModels()}
          disabled={loading || disabled}
          leadingIcon={<ArrowPathIcon className={cn("h-3.5 w-3.5", loading && "animate-spin")} />}
        >
          {models ? "Refresh list" : "Load models"}
        </Button>
      </div>
      {models && models.length > 0 ? (
        <select
          aria-label="Model"
          className="app-select text-base sm:text-sm"
          value={selectedModel || currentModel}
          onChange={(e) => onSelect(e.target.value)}
          disabled={disabled}
        >
          {models.some((m) => m.id === (selectedModel || currentModel)) ? null : (
            <option value={selectedModel || currentModel}>{selectedModel || currentModel}</option>
          )}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      ) : (
        <input
          aria-label="Model"
          className="app-input font-mono text-base sm:text-sm"
          placeholder={currentModel}
          value={selectedModel}
          onChange={(e) => onSelect(e.target.value)}
          disabled={disabled}
        />
      )}
    </div>
  );
}
