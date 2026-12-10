"use client";

// The MCP connections on Settings → MCP: yours, or (for Super Admins) everyone's. One component
// for both, so the two lists can't drift apart again. A table from `sm` up; below it each
// connection is a stacked row, since four columns don't fit a phone.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import {
  useRevokeAdminConnection,
  useRevokeOwnConnection,
  type McpConnection,
} from "@/hooks/use-mcp";

export function ConnectionList({
  connections,
  scope,
}: {
  connections: McpConnection[];
  /** `own`: the signed-in person's connections. `workspace`: everyone's, with a Member column. */
  scope: "own" | "workspace";
}) {
  const revokeOwn = useRevokeOwnConnection();
  const revokeAny = useRevokeAdminConnection();
  const revoke = scope === "own" ? revokeOwn : revokeAny;
  const toast = useToast();
  const [confirming, setConfirming] = useState<McpConnection | null>(null);
  const showMember = scope === "workspace";

  const onConfirm = () => {
    const c = confirming;
    if (!c) return;
    revoke.mutate(c.id, {
      onSuccess: () => {
        toast.success(`${c.clientName} disconnected`);
        setConfirming(null);
      },
      onError: (e) => {
        toast.error("Couldn't revoke the connection", e instanceof Error ? e.message : undefined);
      },
    });
  };

  return (
    <>
      <div className="app-table-shell hidden overflow-x-auto sm:block">
        <table className="app-table">
          <thead>
            <tr>
              <th>App</th>
              {showMember ? <th>Member</th> : null}
              <th className="w-[130px]">Connected</th>
              <th className="w-[120px]">Last used</th>
              <th className="w-[96px]">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {connections.map((c) => (
              <tr key={c.id}>
                <td>
                  <AppName connection={c} />
                </td>
                {showMember ? (
                  <td>
                    <MemberName connection={c} />
                  </td>
                ) : null}
                <td className="whitespace-nowrap text-[var(--text-3)]">{formatDate(c.connectedAt)}</td>
                <td className="whitespace-nowrap text-[var(--text-3)]">{c.lastUsedAt ? formatRelative(c.lastUsedAt) : "Never"}</td>
                <td className="text-right">
                  <Button variant="secondary" size="sm" onClick={() => setConfirming(c)}>
                    Revoke
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="divide-y divide-[var(--border-1)] rounded-[10px] border border-[var(--border-2)] sm:hidden">
        {connections.map((c) => (
          <li key={c.id} className="flex items-start gap-3 px-3 py-3">
            <div className="min-w-0 flex-1 space-y-1">
              <AppName connection={c} />
              {showMember ? <MemberName connection={c} /> : null}
              <p className="text-[12px] text-[var(--text-3)]">
                Connected {formatDate(c.connectedAt)} ·{" "}
                {c.lastUsedAt ? `used ${formatRelative(c.lastUsedAt)}` : "never used"}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setConfirming(c)}>
              Revoke
            </Button>
          </li>
        ))}
      </ul>

      <Modal
        open={!!confirming}
        onClose={() => setConfirming(null)}
        title={`Revoke ${confirming?.clientName ?? "this connection"}?`}
        panelClassName="w-full max-w-md"
      >
        <div className="p-5">
          <p className="text-sm text-[var(--text-2)]">
            {scope === "own"
              ? "Claude loses access straight away. To use it again, connect it again."
              : `${confirming?.user.name ?? confirming?.user.email ?? "They"} loses access straight away and has to connect again.`}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={revoke.isPending} onClick={onConfirm}>
              Revoke
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

function AppName({ connection }: { connection: McpConnection }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      {/* No placeholder square when an app sends no logo (none do yet): an empty grey box beside
          every name read as a broken image. */}
      {connection.clientLogoUri ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={connection.clientLogoUri} alt="" className="h-5 w-5 shrink-0 rounded" width={20} height={20} />
      ) : null}
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-[var(--text-1)]">{connection.clientName}</p>
        {connection.label && connection.label !== connection.clientName ? (
          <p className="truncate text-[12px] text-[var(--text-3)]">{connection.label}</p>
        ) : null}
      </div>
    </div>
  );
}

function MemberName({ connection }: { connection: McpConnection }) {
  const { name, email } = connection.user;
  return (
    <div className="min-w-0">
      <p className="truncate text-sm text-[var(--text-1)]">{name ?? email}</p>
      {name ? <p className="truncate text-[12px] text-[var(--text-3)]">{email}</p> : null}
    </div>
  );
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function formatRelative(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day} day${day === 1 ? "" : "s"} ago`;
  return formatDate(iso);
}
