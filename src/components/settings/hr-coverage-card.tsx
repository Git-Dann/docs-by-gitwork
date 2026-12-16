"use client";

// Who HR looks after (§380), on Settings → Roles. Super Admin only, like the page.
//
// It changes what someone with HR or leave-approval access, who isn't an Admin, can see and
// approve: leave, absences, HR reminders and the HR dashboard. Admins always look after
// everyone. The server reads it on every request (src/server/backstage-people.ts).

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SettingsCard } from "@/components/settings/settings-card";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { getHrCoverage, updateHrCoverage } from "@/lib/api";

type Coverage = "employees" | "everyone";

const OPTIONS = [
  { value: "employees", label: "Employees" },
  { value: "everyone", label: "Everyone" },
] as const;

const EXPLAIN: Record<Coverage, string> = {
  employees:
    "Employees and directors, by the Employment type on their Staff record. Contractors, freelancers, developers and anyone without a record stay with the Admins.",
  everyone: "Everyone in the business, contractors and developers included, the same as an Admin sees.",
};

export function HrCoverageCard() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [value, setValue] = useState<Coverage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    getHrCoverage()
      .then((r) => live && setValue(r.everyone ? "everyone" : "employees"))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : "Couldn't load this setting."));
    return () => {
      live = false;
    };
  }, []);

  const change = async (next: Coverage) => {
    if (next === value || saving) return;
    const before = value;
    setValue(next);
    setSaving(true);
    try {
      await updateHrCoverage(next === "everyone");
      // Leave lists, HR reminders and HQ read it; let them refetch.
      void queryClient.invalidateQueries();
      toast.success(next === "everyone" ? "HR now looks after everyone." : "HR now looks after employees and directors.");
    } catch (e) {
      setValue(before);
      toast.error(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsCard
      title="Who HR looks after"
      description="For people with HR or leave approval who aren't Admins. Admins always look after everyone."
    >
      {error ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          {error}
        </p>
      ) : !value ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : (
        <div className="space-y-2.5" data-hr-coverage>
          <Segmented options={OPTIONS} value={value} onChange={(v) => void change(v)} label="Who HR looks after" />
          <p className="text-[13px] leading-5 text-[var(--text-3)]">{EXPLAIN[value]}</p>
        </div>
      )}
    </SettingsCard>
  );
}
