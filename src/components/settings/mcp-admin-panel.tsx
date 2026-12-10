// Settings → MCP: connect Claude to Foundry. One page for everyone with mcp.connect; the
// Super-Admin-only sections gate themselves. (The old standalone "Connected apps" page redirects
// here.)
//
// In this order, most-used first:
//   Super Admin only — Status (the workspace switch, with the active-connection count)
//   Everyone         — Quick start (three steps, copy-paste URL and snippets)
//   Everyone         — Your connections (with Revoke)
//   Super Admin only — All connections (everyone's, with Revoke)
//   Everyone         — What you can ask Claude (the tools, searchable, grouped by area)
//
// The pieces live in ./mcp/.

"use client";

import { SettingsCard } from "@/components/settings/settings-card";
import { usePermissions } from "@/hooks/use-permissions";
import { useMcpAdmin, useMyMcp } from "@/hooks/use-mcp";
import { McpToolsCatalog, MCP_TOOL_COUNT } from "@/components/settings/mcp-tools-catalog";
import { McpStatusSection } from "@/components/settings/mcp/status-section";
import { QuickStart } from "@/components/settings/mcp/quick-start";
import { ConnectionList } from "@/components/settings/mcp/connection-list";

export function McpAdminPanel() {
  const { isSuperAdmin, isPending: permissionsPending } = usePermissions();
  const my = useMyMcp();
  // Skip the admin fetch entirely for non-Super-Admins: no doomed request, no 403 noise.
  const admin = useMcpAdmin(isSuperAdmin);

  if (my.isLoading || permissionsPending) {
    return <p className="text-sm text-[var(--text-3)]">Loading…</p>;
  }
  if (my.error || !my.data) {
    return (
      <p className="text-sm text-[var(--text-3)]">
        Couldn&apos;t load MCP settings. {my.error instanceof Error ? my.error.message : ""}
      </p>
    );
  }

  const enabled = my.data.setup.enabled;
  const isConnected = my.data.connections.length > 0;

  return (
    <div className="space-y-4">
      {isSuperAdmin ? <McpStatusSection /> : null}

      <SettingsCard
        title="Quick start"
        description={enabled ? "Claude acts as you, and can only do what you can." : undefined}
        right={
          enabled ? (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-3)]">
              <span className={`widget-status-dot ${isConnected ? "widget-status-dot--success" : ""}`} />
              {isConnected ? "Connected" : "Not connected"}
            </span>
          ) : null
        }
      >
        {enabled ? (
          <QuickStart setup={my.data.setup} />
        ) : (
          <p className="text-sm text-[var(--text-2)]">
            MCP is off for this workspace.{" "}
            {isSuperAdmin ? "Turn it on under Status, above." : "Ask a Super Admin to turn it on."}
          </p>
        )}
      </SettingsCard>

      <SettingsCard
        title="Your connections"
        description="Revoking cuts Claude off straight away; it has to be connected again."
        right={<span className="text-[12px] tabular-nums text-[var(--text-3)]">{my.data.connections.length}</span>}
      >
        {my.data.connections.length === 0 ? (
          <p className="text-sm text-[var(--text-3)]">None yet. Once Claude is connected, it shows here.</p>
        ) : (
          <ConnectionList connections={my.data.connections} scope="own" />
        )}
      </SettingsCard>

      {isSuperAdmin ? (
        <SettingsCard
          title="All connections"
          description="Everyone's, across the workspace."
          right={
            admin.data ? (
              <span className="text-[12px] tabular-nums text-[var(--text-3)]">{admin.data.connections.length}</span>
            ) : null
          }
        >
          {admin.isLoading ? (
            <p className="text-sm text-[var(--text-3)]">Loading…</p>
          ) : admin.error || !admin.data ? (
            <p className="text-sm text-[var(--text-3)]">
              Couldn&apos;t load connections. {admin.error instanceof Error ? admin.error.message : ""}
            </p>
          ) : admin.data.connections.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">No one has connected yet.</p>
          ) : (
            <ConnectionList connections={admin.data.connections} scope="workspace" />
          )}
        </SettingsCard>
      ) : null}

      <SettingsCard
        title="What you can ask Claude"
        description={`${MCP_TOOL_COUNT} things it can do, by area. Open one for examples to try.`}
      >
        <McpToolsCatalog />
      </SettingsCard>
    </div>
  );
}
