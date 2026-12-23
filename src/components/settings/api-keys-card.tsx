"use client";

/**
 * Settings → Developer → API keys (multi-tenant Phase 2). Admins create named keys for their
 * own workspace. A key acts as the person who created it, and stops working the moment that
 * person is archived or the key is revoked. The token is shown exactly once.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { ConfirmDialog } from "@/components/settings/documents/confirm-dialog";

interface ApiKeySummary {
  id: string;
  name: string;
  preview: string;
  createdAt: string;
  lastUsedAt: string | null;
}

function errorText(error: unknown) {
  return error instanceof Error && error.message ? error.message : "Please try again.";
}

export function ApiKeysCard() {
  const toast = useToast();
  const [keys, setKeys] = useState<ApiKeySummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  // §430: a synchronous guard; `creating` lags a render, so a fast double Enter made two keys.
  const creatingRef = useRef(false);
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<ApiKeySummary | null>(null);
  const [revoking, setRevoking] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ keys: ApiKeySummary[] }>("/api/settings/api-keys");
      setKeys(res.keys);
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    if (!name.trim() || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    try {
      const res = await apiFetch<{ key: ApiKeySummary; token: string }>("/api/settings/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });
      setFresh({ name: res.key.name, token: res.token });
      setName("");
      await load();
    } catch (e) {
      toast.error("Couldn't create the key", errorText(e));
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  async function revoke(key: ApiKeySummary) {
    setRevoking(true);
    try {
      await apiFetch(`/api/settings/api-keys/${key.id}`, { method: "DELETE" });
      setConfirmRevoke(null);
      await load();
      toast.success(`“${key.name}” revoked`);
    } catch (e) {
      toast.error("Couldn't revoke the key", errorText(e));
    } finally {
      setRevoking(false);
    }
  }

  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      toast.success("Key copied");
    } catch {
      toast.error("Couldn't copy", "Select the key and copy it by hand.");
    }
  }

  return (
    <SettingsCard
      title="API keys"
      description="For scripts and tools that call Foundry. A key acts as the person who made it."
      bodyClassName="space-y-5"
    >
      <p className="max-w-2xl text-sm leading-6 text-[var(--text-3)]">
        Send it as an{" "}
        <code className="rounded bg-[var(--surface-1)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-2)]">
          Authorization: Bearer &lt;key&gt;
        </code>{" "}
        header. It works in this workspace only, and stops if its owner is archived or it&apos;s revoked.
      </p>

      {fresh ? (
        <div className="space-y-3 rounded-[10px] border border-[var(--warning-500)] bg-[var(--warning-50)] p-4">
          <p className="text-sm font-medium text-[var(--text-1)]">
            Copy &ldquo;{fresh.name}&rdquo; now. It won&rsquo;t be shown again.
          </p>
          <code className="block w-full break-all rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2 font-mono text-xs text-[var(--text-1)]">
            {fresh.token}
          </code>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="primary" size="sm" onClick={() => void copy(fresh.token)}>
              Copy key
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setFresh(null)}>
              Done
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void create();
          }}
          placeholder="Name, e.g. Zapier or reporting script"
          maxLength={80}
          className="app-input min-w-0 flex-1 text-base sm:min-w-[220px] sm:text-sm"
          aria-label="New key name"
        />
        <Button type="button" variant="primary" size="sm" onClick={() => void create()} loading={creating} disabled={!name.trim()}>
          Create key
        </Button>
      </div>

      {loadError ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-[var(--danger-500)]">Couldn&apos;t load your API keys. {loadError}</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : keys === null ? (
        <p className="text-sm text-[var(--text-4)]">Loading…</p>
      ) : keys.length === 0 ? (
        <p className="text-sm text-[var(--text-3)]">No API keys yet.</p>
      ) : (
        <div className="app-table-shell overflow-x-auto">
          <table className="app-table min-w-[520px]">
            <thead>
              <tr>
                <th className="text-left">Name</th>
                <th className="w-[120px] text-left">Created</th>
                <th className="w-[120px] text-left">Last used</th>
                <th className="w-[96px]">
                  <span className="sr-only">Revoke</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <td>
                    <p className="truncate text-sm font-medium text-[var(--text-1)]" title={k.name}>
                      {k.name}
                    </p>
                    <p className="font-mono text-[11px] text-[var(--text-4)]">{k.preview}…</p>
                  </td>
                  <td className="text-sm">{formatDate(k.createdAt)}</td>
                  <td className="text-sm">{k.lastUsedAt ? formatDate(k.lastUsedAt) : "Never"}</td>
                  <td className="text-right">
                    <Button type="button" variant="tertiary" size="sm" onClick={() => setConfirmRevoke(k)}>
                      Revoke
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={confirmRevoke !== null}
        title="Revoke this key?"
        confirmLabel="Revoke key"
        busy={revoking}
        onClose={() => setConfirmRevoke(null)}
        onConfirm={() => confirmRevoke && void revoke(confirmRevoke)}
      >
        Anything using &ldquo;{confirmRevoke?.name}&rdquo; stops working straight away. This can&apos;t be undone.
      </ConfirmDialog>
    </SettingsCard>
  );
}
