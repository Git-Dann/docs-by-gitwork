"use client";

// Settings → MCP → Status (Super Admins): the workspace switch. Turning it on is instant; turning it
// off asks first, because it stops Claude working for everyone at once.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { useMcpAdmin, useToggleMcp } from "@/hooks/use-mcp";

export function McpStatusSection() {
  const admin = useMcpAdmin(true);
  const toggle = useToggleMcp();
  const toast = useToast();
  const [confirmOff, setConfirmOff] = useState(false);

  const setEnabled = (enabled: boolean) => {
    toggle.mutate(enabled, {
      onSuccess: () => {
        toast.success(enabled ? "MCP is on" : "MCP is off");
        setConfirmOff(false);
      },
      onError: (e) => {
        toast.error("Couldn't change MCP", e instanceof Error ? e.message : undefined);
      },
    });
  };

  const count = admin.data?.state.connectionCount ?? 0;
  const connections = `${count} active connection${count === 1 ? "" : "s"}`;

  return (
    <SettingsCard title="Status" description="Lets everyone in the workspace connect Claude.">
      {admin.isLoading ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : admin.error || !admin.data ? (
        <p className="text-sm text-[var(--text-3)]">
          Couldn&apos;t load the workspace switch. {admin.error instanceof Error ? admin.error.message : ""}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Switch
            checked={admin.data.state.enabled}
            onChange={(next) => (next ? setEnabled(true) : setConfirmOff(true))}
            label="MCP for this workspace"
            disabled={toggle.isPending}
          />
          <span className="text-sm font-medium text-[var(--text-1)]">{admin.data.state.enabled ? "On" : "Off"}</span>
          <span className="text-sm text-[var(--text-3)]">{connections}</span>
        </div>
      )}

      <Modal open={confirmOff} onClose={() => setConfirmOff(false)} title="Turn MCP off?" panelClassName="w-full max-w-md">
        <div className="p-5">
          <p className="text-sm text-[var(--text-2)]">
            Claude stops working for everyone straight away ({connections}). Connections are kept, so
            turning it back on restores them.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmOff(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={toggle.isPending} onClick={() => setEnabled(false)}>
              Turn off
            </Button>
          </div>
        </div>
      </Modal>
    </SettingsCard>
  );
}
