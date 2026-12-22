"use client";

/**
 * One card per service a business connects itself (CLAUDE.md §424): its mark, its status in plain
 * words, what Foundry uses it for, and one primary button. What each card says comes from
 * src/lib/connection-cards.ts; this file only draws it and runs the button.
 *
 * Used by Settings → Connections and by the welcome page's connect step (`only`, `from="welcome"`,
 * which brings a Slack or Google round trip back to the welcome page). Never rendered for Gitwork.
 */

import Link from "next/link";
import { useState, type ComponentType } from "react";
import { ChatBubbleLeftRightIcon, EnvelopeIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { siGithub, siGoogle, siJira, type SimpleIcon } from "simple-icons";
import { cn } from "@/lib/format";
import { brandFill } from "@/lib/platform-icons";
import { Button, buttonStyles } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { fetchProviderModels, saveIntegrations } from "@/lib/api";
import {
  disconnectBusinessGoogle,
  disconnectGithubToken,
  disconnectSlackApp,
  saveGithubToken,
} from "@/lib/connected-services-api";
import {
  GITHUB_NEW_TOKEN_URL,
  connectionCards,
  slackInstallHref,
  type ConnectionCard,
  type ConnectionCardId,
  type ConnectionsExtras,
  type ConnectionsServices,
} from "@/lib/connection-cards";

type Mark = { kind: "brand"; icon: SimpleIcon } | { kind: "generic"; icon: ComponentType<{ className?: string }> };

const MARKS: Record<ConnectionCardId, Mark> = {
  slack: { kind: "generic", icon: ChatBubbleLeftRightIcon },
  google: { kind: "brand", icon: siGoogle },
  email: { kind: "generic", icon: EnvelopeIcon },
  github: { kind: "brand", icon: siGithub },
  jira: { kind: "brand", icon: siJira },
  ai: { kind: "generic", icon: SparklesIcon },
};

function ServiceMark({ id, label }: { id: ConnectionCardId; label: string }) {
  const mark = MARKS[id];
  const fill = mark.kind === "brand" ? brandFill(mark.icon.hex) : null;
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-3)] bg-[var(--surface-1)]">
      {mark.kind === "brand" ? (
        <svg viewBox="0 0 24 24" width={18} height={18} role="img" aria-label={label} className={fill ? undefined : "text-[var(--text-1)]"}>
          <path d={mark.icon.path} fill={fill ?? "currentColor"} />
        </svg>
      ) : (
        <>
          <mark.icon className="h-[18px] w-[18px] text-[var(--text-2)]" />
          <span className="sr-only">{label}</span>
        </>
      )}
    </span>
  );
}

const STATE_TONE: Record<ConnectionCard["state"], { dot: string; text: string }> = {
  connected: { dot: "bg-[var(--success-500)]", text: "text-[var(--text-1)]" },
  needs_reconnect: { dot: "bg-[var(--danger-500)]", text: "text-[var(--danger-700)]" },
  not_connected: { dot: "bg-[var(--text-4)]", text: "text-[var(--text-2)]" },
  unavailable: { dot: "bg-[var(--border-2)]", text: "text-[var(--text-4)]" },
};

const AI_PROVIDERS = [
  { id: "ANTHROPIC", label: "Claude (Anthropic)", placeholder: "sk-ant-api03-…" },
  { id: "OPENAI", label: "OpenAI", placeholder: "sk-…" },
  { id: "GEMINI", label: "Gemini (Google)", placeholder: "AIza…" },
] as const;

function errorText(error: unknown) {
  return error instanceof Error && error.message ? error.message : "Please try again.";
}

