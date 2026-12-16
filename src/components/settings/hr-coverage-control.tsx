"use client";

// Who HR looks after (§380), on Settings → Roles. Super Admin only, like the page. Since §383 it's
// one quiet line under the roles, not a section of its own, and it confirms in place rather than
// with a toast: the sentence under the switch already says what changed.
//
// It changes what someone with HR or leave-approval access, who isn't an Admin, can see and
// approve: leave, absences, HR reminders and the HR dashboard. Admins always look after
// everyone. The server reads it on every request (src/server/backstage-people.ts).
//
// Under Employees it names who counts today (§387), so nobody has to work out the rule from the
// Staff records: whoever is an Employee or Director there, with a link to change it.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Segmented } from "@/components/ui/segmented";
import { getHrCoverage, updateHrCoverage } from "@/lib/api";

type Coverage = "employees" | "everyone";

const OPTIONS = [
  { value: "employees", label: "Employees" },
  { value: "everyone", label: "Everyone" },
] as const;

const EXPLAIN: Record<Coverage, string> = {
  employees:
    "Employees and directors, by the Employment type on their Staff record. Contractors, developers and anyone without a record stay with the Admins.",
  everyone: "Everyone in the business, contractors and developers included, as an Admin does.",
};

export function HrCoverageControl() {
  const queryClient = useQueryClient();
  const [value, setValue] = useState<Coverage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [employees, setEmployees] = useState<Array<{ id: string; name: string }> | null>(null);

  useEffect(() => {
    let live = true;
    getHrCoverage()
      .then((r) => {
        if (!live) return;
        setValue(r.everyone ? "everyone" : "employees");
        setEmployees(r.employees ?? null);
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : "Couldn't load this setting."));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!saved) return;
    const t = window.setTimeout(() => setSaved(false), 2000);
    return () => window.clearTimeout(t);
  }, [saved]);

  const change = async (next: Coverage) => {
    if (next === value || saving) return;
    const before = value;
    setValue(next);
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      await updateHrCoverage(next === "everyone");
      // Leave lists, HR reminders and HQ read it; let them refetch.
      void queryClient.invalidateQueries();
      setSaved(true);
    } catch (e) {
      setValue(before);
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-hr-coverage className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-sm font-medium text-[var(--text-1)]">HR looks after</span>
        {value ? (
          <Segmented options={OPTIONS} value={value} onChange={(v) => void change(v)} label="Who HR looks after" />
        ) : !error ? (
          <span className="text-sm text-[var(--text-3)]">Loading…</span>
        ) : null}
        <span role="status" className="text-xs text-[var(--text-4)]">
          {saving ? "Saving…" : saved ? "Saved" : ""}
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-[13px] text-[var(--danger-500)]">
          {error}
        </p>
      ) : value ? (
        <p className="text-[13px] leading-5 text-[var(--text-3)]">
          {EXPLAIN[value]} For anyone with HR or leave approval who isn&rsquo;t an Admin.
        </p>
      ) : null}
      {value === "employees" && employees ? (
        <p data-hr-employees className="text-[13px] leading-5 text-[var(--text-2)]">
          {employees.length === 0 ? (
            <>No one yet: nobody&rsquo;s Staff record says Employee or Director. </>
          ) : (
            <>
              <span className="font-medium text-[var(--text-1)]">
                {employees.length} {employees.length === 1 ? "employee" : "employees"}:
              </span>{" "}
              {employees.map((e) => e.name).join(", ")}.{" "}
            </>
          )}
          <Link href="/app/staff" className="text-[var(--brand-700)] underline underline-offset-2">
            Change on Staff
          </Link>
        </p>
      ) : null}
    </div>
  );
}
