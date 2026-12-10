"use client";

/**
 * The client's side of connecting their Jira (CLAUDE.md §193): approve access in Atlassian's own
 * screen, pick the project, done. Written for someone who has never heard of Foundry.
 */

import { useEffect, useState } from "react";
import Image from "next/image";
import { CheckCircleIcon } from "@heroicons/react/24/outline";
import { Button, buttonStyles } from "@/components/ui/button";
import type { ConnectLinkView, ConnectProjectChoice } from "@/types/integrations";
import { useWorkspaceIdentity } from "@/components/brand/workspace-identity-context";

/** The business the client is connecting to (§271): the link's own workspace, Gitwork for Gitwork. */
function useCompany(): string {
  return useWorkspaceIdentity().companyName;
}

function Shell({ step, title, children }: { step: string; title: string; children: React.ReactNode }) {
  const company = useCompany();
  return (
    <div className="min-h-screen bg-[var(--surface-canvas)]">
      <main className="mx-auto max-w-xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex items-center gap-3">
          <Image src="/foundry-logo.png" alt="Foundry" width={28} height={28} className="rounded-md" />
          <span className="text-sm font-semibold text-[var(--text-2)]">{company} · Connect Jira</span>
        </div>
        <section className="widget-card">
          <div className="widget-header">
            <span className="widget-header__label">
              <span className="widget-header__label--number">{step}</span>
              {" // "}
              {title}
            </span>
          </div>
          <div className="space-y-4 p-5 text-[14px] leading-relaxed text-[var(--text-2)]">{children}</div>
        </section>
      </main>
    </div>
  );
}

function ErrorNote({ message }: { message: string }) {
  return (
    <p role="alert" className="rounded-[8px] border border-[var(--danger-500)]/30 bg-[var(--danger-500)]/5 px-3 py-2 text-[13px] text-[var(--danger-500)]">
      {message}
    </p>
  );
}

function ChooseProject({ token, onDone }: { token: string; onDone: (projectName: string) => void }) {
  const [sites, setSites] = useState<ConnectProjectChoice[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const company = useCompany();

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/integration-connect/${encodeURIComponent(token)}/projects`)
      .then(async (r) => {
        const data = (await r.json()) as { sites?: ConnectProjectChoice[]; error?: string };
        if (!r.ok) throw new Error(data.error ?? "Couldn't load your Jira projects.");
        return data.sites ?? [];
      })
      .then((s) => {
        if (cancelled) return;
        setSites(s);
        const all = s.flatMap((site) => site.projects.map((p) => `${site.siteId}|${p.key}`));
        if (all.length === 1) setChoice(all[0]);
      })
      .catch((e: Error) => !cancelled && setLoadError(e.message));
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function connect() {
    const [siteId, projectKey] = choice.split("|");
    setSaving(true);
    setSaveError(null);
    try {
      const r = await fetch(`/api/integration-connect/${encodeURIComponent(token)}/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteId, projectKey }),
      });
      const data = (await r.json()) as { error?: string };
      if (!r.ok) throw new Error(data.error ?? "Couldn't connect that project.");
      const name = sites?.flatMap((s) => s.projects).find((p) => p.key === projectKey)?.name ?? projectKey;
      onDone(name);
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (loadError) return <ErrorNote message={loadError} />;
  if (!sites) return <p className="text-[var(--text-3)]">Loading your Jira projects…</p>;
  const total = sites.reduce((n, s) => n + s.projects.length, 0);
  if (total === 0) return <ErrorNote message="The account you approved with can't see any Jira projects. Approve with an account that can." />;

  return (
    <>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-medium text-[var(--text-1)]">Which project should {company} work from?</span>
        <select value={choice} onChange={(e) => setChoice(e.target.value)} className="app-select w-full">
          <option value="">Choose a project…</option>
          {sites.map((site) => (
            <optgroup key={site.siteId} label={site.siteName}>
              {site.projects.map((p) => (
                <option key={p.key} value={`${site.siteId}|${p.key}`}>
                  {p.name} ({p.key})
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {saveError ? <ErrorNote message={saveError} /> : null}
      <Button type="button" variant="primary" size="md" loading={saving} disabled={!choice} onClick={() => void connect()}>
        Connect this project
      </Button>
    </>
  );
}

export function ConnectFlow({ token, view, error }: { token: string; view: ConnectLinkView; error: string | null }) {
  const [doneProject, setDoneProject] = useState<string | null>(null);
  const company = useCompany();

  if (doneProject || view.step === "done") {
    const project = doneProject ?? (view.step === "done" ? view.projectName : null);
    return (
      <Shell step="03" title="CONNECTED">
        <p className="flex items-center gap-2 text-[16px] font-medium text-[var(--text-1)]">
          <CheckCircleIcon className="h-5 w-5 text-[var(--success-500)]" aria-hidden />
          {project ? `${project} is connected to ${company}.` : `Your Jira is connected to ${company}.`}
        </p>
        <p>
          {company}&apos;s team will see your issues on their board for {view.clientName}, kept up to date as you work. There&apos;s
          nothing else you need to do. You can close this page.
        </p>
        <p className="text-[13px] text-[var(--text-3)]">
          To stop it at any time, remove &ldquo;Foundry by Gitwork&rdquo; under Connected apps in your Atlassian account settings, or ask
          {company}.
        </p>
      </Shell>
    );
  }

  if (view.step === "expired") {
    return (
      <Shell step="01" title="LINK EXPIRED">
        <p>This connect link has expired or been replaced. Ask your contact at {company} for a new one.</p>
      </Shell>
    );
  }

  if (view.step === "choose-project") {
    return (
      <Shell step="02" title="CHOOSE YOUR PROJECT">
        {error ? <ErrorNote message={error} /> : null}
        <p>
          Access approved{view.siteName ? ` for ${view.siteName}` : ""}. Now pick the Jira project {company} works from for {view.clientName}.
        </p>
        <ChooseProject token={token} onDone={setDoneProject} />
      </Shell>
    );
  }

  return (
    <Shell step="01" title="CONNECT JIRA">
      {error ? <ErrorNote message={error} /> : null}
      <p className="text-[16px] font-medium text-[var(--text-1)]">Connect your Jira to {company} for {view.clientName}.</p>
      <p>It takes about two minutes:</p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Approve access on Atlassian&apos;s own screen.</li>
        <li>Pick the project {company} should work from.</li>
      </ol>
      <p>
        {company} will see and update issues in that project only, and its board stays in step with yours. If you and {company} change
        the same thing, your Jira&apos;s version wins.
      </p>
      <p className="rounded-[8px] bg-[var(--surface-1)] px-3 py-2 text-[13px] text-[var(--text-3)]">
        Tip: approve while signed in as a dedicated user (for example &ldquo;{company}&rdquo;) rather than your own account. Changes
        {company} makes will show under that name, and the connection keeps working if someone leaves.
      </p>
      <a href={`/api/integration-connect/${encodeURIComponent(token)}/start`} className={buttonStyles({ variant: "primary", size: "md" })}>
        Connect Jira
      </a>
    </Shell>
  );
}