export function ConnectionCards({
  services,
  extras,
  onChanged,
  only,
  from,
  onOpenEmail,
}: {
  services: ConnectionsServices;
  extras: ConnectionsExtras;
  onChanged: () => void;
  /** Show just these cards, in this order (the welcome page). */
  only?: readonly ConnectionCardId[];
  /** Where a Slack or Google round trip should come back to. */
  from?: "welcome";
  /** The Email card's button: open the advanced email settings. Without it, links to Settings. */
  onOpenEmail?: () => void;
}) {
  const toast = useToast();
  const all = connectionCards(services, extras);
  const cards = only ? only.map((id) => all.find((c) => c.id === id)).filter((c): c is ConnectionCard => Boolean(c)) : all;
  const [open, setOpen] = useState<ConnectionCardId | null>(null);
  const [confirm, setConfirm] = useState<{ id: ConnectionCardId; kind: "disconnect" | "replace" } | null>(null);
  const [busy, setBusy] = useState<ConnectionCardId | null>(null);

  async function disconnect(id: ConnectionCardId) {
    setBusy(id);
    try {
      if (id === "slack") await disconnectSlackApp();
      else if (id === "google") await disconnectBusinessGoogle();
      else if (id === "github") await disconnectGithubToken();
      toast.success(`${cards.find((c) => c.id === id)?.name ?? "It"} is disconnected`);
      setConfirm(null);
      onChanged();
    } catch (error) {
      toast.error("Couldn't disconnect", errorText(error));
    } finally {
      setBusy(null);
    }
  }

  function act(card: ConnectionCard) {
    const kind = card.action?.kind;
    if (!kind) return;
    if (kind === "disconnect") return setConfirm({ id: card.id, kind: "disconnect" });
    if (card.id === "slack") {
      if (kind === "replace") return setConfirm({ id: "slack", kind: "replace" });
      window.location.href = slackInstallHref(services, from);
      return;
    }
    if (card.id === "google") {
      window.location.href = `/api/integrations/google/connect${from ? `?from=${from}` : ""}`;
      return;
    }
    if (card.id === "github" || card.id === "ai") setOpen(open === card.id ? null : card.id);
  }

  const confirming = confirm ? cards.find((c) => c.id === confirm.id) : null;

  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2">
        {cards.map((card) => {
          const tone = STATE_TONE[card.state];
          const locked = card.adminOnly && !services.canManage;
          return (
            <li
              key={card.id}
              id={`connection-${card.id}`}
              className="flex min-w-0 flex-col gap-3 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-4"
            >
              <div className="flex min-w-0 items-start gap-3">
                <ServiceMark id={card.id} label={card.name} />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold text-[var(--text-1)]">{card.name}</h3>
                  <p className={cn("mt-0.5 flex items-start gap-1.5 text-[13px] leading-5", tone.text)}>
                    <span className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", tone.dot)} aria-hidden />
                    <span className="min-w-0 break-words">{card.status}</span>
                  </p>
                </div>
              </div>
              <p className="text-[13px] leading-5 text-[var(--text-3)]">{card.uses}</p>
              {card.detail ? <p className="text-xs leading-5 text-[var(--text-4)]">{card.detail}</p> : null}

              {open === "github" && card.id === "github" ? (
                <GithubTokenForm
                  onDone={(message) => {
                    setOpen(null);
                    toast.success("GitHub is connected", message);
                    onChanged();
                  }}
                  onCancel={() => setOpen(null)}
                />
              ) : null}
              {open === "ai" && card.id === "ai" ? (
                <AiKeyForm
                  onDone={(message) => {
                    setOpen(null);
                    toast.success("Your AI key works", message);
                    onChanged();
                  }}
                  onCancel={() => setOpen(null)}
                />
              ) : null}

              <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                {card.action && open !== card.id ? (
                  card.action.kind === "open" ? (
                    card.id === "email" && onOpenEmail ? (
                      <Button type="button" variant="secondary" size="sm" disabled={locked} onClick={onOpenEmail}>
                        {card.action.label}
                      </Button>
                    ) : (
                      <Link
                        href={card.id === "jira" ? "/app/portal" : "/app/settings/integrations#connection-email"}
                        className={buttonStyles({ variant: "secondary", size: "sm" })}
                      >
                        {card.action.label}
                      </Link>
                    )
                  ) : (
                    <Button
                      type="button"
                      variant={card.action.kind === "disconnect" ? "secondary" : "primary"}
                      size="sm"
                      disabled={locked || busy === card.id}
                      onClick={() => act(card)}
                    >
                      {card.action.label}
                    </Button>
                  )
                ) : null}
                {locked && card.action ? <span className="text-xs text-[var(--text-4)]">An Admin can change this.</span> : null}
              </div>
            </li>
          );
        })}
      </ul>

      <Modal
        open={Boolean(confirm && confirming)}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === "replace" ? "Use the Foundry app for Slack?" : `Disconnect ${confirming?.name ?? ""}?`}
        panelClassName="w-full max-w-md"
      >
        <p className="text-sm leading-6 text-[var(--text-2)]">
          {confirm?.kind === "replace"
            ? "Slack is set up here with a pasted token. Adding the Foundry app replaces it. Channels Foundry already posts to stay as they are."
            : confirm?.id === "slack"
              ? "Foundry stops posting to Slack and Dispatch stops answering there until it is connected again."
              : confirm?.id === "google"
                ? "Your calendar and Drive copies stop until you connect Google again. Everyone else's Google is unchanged."
                : "Dispatch stops reading your code until a token is added again."}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => setConfirm(null)}>
            Keep
          </Button>
          {confirm?.kind === "replace" ? (
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                window.location.href = slackInstallHref(services, from);
              }}
            >
              Continue to Slack
            </Button>
          ) : (
            <Button type="button" variant="danger" loading={busy === confirm?.id} onClick={() => confirm && void disconnect(confirm.id)}>
              Disconnect
            </Button>
          )}
        </div>
      </Modal>
    </>
  );
}

