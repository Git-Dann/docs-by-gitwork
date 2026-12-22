"use client";

/**
 * /app/welcome (CLAUDE.md §274): a new business's first run, as six numbered cards. Each shows
 * done or not from real data (/api/workspace/welcome, built on src/lib/getting-started.ts),
 * and each can be skipped: nothing here blocks the next card or the rest of the app.
 *
 * The connect and AI steps are the same cards as Settings → Connections (§424), so a person
 * connects Slack, Google, GitHub or an AI key right here, and a Slack or Google round trip comes
 * back to this page.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircleIcon } from "@heroicons/react/24/solid";
import { apiFetch } from "@/lib/api";
import { cn } from "@/lib/format";
import { buttonStyles } from "@/components/ui/button-styles";
import { CompactBrandingFields } from "@/components/settings/branding-card";
import type { WelcomeStep, WelcomeStepId } from "@/lib/getting-started";
import { ROLES, canManageRole } from "@/types/auth";
import { getConnectedServices } from "@/lib/connected-services-api";
import { ConnectionCards } from "@/components/settings/connections/connection-cards";
import { ReturnNotice, useReturnNotice } from "@/components/settings/connections/connections-page";
import type { ConnectionCardId } from "@/lib/connection-cards";

interface WelcomeState {
  businessName: string;
  steps: WelcomeStep[];
  done: number;
  completedAt: string | null;
  dismissedAt: string | null;
  sampleClient: { slug: string; name: string } | null;
  hasClients: boolean;
  trialEndsAt: string | null;
}

const STATE_KEY = ["workspace", "welcome"] as const;
const SERVICES_KEY = ["settings", "connected-services"] as const;
const INTEGRATIONS = "/app/settings/integrations";

async function post<T>(body: Record<string, unknown>): Promise<T> {
  return apiFetch<T>("/api/workspace/welcome", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function WelcomeFlow() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { data, isError } = useQuery({
    queryKey: STATE_KEY,
    queryFn: () => apiFetch<WelcomeState>("/api/workspace/welcome"),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: STATE_KEY });
    void queryClient.invalidateQueries({ queryKey: ["workspace", "getting-started"] });
    void queryClient.invalidateQueries({ queryKey: SERVICES_KEY });
  };
  const notice = useReturnNotice();
  const settle = useMutation({
    mutationFn: (action: "complete" | "dismiss") => post<{ ok: true }>({ action }),
    onSuccess: () => {
      refresh();
      router.push("/app");
    },
  });

  if (isError) return <p className="text-sm text-[var(--danger-700)]">The welcome page couldn&apos;t load. Refresh to try again.</p>;
  if (!data) return <p className="text-sm text-[var(--text-3)]">Loading…</p>;

  const done = (id: WelcomeStepId) => data.steps.find((s) => s.id === id)?.done === true;
  const allDone = data.done === data.steps.length;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-4)]">
        <span className="font-mono uppercase tracking-[0.12em]">
          {data.done} of {data.steps.length} done
        </span>
        {data.trialEndsAt ? (
          <span>
            · Free trial until{" "}
            {new Date(data.trialEndsAt).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}
          </span>
        ) : null}
      </div>

      <ReturnNotice notice={notice} />

      <StepCard n={1} title="Welcome" done={done("welcome")}>
        <p className="text-sm leading-6 text-[var(--text-2)]">
          Foundry is where {data.businessName} runs its client work: your clients and their projects, the tasks
          and plans behind them, the proposals and contracts you send and sign, and a wiki each client can open.
          The next five steps make it yours. Do them in any order, or skip any of them and come back later from HQ.
        </p>
      </StepCard>

      <StepCard n={2} title="Your brand" done={done("branding")}>
        <CompactBrandingFields />
      </StepCard>

      <StepCard n={3} title="Invite your team" done={done("team")}>
        <InviteForm onInvited={refresh} />
      </StepCard>

      <StepCard n={4} title="Connect your tools" done={done("tools")}>
        <WelcomeConnections only={["slack", "google", "github"]} onChanged={refresh} />
      </StepCard>

      <StepCard n={5} title="Turn on AI" done={done("ai")}>
        <WelcomeConnections only={["ai"]} onChanged={refresh} />
      </StepCard>

      <StepCard n={6} title="Your first client" done={done("client")}>
        {data.hasClients ? (
          <FirstClient sample={data.sampleClient} onChange={refresh} />
        ) : (
          <p className="text-sm text-[var(--text-3)]">Your plan doesn&apos;t include Portal, so there are no clients to add.</p>
        )}
      </StepCard>

      <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
        {settle.isError ? (
          <p role="alert" className="mr-auto text-sm text-[var(--danger-700)]">
            {settle.error instanceof Error ? settle.error.message : "That didn't save."}
          </p>
        ) : null}
        <button
          type="button"
          className={buttonStyles({ variant: "tertiary", size: "md" })}
          disabled={settle.isPending}
          onClick={() => settle.mutate("dismiss")}
        >
          Skip for now
        </button>
        <button
          type="button"
          className={buttonStyles({ variant: "primary", size: "md" })}
          disabled={settle.isPending}
          onClick={() => settle.mutate(allDone ? "complete" : "dismiss")}
        >
          {allDone ? "Done, go to HQ" : "Go to HQ"}
        </button>
      </div>
    </div>
  );
}

function StepCard({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <section className="widget-card" aria-labelledby={`welcome-step-${n}`}>
      <div className="widget-header">
        <span className="widget-header__label" id={`welcome-step-${n}`}>
          <span className="widget-header__label--number">{String(n).padStart(2, "0")}</span>
          {` // ${title}`}
        </span>
        <span className={cn("widget-header__status inline-flex items-center gap-1.5", done && "text-[var(--success-700)]")}>
          {done ? <CheckCircleIcon className="h-4 w-4" aria-hidden /> : null}
          {done ? "Done" : "To do"}
        </span>
      </div>
      <div className="widget-body">{children}</div>
    </section>
  );
}

/** The Settings → Connections cards for one step; a link to Settings if they can't load. */
function WelcomeConnections({ only, onChanged }: { only: readonly ConnectionCardId[]; onChanged: () => void }) {
  const { data, isError } = useQuery({ queryKey: SERVICES_KEY, queryFn: getConnectedServices });
  if (isError || (data && !data.extras)) {
    return (
      <Link href={INTEGRATIONS} className={cn(buttonStyles({ variant: "secondary", size: "sm" }))}>
        Open Connections
      </Link>
    );
  }
  if (!data?.extras) return <p className="text-sm text-[var(--text-3)]">Loading…</p>;
  return <ConnectionCards services={data} extras={data.extras} onChanged={onChanged} only={only} from="welcome" />;
}

