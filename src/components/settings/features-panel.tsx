"use client";

// Settings → People & access → Features (§379): a Super Admin switches the business's
// products on and off. Off means off for everyone, Super Admins included: it leaves the
// sidebar and its pages and API are refused. Nothing is deleted, so switching a product back
// on puts everything where it was. Only products the business's plan includes are listed.

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import { getWorkspaceFeatures, updateWorkspaceFeatures, type WorkspaceFeatureRow } from "@/lib/api";

export function FeaturesPanel() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [features, setFeatures] = useState<WorkspaceFeatureRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    getWorkspaceFeatures()
      .then(({ features }) => setFeatures(features))
      .catch(() => setError("Couldn't load the products."));
  }, []);

  async function flip(feature: WorkspaceFeatureRow, on: boolean) {
    if (!features) return;
    setBusyId(feature.id);
    const disabled = features.filter((f) => (f.id === feature.id ? !on : !f.on)).map((f) => f.id);
    try {
      const { features: saved } = await updateWorkspaceFeatures(disabled);
      setFeatures(saved);
      // The sidebar reads the business's products from the account: refresh it now.
      await queryClient.invalidateQueries({ queryKey: ["account"] });
      toast.success(
        on ? `${feature.label} is on` : `${feature.label} is off`,
        on ? "It's back for everyone, as it was." : "Hidden for everyone. Nothing is deleted; switch it back on any time.",
      );
    } catch (err) {
      toast.error(`Couldn't change ${feature.label}`, err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="proposal-form-theme space-y-8">
      <SettingsCard
        title="Products"
        description="Switch off what your business doesn't use. It disappears for everyone, you included, and nothing in it is deleted."
      >
        {error ? (
          <p role="alert" className="text-sm text-[var(--danger-500)]">
            {error}
          </p>
        ) : !features ? (
          <p className="text-sm text-[var(--text-3)]">Loading…</p>
        ) : features.length === 0 ? (
          <p className="text-sm text-[var(--text-3)]">Your plan has no products to switch.</p>
        ) : (
          <ul className="divide-y divide-[var(--border-2)]">
            {features.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text-1)]">{f.label}</p>
                  <p className="mt-0.5 text-[13px] text-[var(--text-3)]">{f.description}</p>
                </div>
                <Switch
                  checked={f.on}
                  onChange={(next) => void flip(f, next)}
                  label={`${f.label}: ${f.on ? "on" : "off"}`}
                  disabled={busyId !== null}
                />
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>
    </div>
  );
}
