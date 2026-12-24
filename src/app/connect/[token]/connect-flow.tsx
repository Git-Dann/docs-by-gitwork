"use client";

/**
 * The client's side of connecting one of their tools (CLAUDE.md §193, §445): sign in (approve on
 * the tool's own screen, or paste a key), pick what to share, done. Written for someone who has
 * never heard of Foundry.
 */

import { useEffect, useState } from "react";
import Image from "next/image";
import { CheckCircleIcon } from "@heroicons/react/24/outline";
import { Button, buttonStyles } from "@/components/ui/button";
import { providerInfo, type ProviderInfo } from "@/lib/integrations/providers";
import type { ConnectLinkView, ConnectScopeGroup } from "@/types/integrations";
import { useWorkspaceIdentity } from "@/components/brand/workspace-identity-context";

/** The business the client is connecting to (§271): the link's own workspace, Gitwork for Gitwork. */
function useCompany(): string {
  return useWorkspaceIdentity().companyName;
}

function Shell({ step, title, tool, children }: { step: string; title: string; tool: string; children: React.ReactNode }) {
  const company = useCompany();
  return (
    <div className="min-h-screen bg-[var(--surface-canvas)]">
      <main className="mx-auto max-w-xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex items-center gap-3">
          <Image src="/foundry-logo.png" alt="Foundry" width={28} height={28} className="rounded-md" />
          <span className="text-sm font-semibold text-[var(--text-2)]">{company} · Connect {tool}</span>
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

const connectApi = (token: string, what: "credentials" | "scopes") => `/api/integration-connect/${encodeURIComponent(token)}/${what}`;

/** Our API, with its own words when it refuses. */
async function call<T>(url: string, fallback: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(data.error ?? fallback);
  return data;
}

/** "a project", "an address". */
const a = (noun: string) => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
const plural = (noun: string) => (noun.endsWith("y") ? `${noun.slice(0, -1)}ies` : `${noun}s`);

function KeyForm({ token, info, onSaved }: { token: string; info: ProviderInfo; onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = info.fields.some((f) => !f.optional && !values[f.name]?.trim());
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing || saving) return;
        setSaving(true);
        setError(null);
        call(connectApi(token, "credentials"), "That didn't work. Please try again.", { fields: values })
          .then(onSaved, (err: Error) => setError(err.message))
          .finally(() => setSaving(false));
      }}
    >
      {info.fields.map((f) => (
        <label key={f.name} className="block">
          <span className="app-field-label mb-1.5">
            {f.label}
            {f.optional ? <span className="font-normal text-[var(--text-4)]"> (only if it needs one)</span> : null}
          </span>
          <input
            className="app-input"
            type={f.secret ? "password" : "url"}
            // A key isn't this person's password for our site, so nothing should offer to save it.
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            spellCheck={false}
            placeholder={f.placeholder}
            value={values[f.name] ?? ""}
            onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
          />
        </label>
      ))}
      {error ? <ErrorNote message={error} /> : null}
      <Button type="submit" variant="primary" size="md" loading={saving} disabled={missing}>
        Continue
      </Button>
    </form>
  );
}