function InviteForm({ onInvited }: { onInvited: () => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("ADMIN");
  const [sent, setSent] = useState<Array<{ email: string; url: string; emailed: boolean }>>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: () => post<{ url: string; emailed: boolean }>({ action: "invite", email: email.trim(), role }),
    onSuccess: (res) => {
      setSent((prev) => [{ email: email.trim(), ...res }, ...prev]);
      setEmail("");
      onInvited();
    },
  });
  // The roles a Super Admin may give, least powerful last; Guest is set up in Settings → Team.
  const roles = ROLES.filter((r) => r.id !== "GUEST" && canManageRole("SUPER_ADMIN", r.id));

  return (
    <div className="space-y-4">
      <form
        className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,180px)_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) invite.mutate();
        }}
      >
        <label className="block min-w-0 space-y-1.5">
          <span className="block text-sm font-medium text-[var(--text-2)]">Email</span>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
            autoComplete="off"
            className="app-input text-base sm:text-sm"
          />
        </label>
        <label className="block min-w-0 space-y-1.5">
          <span className="block text-sm font-medium text-[var(--text-2)]">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value)} className="app-select w-full text-base sm:text-sm">
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={invite.isPending} className={buttonStyles({ variant: "primary", size: "md" })}>
          {invite.isPending ? "Inviting…" : "Invite"}
        </button>
      </form>
      {invite.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-700)]">
          {invite.error instanceof Error ? invite.error.message : "Couldn't create the invite."}
        </p>
      ) : null}
      {sent.length ? (
        <ul className="space-y-2">
          {sent.map((s) => (
            <li key={s.url} className="rounded-[6px] border border-[var(--border-2)] px-3 py-2 text-sm">
              <p className="text-[var(--text-1)]">
                {s.email}{" "}
                <span className="text-xs text-[var(--text-3)]">
                  {s.emailed ? "· invite emailed" : "· the email didn't send, so share the link yourself"}
                </span>
              </p>
              <div className="mt-1 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate text-xs text-[var(--text-3)]" title={s.url}>
                  {s.url}
                </code>
                <button
                  type="button"
                  className={buttonStyles({ variant: "secondary", size: "xs" })}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(s.url);
                      setCopied(s.url);
                    } catch {
                      setCopied(null);
                    }
                  }}
                >
                  {copied === s.url ? "Copied" : "Copy link"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-[var(--text-4)]">
        They create an account with a password from the link. Everyone, and what they can open, is in{" "}
        <Link href="/app/settings/team" className="underline underline-offset-2 hover:text-[var(--text-2)]">
          Settings → Team
        </Link>
        .
      </p>
    </div>
  );
}

function FirstClient({ sample, onChange }: { sample: WelcomeState["sampleClient"]; onChange: () => void }) {
  const [name, setName] = useState("");
  const [created, setCreated] = useState<{ slug: string; name: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      apiFetch<{ client: { slug: string; name: string } }>("/api/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      }),
    onSuccess: (res) => {
      setCreated(res.client);
      setName("");
      onChange();
    },
  });
  const addSample = useMutation({ mutationFn: () => post({ action: "sample" }), onSuccess: onChange });
  const removeSample = useMutation({ mutationFn: () => post({ action: "remove-sample" }), onSuccess: onChange });
  const error = create.error ?? addSample.error ?? removeSample.error;

  return (
    <div className="space-y-4">
      <form
        className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <label className="block min-w-0 space-y-1.5">
          <span className="block text-sm font-medium text-[var(--text-2)]">Client name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            placeholder="Acme Ltd"
            className="app-input text-base sm:text-sm"
          />
        </label>
        <button type="submit" disabled={create.isPending} className={buttonStyles({ variant: "primary", size: "md" })}>
          {create.isPending ? "Adding…" : "Add client"}
        </button>
      </form>
      {created ? (
        <p className="text-sm text-[var(--text-2)]">
          Added.{" "}
          <Link href={`/app/portal/${created.slug}`} className="text-[var(--brand-700)] underline underline-offset-2">
            Open {created.name}
          </Link>
        </p>
      ) : null}

      <div className="rounded-[6px] border border-dashed border-[var(--border-2)] px-3 py-3">
        {sample ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 text-sm text-[var(--text-2)]">
              <Link href={`/app/portal/${sample.slug}`} className="font-medium text-[var(--text-1)] underline underline-offset-2">
                {sample.name}
              </Link>{" "}
              has one task on its board to try things out.
            </p>
            <button
              type="button"
              disabled={removeSample.isPending}
              onClick={() => removeSample.mutate()}
              className={buttonStyles({ variant: "danger", size: "sm" })}
            >
              {removeSample.isPending ? "Removing…" : "Remove sample client"}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 text-sm text-[var(--text-3)]">
              Not ready yet? Add a sample client with one task, clearly marked, and remove it here in one click.
            </p>
            <button
              type="button"
              disabled={addSample.isPending}
              onClick={() => addSample.mutate()}
              className={buttonStyles({ variant: "secondary", size: "sm" })}
            >
              {addSample.isPending ? "Adding…" : "Add a sample client"}
            </button>
          </div>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-[var(--danger-700)]">
          {error instanceof Error ? error.message : "That didn't work."}
        </p>
      ) : null}
    </div>
  );
}
