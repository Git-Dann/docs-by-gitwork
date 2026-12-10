"use client";

/**
 * ⚠️ NOT RENDERED (Dec 2026). Settings → Integrations no longer shows this section.
 *
 * Its step 2 tells people to add the domain in Vercel and CNAME it to `cname.vercel-dns.com`.
 * Vercel is retired: production is a Docker VPS behind nginx, so following those steps sends the
 * branded links nowhere. It needs a VPS-side domain flow first (nginx server block + a Let's
 * Encrypt cert for the customer's host, and DNS pointed at the VPS). The code and its
 * /api/settings/custom-hostname backend are kept for when that exists.
 *
 * Branded subdomain for public share URLs (P5.19):
 *   1. Operator enters a hostname like `docs.acme.com`. We POST it, mint a verification token,
 *      and surface the TXT record they need to add at `_foundry.docs.acme.com`.
 *   2. Operator adds the TXT record at their DNS host. Returns here, clicks Verify.
 *   3. We DNS-lookup the TXT record server-side. On match, mark verified; share URLs now use
 *      the branded host.
 */

import { useEffect, useState } from "react";
import { TrashIcon } from "@heroicons/react/24/outline";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { SettingsCard } from "@/components/settings/settings-card";

interface CustomHostnameState {
  hostname: string | null;
  verified: boolean;
  instructions: { recordName: string; recordType: "TXT"; recordValue: string } | null;
}

export function CustomHostnameSection() {
  const [state, setState] = useState<CustomHostnameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "save" | "verify" | "delete">(null);
  const [draft, setDraft] = useState("");

  async function reload() {
    setError(null);
    try {
      const res = await apiFetch<CustomHostnameState>("/api/settings/custom-hostname");
      setState(res);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function handleSave() {
    if (draft.trim().length === 0) return;
    setBusy("save");
    setError(null);
    try {
      const res = await apiFetch<CustomHostnameState>("/api/settings/custom-hostname", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostname: draft.trim() }),
      });
      setState(res);
      setDraft("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function handleVerify() {
    setBusy("verify");
    setError(null);
    try {
      await apiFetch("/api/settings/custom-hostname/verify", { method: "POST" });
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete() {
    if (!confirm("Remove the custom hostname? Public share links will revert to the default Vercel URL.")) return;
    setBusy("delete");
    try {
      await apiFetch("/api/settings/custom-hostname", { method: "DELETE" });
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <SettingsCard
   title="Branded share domain"
   right={state?.verified ? "VERIFIED" : state?.hostname ? "PENDING" : "DEFAULT"}
   bodyClassName="space-y-5"
  >
        <p className="text-sm leading-6 text-[var(--text-3)]">
          Replace <code className="font-mono text-[12px] text-[var(--text-2)]">foundry.gitwork.co.uk/docs/&hellip;</code>{" "}
          on public share links with your own subdomain &mdash;{" "}
          <code className="font-mono text-[12px] text-[var(--text-2)]">docs.yourcompany.com/&hellip;</code>. Once verified,
          every share URL we generate uses the branded host instead.
        </p>

        {error ? <p className="text-sm font-medium text-[var(--danger-500)]">{error}</p> : null}

        {state === null ? (
          <p className="text-sm text-[var(--text-3)]">Loading…</p>
        ) : !state.hostname ? (
          <div className="space-y-3 rounded-[10px] border border-dashed border-[var(--border-2)] bg-[var(--surface-1)] p-4">
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-[var(--text-2)]">
                Subdomain you want to use
              </span>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="docs.yourcompany.com"
                className="app-input font-mono text-sm"
                maxLength={253}
              />
            </label>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleSave}
                loading={busy === "save"}
                disabled={draft.trim().length === 0}
              >
                Save &amp; get DNS instructions
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--border-2)] bg-white px-4 py-3">
              <div>
                <p className="font-mono text-[14px] font-medium text-[var(--text-1)]">{state.hostname}</p>
                <p className="mt-0.5 text-[11px] text-[var(--text-4)]">
                  {state.verified
                    ? "Verified — share links now use this domain."
                    : "Awaiting DNS verification."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!state.verified ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={handleVerify}
                    loading={busy === "verify"}
                  >
                    Verify DNS
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="utility"
                  size="sm"
                  onClick={handleDelete}
                  loading={busy === "delete"}
                  className="text-rose-600 hover:text-rose-700"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            {!state.verified && state.instructions ? (
              <div className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] p-4">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]">
                  Step 1 · Add this TXT record
                </p>
                <div className="mt-3 grid gap-2 text-[12px] font-mono sm:grid-cols-[80px_1fr]">
                  <span className="text-[var(--text-4)]">Name</span>
                  <code className="break-all text-[var(--text-1)]">{state.instructions.recordName}</code>
                  <span className="text-[var(--text-4)]">Type</span>
                  <code className="text-[var(--text-1)]">{state.instructions.recordType}</code>
                  <span className="text-[var(--text-4)]">Value</span>
                  <code className="break-all text-[var(--text-1)]">{state.instructions.recordValue}</code>
                </div>
                <p className="mt-3 text-[12px] leading-6 text-[var(--text-3)]">
                  After adding the record, click <strong>Verify DNS</strong>. Propagation usually
                  takes 1&ndash;5 minutes but can be up to an hour.
                </p>
                <p className="mt-3 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]">
                  Step 2 · Point the subdomain at Vercel
                </p>
                <p className="mt-2 text-[12px] leading-6 text-[var(--text-3)]">
                  Add <code className="font-mono text-[var(--text-2)]">{state.hostname}</code> as a
                  domain on the Foundry project in Vercel, then add a CNAME record at your DNS host
                  pointing to <code className="font-mono text-[var(--text-2)]">cname.vercel-dns.com</code>.
                </p>
              </div>
            ) : null}
          </div>
        )}
    </SettingsCard>
  );
}