function ChooseScope({ token, info, onDone }: { token: string; info: ProviderInfo; onDone: (name: string) => void }) {
  const [groups, setGroups] = useState<ConnectScopeGroup[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const company = useCompany();
  // Positions, not ids: an id from someone's tool can hold any character we'd split on.
  const [g, s] = choice.split(":").map(Number);
  const picked = choice ? groups?.[g]?.scopes[s] : undefined;

  useEffect(() => {
    let cancelled = false;
    call<{ groups: ConnectScopeGroup[] }>(connectApi(token, "scopes"), `Couldn't load your ${plural(info.scope)}.`)
      .then((r) => {
        if (cancelled) return;
        setGroups(r.groups);
        if (r.groups.length === 1 && r.groups[0].scopes.length === 1) setChoice("0:0");
      })
      .catch((e: Error) => !cancelled && setLoadError(e.message));
    return () => {
      cancelled = true;
    };
  }, [token, info.scope]);

  async function connect() {
    if (!groups || !picked) return;
    setSaving(true);
    setSaveError(null);
    try {
      await call(connectApi(token, "scopes"), "Couldn't connect that.", { groupId: groups[g].id, scopeId: picked.id });
      onDone(picked.name);
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (loadError) return <ErrorNote message={loadError} />;
  if (!groups) return <p className="text-[var(--text-3)]">Loading your {plural(info.scope)}…</p>;
  if (!groups.length) return <ErrorNote message={`The account you connected can't see any ${plural(info.scope)}. Connect with one that can.`} />;

  return (
    <>
      <label className="block">
        <span className="app-field-label mb-1.5">
          Which {info.scope} should {company} work from?
        </span>
        <select value={choice} onChange={(e) => setChoice(e.target.value)} className="app-select">
          <option value="">Choose {a(info.scope)}…</option>
          {groups.map((group, gi) => (
            <optgroup key={group.id} label={group.name}>
              {group.scopes.map((scope, si) => (
                <option key={scope.id} value={`${gi}:${si}`}>
                  {scope.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {saveError ? <ErrorNote message={saveError} /> : null}
      <Button type="button" variant="primary" size="md" loading={saving} disabled={!picked} onClick={() => void connect()}>
        Connect this {info.scope}
      </Button>
    </>
  );
}

export function ConnectFlow({ token, view, approveUrl, error }: { token: string; view: ConnectLinkView; approveUrl: string; error: string | null }) {
  const [signedIn, setSignedIn] = useState(false);
  const [doneScope, setDoneScope] = useState<string | null>(null);
  const company = useCompany();
  const info = providerInfo(view.provider);
  const items = plural(info.item);

  if (doneScope !== null || view.step === "done") {
    const scope = doneScope ?? (view.step === "done" ? view.scopeName : null);
    return (
      <Shell step="03" title="CONNECTED" tool={info.label}>
        <p className="flex items-center gap-2 text-[16px] font-medium text-[var(--text-1)]">
          <CheckCircleIcon className="h-5 w-5 shrink-0 text-[var(--success-500)]" aria-hidden />
          {scope ?? info.label} is connected to {company}.
        </p>
        <p>
          {company}&apos;s team will see your {items} on their board for {view.clientName}, kept up to date as you work. There&apos;s nothing else you need to do. You can close this page.
        </p>
        <p className="text-[13px] text-[var(--text-3)]">
          To stop it at any time, {info.revoke}, or ask {company}.
        </p>
      </Shell>
    );
  }

  if (view.step === "expired") {
    return (
      <Shell step="01" title="LINK EXPIRED" tool={info.label}>
        <p>This connect link has expired or been replaced. Ask your contact at {company} for a new one.</p>
      </Shell>
    );
  }

  if (view.step === "choose-scope" || signedIn) {
    return (
      <Shell step="02" title={`CHOOSE YOUR ${info.scope.toUpperCase()}`} tool={info.label}>
        {error ? <ErrorNote message={error} /> : null}
        <p>
          That worked. Now pick the {info.scope} {company} works from for {view.clientName}.
        </p>
        <ChooseScope token={token} info={info} onDone={setDoneScope} />
      </Shell>
    );
  }

  const intro = (
    <>
      {error ? <ErrorNote message={error} /> : null}
      <p className="text-[16px] font-medium text-[var(--text-1)]">
        Connect your {info.label} to {company} for {view.clientName}.
      </p>
    </>
  );
  const promise = (
    <p>
      {company}&apos;s board takes in the {items} from the one {info.scope} you pick and stays in step with it.{" "}
      {view.sends
        ? `When a linked ${info.item} is changed on the board, the change is made in your ${info.label} too, under the name of whoever connects it. Nothing is ever deleted there. Where ${info.label} can, it's asked to tell the board of changes as they happen.`
        : `Nothing in your ${info.label} is changed.`}{" "}
      If you and {company} change the same thing, your version
      wins.
    </p>
  );

  if (view.step === "credentials") {
    return (
      <Shell step="01" title={`CONNECT ${info.label.toUpperCase()}`} tool={info.label}>
        {intro}
        {promise}
        <ol className="list-decimal space-y-1 pl-5">
          {info.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        {info.helpUrl ? (
          <p>
            <a href={info.helpUrl} target="_blank" rel="noreferrer" className="text-[var(--brand-700)] hover:underline">
              Open {info.label} at the right page
            </a>
          </p>
        ) : null}
        <KeyForm token={token} info={info} onSaved={() => setSignedIn(true)} />
        <p className="text-[13px] text-[var(--text-3)]">Your key is encrypted, used only {view.sends ? "with" : "to read"} the {info.scope} you pick, and never shown to anyone at {company}.{view.sends ? ` Would you rather nothing changed in your ${info.label}? Tell ${company} and give a key that can only read, where ${info.label} offers one.` : ""}</p>
      </Shell>
    );
  }

  return (
    <Shell step="01" title={`CONNECT ${info.label.toUpperCase()}`} tool={info.label}>
      {intro}
      <p>It takes about two minutes:</p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Approve access on Atlassian&apos;s own screen.</li>
        <li>
          Pick the {info.scope} {company} should work from.
        </li>
      </ol>
      {promise}
      <p className="rounded-[8px] bg-[var(--surface-1)] px-3 py-2 text-[13px] text-[var(--text-3)]">
        Tip: approve while signed in as a shared user rather than your own account, so the connection keeps working if someone leaves.
      </p>
      <a href={approveUrl} className={buttonStyles({ variant: "primary", size: "md" })}>
        Connect {info.label}
      </a>
    </Shell>
  );
}