function GithubTokenForm({ onDone, onCancel }: { onDone: (message: string) => void; onCancel: () => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const r = await saveGithubToken(token.trim());
      setToken("");
      onDone(`Connected as ${r.login}. Foundry can see ${r.repoCount} repositor${r.repoCount === 1 ? "y" : "ies"}.`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (token.trim()) void save();
      }}
    >
      <p className="text-xs leading-5 text-[var(--text-3)]">
        <a className="text-[var(--brand-700)] underline underline-offset-2" href={GITHUB_NEW_TOKEN_URL} target="_blank" rel="noreferrer">
          Create a token on GitHub
        </a>{" "}
        (the access Foundry needs is filled in), choose an expiry, generate it, then paste it here.
      </p>
      <label className="block min-w-0 space-y-1.5">
        <span className="block text-sm font-medium text-[var(--text-2)]">GitHub token</span>
        <input
          className="app-input w-full min-w-0 font-mono text-base sm:text-sm"
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="ghp_… or github_pat_…"
        />
      </label>
      {error ? (
        <p role="alert" className="text-xs text-[var(--danger-700)]">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!token.trim()}>
          Check and save
        </Button>
        <Button type="button" variant="tertiary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function AiKeyForm({ onDone, onCancel }: { onDone: (message: string) => void; onCancel: () => void }) {
  const [provider, setProvider] = useState<(typeof AI_PROVIDERS)[number]["id"]>("ANTHROPIC");
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const chosen = AI_PROVIDERS.find((p) => p.id === provider) ?? AI_PROVIDERS[0];

  async function check() {
    setChecking(true);
    setError(null);
    try {
      // Saved first, then checked with the provider through the same models list Settings uses.
      const k = key.trim();
      await saveIntegrations(
        chosen.id === "ANTHROPIC"
          ? { aiProvider: chosen.id, anthropicApiKey: k }
          : chosen.id === "OPENAI"
            ? { aiProvider: chosen.id, openaiApiKey: k }
            : { aiProvider: chosen.id, geminiApiKey: k },
      );
      try {
        const models = await fetchProviderModels(chosen.id);
        setKey("");
        onDone(`${chosen.label} answered with ${models.length} model${models.length === 1 ? "" : "s"}. Foundry uses it from now on.`);
      } catch (e) {
        setError(`Saved, but ${chosen.label} refused it: ${errorText(e)}. Check the key and paste it again.`);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setChecking(false);
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (key.trim()) void check();
      }}
    >
      <label className="block min-w-0 space-y-1.5">
        <span className="block text-sm font-medium text-[var(--text-2)]">Provider</span>
        <select
          className="app-select w-full text-base sm:text-sm"
          value={provider}
          onChange={(e) => setProvider(e.target.value as (typeof AI_PROVIDERS)[number]["id"])}
        >
          {AI_PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block min-w-0 space-y-1.5">
        <span className="block text-sm font-medium text-[var(--text-2)]">API key</span>
        <input
          className="app-input w-full min-w-0 font-mono text-base sm:text-sm"
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={chosen.placeholder}
        />
      </label>
      {error ? (
        <p role="alert" className="text-xs text-[var(--danger-700)]">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" loading={checking} disabled={!key.trim()}>
          Check key
        </Button>
        <Button type="button" variant="tertiary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
