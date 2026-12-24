"use client";

/**
 * A person's profile in Staff (docs/hr-platform.md, Phase 1): the directory tier anyone
 * with Staff can see, the employment tier for them, their manager and HR, the personal
 * details only they and HR can see, and the log of who looked.
 *
 * What each viewer gets is decided on the server (profileAccess in src/lib/hr.ts) and
 * arrives as `profile.access`; this page only renders what it is handed. Personal details
 * are fetched only when the viewer presses Show, because every look by someone other than
 * the person is logged.
 */

import { AchievementsCard } from "@/components/achievements/achievements-card";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, type ReactNode } from "react";
import { ArrowLeftIcon, EyeIcon, LockClosedIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { EMPLOYMENT_TYPE_LABEL, GITWORK_EMPLOYMENT_TYPES, isEmploymentType, type StaffPerson } from "@/lib/staff";
import {
  EMPTY_SENSITIVE,
  HR_ACCESS_LABEL,
  MAX_EMERGENCY_CONTACTS,
  formatNiNumber,
  type EmergencyContact,
  type SensitiveDetails,
  type StaffActivity,
  type StaffProfile,
} from "@/lib/hr";
import { BalancedColumns } from "@/components/ui/balanced-columns";
import { Modal } from "@/components/ui/modal";
import type { BannerMenuItem } from "@/components/profile/profile-banner-shell";
import { WidgetCard } from "@/components/codeclear/codeclear-shared";
import { DetailsDialog } from "@/components/staff/staff-roster";
import { DocumentsCard } from "@/components/staff/staff-documents";
import { DeveloperCard, DeveloperNotesCard } from "@/components/staff/developer-card";
import { MyDeveloperCard } from "@/components/staff/my-developer-card";
import { ProfileBanner, useProfileEditing } from "@/components/staff/profile-banner";
import { ProfilePageContent } from "@/components/staff/profile-page-content";
import { segmentedTabClass, segmentedTabsClass } from "@/components/ui/segmented-tabs";
import type { ProfileEditTarget } from "@/lib/public-profile";
import { DateWithAttention, Field, HeaderAction, formatDate, label, today } from "@/components/staff/profile-parts";
import { ActivityHeatmap } from "@/components/ui/easyui/activity-heatmap";
import { DatePicker } from "@/components/ui/date-picker";
import { usePublicProfile, useStaffRoster } from "@/hooks/use-staff";
import { useWorkspaceRoles } from "@/hooks/use-workspace-roles";
import { useSetLeaveAllowance } from "@/hooks/use-backstage";
import { formatLeaveYear } from "@/lib/leave-year";
import {
  useAccessLog,
  useDeleteStaffRecord,
  useMergeStaffRecords,
  useSetArchived,
  useStaffActivity,
  useStaffPersonal,
  useStaffProfile,
  useSuppliers,
  useUpdateEmployment,
  useUpdateStaffPersonal,
} from "@/hooks/use-hr";

// ── 02 // EMPLOYMENT ────────────────────────────────────────────────────────────

function EmploymentCard({ profile, number, className }: { profile: StaffProfile; number: string; className?: string }) {
  const e = profile.employment!;
  const [editing, setEditing] = useState(false);
  const [supplierId, setSupplierId] = useState(e.supplierId ?? "");
  const [endDate, setEndDate] = useState(e.endDate ?? "");
  const [probationEndsOn, setProbationEndsOn] = useState(e.probationEndsOn ?? "");
  const [notice, setNotice] = useState(e.noticePeriodWeeks?.toString() ?? "");
  const [days, setDays] = useState(e.daysPerWeek?.toString() ?? "");
  const [error, setError] = useState<string | null>(null);
  const suppliers = useSuppliers(editing && profile.access.editEmployment);
  const save = useUpdateEmployment(profile.recordId);
  // "Supplied by" is the partner company a contractor comes through. Gitwork's own employees
  // and directors aren't supplied by anyone, so it's hidden for them unless one is already set.
  const employedByGitwork = (GITWORK_EMPLOYMENT_TYPES as readonly string[]).includes(profile.employmentType ?? "");
  const showSupplier = !employedByGitwork || Boolean(e.supplierId);
  const supplierOptions = suppliers.data?.suppliers ?? [];

  const start = () => {
    setSupplierId(e.supplierId ?? "");
    setEndDate(e.endDate ?? "");
    setProbationEndsOn(e.probationEndsOn ?? "");
    setNotice(e.noticePeriodWeeks?.toString() ?? "");
    setDays(e.daysPerWeek?.toString() ?? "");
    setError(null);
    setEditing(true);
  };

  const submit = async () => {
    setError(null);
    try {
      await save.mutateAsync({
        supplierId: supplierId || null,
        endDate: endDate || null,
        probationEndsOn: probationEndsOn || null,
        noticePeriodWeeks: notice.trim() ? Number(notice) : null,
        daysPerWeek: days.trim() ? Number(days) : null,
      });
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    }
  };

  return (
    <WidgetCard
      number={number}
      name="Employment"
      className={className}
      action={profile.access.editEmployment && !editing ? <HeaderAction onClick={start} label="Edit employment details">Edit</HeaderAction> : undefined}
    >
      {editing ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {!showSupplier ? null : suppliers.isSuccess && supplierOptions.length === 0 && !supplierId ? (
              // A one-option dropdown that can only say "not supplied" is no use to anyone.
              <div className={cn(label, "sm:col-span-2")}>
                Supplied by
                <p className="mt-1 text-[13px] font-normal text-[var(--text-3)]">
                  The partner company they come through, if any. No suppliers yet:{" "}
                  <Link href="/app/staff/suppliers" className="text-[var(--brand-600)] hover:underline">
                    add one
                  </Link>
                  .
                </p>
              </div>
            ) : (
              <label className={cn(label, "sm:col-span-2")}>
                Supplied by
                <select className="app-select mt-1 w-full" value={supplierId} onChange={(ev) => setSupplierId(ev.target.value)}>
                  <option value="">Not supplied (engaged directly)</option>
                  {supplierOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  {/* The supplier they came through, still shown once it's archived (or before the
                      list has loaded), so saving something else on this card can't drop it. */}
                  {e.supplierId && !supplierOptions.some((s) => s.id === e.supplierId) ? (
                    <option value={e.supplierId}>
                      {e.supplierName ?? "Current supplier"}
                      {suppliers.isSuccess ? " (archived)" : ""}
                    </option>
                  ) : null}
                </select>
              </label>
            )}
            <label className={label}>
              Contract end or leaving date
              <DatePicker className="mt-1 w-full" value={endDate} onChange={setEndDate} />
            </label>
            <label className={label}>
              Probation ends
              <DatePicker className="mt-1 w-full" value={probationEndsOn} onChange={setProbationEndsOn} />
            </label>
            <label className={label}>
              Notice period (weeks)
              <input type="number" min={0} max={52} step={1} inputMode="numeric" className="app-input mt-1 w-full" value={notice} onChange={(ev) => setNotice(ev.target.value)} />
            </label>
            <label className={label}>
              Days per week
              <input type="number" min={0.5} max={7} step={0.5} inputMode="decimal" className="app-input mt-1 w-full" value={days} onChange={(ev) => setDays(ev.target.value)} />
            </label>
          </div>
          {error ? (
            <p role="alert" className="text-[13px] text-[var(--danger-500)]">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setEditing(false)} disabled={save.isPending}>
              Cancel
            </button>
            <button type="button" className="app-button app-button-primary app-button-sm" onClick={() => void submit()} disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      ) : (
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {showSupplier ? (
              <Field label="Supplied by" className="sm:col-span-2">
                {e.supplierName ?? "Engaged directly"}
              </Field>
            ) : null}
            <Field label="Contract end">
              <DateWithAttention value={e.endDate} />
            </Field>
            <Field label="Probation ends">
              <DateWithAttention value={e.probationEndsOn} />
            </Field>
            <Field label="Notice period">{e.noticePeriodWeeks === null ? "—" : `${e.noticePeriodWeeks} week${e.noticePeriodWeeks === 1 ? "" : "s"}`}</Field>
            <Field label="Days per week">{e.daysPerWeek === null ? "—" : String(e.daysPerWeek)}</Field>
        </dl>
      )}
    </WidgetCard>
  );
}

// ── 03 // PERSONAL DETAILS ──────────────────────────────────────────────────────

function ContactsEditor({ contacts, onChange }: { contacts: EmergencyContact[]; onChange: (c: EmergencyContact[]) => void }) {
  const set = (i: number, patch: Partial<EmergencyContact>) => onChange(contacts.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="space-y-3">
      <p className="widget-data-label text-[var(--text-4)]">Emergency contacts</p>
      {contacts.map((c, i) => (
        <div key={i} className="grid grid-cols-1 gap-2 rounded-[6px] border border-[var(--border-2)] p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <input className="app-input w-full" aria-label={`Contact ${i + 1} name`} placeholder="Name" value={c.name} maxLength={120} onChange={(ev) => set(i, { name: ev.target.value })} />
          <input className="app-input w-full" aria-label={`Contact ${i + 1} relationship`} placeholder="Relationship" value={c.relationship ?? ""} maxLength={60} onChange={(ev) => set(i, { relationship: ev.target.value })} />
          <input className="app-input w-full" aria-label={`Contact ${i + 1} phone`} placeholder="Phone" type="tel" value={c.phone} maxLength={40} onChange={(ev) => set(i, { phone: ev.target.value })} />
          <button type="button" className="app-button app-button-tertiary app-button-sm" onClick={() => onChange(contacts.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      {contacts.length < MAX_EMERGENCY_CONTACTS ? (
        <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => onChange([...contacts, { name: "", relationship: "", phone: "" }])}>
          Add a contact
        </button>
      ) : null}
    </div>
  );
}

function PersonalForm({ initial, recordId, onDone }: { initial: SensitiveDetails; recordId: string; onDone: () => void }) {
  const [d, setD] = useState<SensitiveDetails>({ ...initial, niNumber: formatNiNumber(initial.niNumber) });
  const [error, setError] = useState<string | null>(null);
  const save = useUpdateStaffPersonal(recordId);
  const set = (patch: Partial<SensitiveDetails>) => setD((cur) => ({ ...cur, ...patch }));

  const submit = async () => {
    setError(null);
    try {
      await save.mutateAsync(d);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={label}>
          Date of birth
          <DatePicker className="mt-1 w-full" value={d.dateOfBirth ?? ""} max={today()} onChange={(v) => set({ dateOfBirth: v || null })} />
        </label>
        <label className={label}>
          NI number
          <input className="app-input mt-1 w-full uppercase" value={d.niNumber ?? ""} placeholder="AB 12 34 56 C" maxLength={13} autoComplete="off" onChange={(ev) => set({ niNumber: ev.target.value || null })} />
        </label>
        <label className={label}>
          Personal phone
          <input type="tel" className="app-input mt-1 w-full" value={d.personalPhone ?? ""} maxLength={40} onChange={(ev) => set({ personalPhone: ev.target.value || null })} />
        </label>
        <label className={label}>
          Personal email
          <input type="email" className="app-input mt-1 w-full" value={d.personalEmail ?? ""} maxLength={200} onChange={(ev) => set({ personalEmail: ev.target.value || null })} />
        </label>
        <label className={cn(label, "sm:col-span-2")}>
          Home address
          <textarea className="app-input mt-1 w-full py-2" rows={3} value={d.homeAddress ?? ""} maxLength={400} onChange={(ev) => set({ homeAddress: ev.target.value || null })} />
        </label>
        <label className={label}>
          ID number (passport or card)
          <input className="app-input mt-1 w-full" value={d.idDocumentNumber ?? ""} maxLength={40} autoComplete="off" onChange={(ev) => set({ idDocumentNumber: ev.target.value || null })} />
        </label>
        <label className={label}>
          Right to work expires
          <DatePicker className="mt-1 w-full" value={d.rightToWorkExpiry ?? ""} onChange={(v) => set({ rightToWorkExpiry: v || null })} />
        </label>
      </div>
      <ContactsEditor contacts={d.emergencyContacts} onChange={(emergencyContacts) => set({ emergencyContacts })} />
      {error ? (
        <p role="alert" className="text-[13px] text-[var(--danger-500)]">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" className="app-button app-button-secondary app-button-sm" onClick={onDone} disabled={save.isPending}>
          Cancel
        </button>
        <button type="button" className="app-button app-button-primary app-button-sm" onClick={() => void submit()} disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

function PersonalCard({ profile, number, className }: { profile: StaffProfile; number: string; className?: string }) {
  const self = profile.relation === "self";
  // Your own details load straight away; anyone else's wait for a deliberate, logged look.
  const [revealed, setRevealed] = useState(self);
  const [editing, setEditing] = useState(false);
  const personal = useStaffPersonal(profile.recordId, revealed);

  if (!revealed) {
    return (
      <WidgetCard
        number={number}
        name="Personal details"
        className={className}
        action={
          <HeaderAction onClick={() => setRevealed(true)} label="Show personal details">
            <EyeIcon aria-hidden className="h-3.5 w-3.5" />
            Show
          </HeaderAction>
        }
      >
        <p className="flex items-center gap-2 text-[13px] text-[var(--text-3)]">
          <LockClosedIcon aria-hidden className="h-4 w-4 shrink-0" />
          Hidden. Showing them is recorded in the access log.
        </p>
      </WidgetCard>
    );
  }

  const d = personal.data ?? EMPTY_SENSITIVE;
  return (
    <WidgetCard
      number={number}
      name="Personal details"
      status={self ? "Only you and HR" : "Viewing is logged"}
      statusTone={self ? "info" : "warning"}
      className={className}
      action={profile.access.editSensitive && !editing && personal.data ? <HeaderAction onClick={() => setEditing(true)} label="Edit personal details">Edit</HeaderAction> : undefined}
    >
      {personal.isPending ? (
        <p className="text-[13px] text-[var(--text-3)]">Loading…</p>
      ) : personal.isError ? (
        <p role="alert" className="text-[13px] text-[var(--danger-500)]">
          {personal.error instanceof Error ? personal.error.message : "Could not load personal details"}
        </p>
      ) : editing ? (
        <PersonalForm initial={d} recordId={profile.recordId} onDone={() => setEditing(false)} />
      ) : (
        <div className="space-y-4">
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Date of birth">{formatDate(d.dateOfBirth)}</Field>
            <Field label="NI number">
              <span className="font-mono">{formatNiNumber(d.niNumber) ?? "—"}</span>
            </Field>
            <Field label="Personal phone">{d.personalPhone ?? "—"}</Field>
            <Field label="Personal email">{d.personalEmail ?? "—"}</Field>
            <Field label="Home address" className="sm:col-span-2">
              <span className="whitespace-pre-line">{d.homeAddress ?? "—"}</span>
            </Field>
            <Field label="ID number">
              <span className="font-mono">{d.idDocumentNumber ?? "—"}</span>
            </Field>
            <Field label="Right to work until">
              <DateWithAttention value={d.rightToWorkExpiry} />
            </Field>
          </dl>
          <div>
            <p className="widget-data-label text-[var(--text-4)]">Emergency contacts</p>
            {d.emergencyContacts.length ? (
              <ul className="mt-2 divide-y divide-[var(--border-3)]">
                {d.emergencyContacts.map((c, i) => (
                  <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-[14px]">
                    <span className="text-[var(--text-1)]">
                      {c.name}
                      {c.relationship ? <span className="text-[var(--text-3)]"> · {c.relationship}</span> : null}
                    </span>
                    <span className="font-mono text-[13px] text-[var(--text-2)]">{c.phone}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[14px] text-[var(--text-3)]">None yet</p>
            )}
          </div>
        </div>
      )}
    </WidgetCard>
  );
}

// ── 04 // ACCESS LOG ────────────────────────────────────────────────────────────

const LOG_PREVIEW = 5;

function AccessLogCard({ recordId, number, className }: { recordId: string; number: string; className?: string }) {
  const log = useAccessLog(recordId, true);
  const [all, setAll] = useState(false);
  const entries = log.data?.entries ?? [];
  const shown = all ? entries : entries.slice(0, LOG_PREVIEW);
  return (
    <WidgetCard
      number={number}
      name="HR access log"
      status={log.data ? `${entries.length} entr${entries.length === 1 ? "y" : "ies"}` : undefined}
      statusTone="muted"
      className={className}
      action={entries.length > LOG_PREVIEW ? <HeaderAction onClick={() => setAll((v) => !v)} label={all ? "Show fewer log entries" : "Show the whole access log"}>{all ? "Show fewer" : "Show all"}</HeaderAction> : undefined}
    >
      {log.isPending ? (
        <p className="text-[13px] text-[var(--text-3)]">Loading…</p>
      ) : log.isError ? (
        <p role="alert" className="text-[13px] text-[var(--danger-500)]">
          {log.error instanceof Error ? log.error.message : "Could not load the log"}
        </p>
      ) : entries.length === 0 ? (
        <p className="text-[13px] text-[var(--text-3)]">No views or changes yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-3)]">
          {shown.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
              <span className="min-w-0 text-[14px] text-[var(--text-1)]">
                {e.actorName ?? "Someone"} <span className="text-[var(--text-3)]">· {HR_ACCESS_LABEL[e.action].toLowerCase()}</span>
                {e.detail ? <span className="block text-[12px] text-[var(--text-4)]">{e.detail}</span> : null}
              </span>
              <time className="shrink-0 font-mono text-[12px] text-[var(--text-3)]" dateTime={e.at}>
                {new Date(e.at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
              </time>
            </li>
          ))}
        </ul>
      )}
    </WidgetCard>
  );
}

// ── Archive / restore / delete ──────────────────────────────────────────────────

/**
 * The record's actions, for the banner. Restore is a button (an archived record's one job);
 * Archive, "Same person as…" and Delete are rare and hard to undo, so they sit in the banner's
 * ⋯ menu and each opens a dialog that says what will happen. Delete only appears when the
 * record has no history (the server decides).
 */
function usePersonActions(profile: StaffProfile, basePath: string): { menu: BannerMenuItem[]; buttons: ReactNode; dialogs: ReactNode } {
  const router = useRouter();
  const l = profile.lifecycle;
  const [confirm, setConfirm] = useState<"archive" | "delete" | "merge" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Opened fresh each time: the last attempt's error is not this one's.
  const ask = (what: "archive" | "delete" | "merge" | null) => {
    setError(null);
    setConfirm(what);
  };
  const setArchived = useSetArchived();
  const remove = useDeleteStaffRecord();
  const busy = setArchived.isPending || remove.isPending;

  const run = async (what: "archive" | "restore" | "delete") => {
    setError(null);
    try {
      if (what === "delete") {
        await remove.mutateAsync(profile.recordId);
        router.push(basePath);
        return;
      }
      await setArchived.mutateAsync({ recordId: profile.recordId, memberId: l.hasLogin ? profile.memberId : null, archived: what === "archive" });
      setConfirm(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    }
  };

  const menu: BannerMenuItem[] = [];
  if (l.canMerge && !l.archived) menu.push({ label: "Same person as…", onClick: () => ask("merge") });
  if (l.canArchive && !l.archived) menu.push({ label: "Archive…", onClick: () => ask("archive"), danger: true });
  if (l.canDelete) menu.push({ label: "Delete…", onClick: () => ask("delete"), danger: true });

  const buttons =
    l.canArchive && l.archived && l.restorable ? (
      <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => void run("restore")} disabled={busy}>
        {busy ? "Restoring…" : "Restore"}
      </button>
    ) : null;

  const sentence =
    confirm === "delete"
      ? `Delete ${profile.name}'s record for good? This can't be undone.`
      : l.hasLogin
        ? `Archive ${profile.name}? Their Foundry access stops now. You can restore them for 30 days. Their Google account is separate.`
        : `Archive ${profile.name}? They leave every list and can be restored any time.`;

  const dialogs = (
    <>
      <Modal open={confirm === "merge"} onClose={() => ask(null)} title="SAME PERSON AS…" panelClassName="w-full max-w-lg">
        <div className="p-5">
          <MergePanel profile={profile} basePath={basePath} onCancel={() => ask(null)} />
        </div>
      </Modal>
      <Modal
        open={confirm === "archive" || confirm === "delete"}
        onClose={() => ask(null)}
        title={confirm === "delete" ? "DELETE RECORD" : "ARCHIVE"}
        panelClassName="w-full max-w-md"
      >
        <div className="space-y-4 p-5">
          <p className="text-[14px] leading-6 text-[var(--text-2)]">{sentence}</p>
          {error ? (
            <p role="alert" className="text-[13px] text-[var(--danger-500)]">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => ask(null)} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="app-button app-button-danger app-button-sm" onClick={() => void run(confirm === "delete" ? "delete" : "archive")} disabled={busy}>
              {busy ? "Working…" : confirm === "delete" ? "Delete" : "Archive"}
            </button>
          </div>
        </div>
      </Modal>
      {error && !confirm ? (
        <p role="alert" className="text-[13px] text-[var(--danger-500)]">
          {error}
        </p>
      ) : null}
    </>
  );
  return { menu, buttons, dialogs };
}

/** The banner on Staff, with the record's own actions (Me has none: you don't archive yourself). */
function StaffBanner({
  profile,
  displayName,
  self,
  basePath,
  editing,
  onEditing,
  gapsBelow,
}: {
  profile: StaffProfile;
  displayName: string;
  self: boolean;
  basePath: string;
  editing: ProfileEditTarget | null;
  onEditing: (target: ProfileEditTarget | null) => void;
  gapsBelow: boolean;
}) {
  const actions = usePersonActions(profile, basePath);
  return (
    <>
      <ProfileBanner profile={profile} displayName={displayName} self={self} actions={actions.buttons} extraMenu={actions.menu} editing={editing} onEditing={onEditing} gapsBelow={gapsBelow} />
      {actions.dialogs}
    </>
  );
}

/**
 * "Same person as…": fold another record into this one (src/lib/staff-merge.ts). For a
 * person who ended up with two records, typically an old developer card with no email and
 * the record made for their login. The server keeps the older record and moves everything.
 */
function MergePanel({ profile, basePath, onCancel }: { profile: StaffProfile; basePath: string; onCancel: () => void }) {
  const router = useRouter();
  const roster = useStaffRoster();
  const merge = useMergeStaffRecords();
  const [otherId, setOtherId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const others = (roster.data?.people ?? [])
    .filter((p): p is StaffPerson & { recordId: string } => Boolean(p.recordId) && p.recordId !== profile.recordId)
    .sort((a, b) => a.name.localeCompare(b.name));

  const run = async () => {
    setError(null);
    try {
      const { keptId } = await merge.mutateAsync({ recordId: profile.recordId, otherRecordId: otherId });
      onCancel();
      if (keptId !== profile.recordId) router.replace(`${basePath}/${keptId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    }
  };

  return (
    <div className="flex w-full flex-col items-stretch gap-2" data-merge-panel>
      <label htmlFor="merge-other" className="text-[13px] text-[var(--text-2)]">
        Which record is also {profile.name}?
      </label>
      <select
        id="merge-other"
        className="app-select app-select-compact w-full"
        value={otherId}
        onChange={(e) => setOtherId(e.target.value)}
        disabled={merge.isPending}
      >
        <option value="">Choose a person</option>
        {others.map((p) => (
          <option key={p.recordId} value={p.recordId}>
            {p.name}
            {p.memberId ? "" : " (no login)"}
            {p.email ? ` · ${p.email}` : ""}
          </option>
        ))}
      </select>
      <p className="text-[12px] text-[var(--text-3)]">
        They become one record. Placements, notes, documents and developer history all move across, and anything
        filled in on either is kept. This can&apos;t be undone.
      </p>
      {error ? (
        <p role="alert" className="text-[13px] text-[var(--danger-500)]">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" className="app-button app-button-secondary app-button-sm" onClick={onCancel} disabled={merge.isPending}>
          Cancel
        </button>
        <button type="button" className="app-button app-button-primary app-button-sm" onClick={() => void run()} disabled={!otherId || merge.isPending}>
          {merge.isPending ? "Merging…" : "Merge"}
        </button>
      </div>
    </div>
  );
}

// ── Activity and time off ───────────────────────────────────────────────────────

/** Both cards below read the same request: until it lands, say so, and say when it hasn't. */
function NotLoaded({ failed }: { failed: boolean }) {
  return failed ? (
    <p role="alert" className="text-[13px] text-[var(--danger-500)]">Couldn&apos;t load this. Refresh the page to try again.</p>
  ) : (
    <p className="text-[13px] text-[var(--text-3)]">Loading…</p>
  );
}

/** Tasks they completed per day (EasyUI's Activity Heatmap), and every client they've been placed on. */
function ActivityCard({ activity, failed, hasLogin, number }: { activity: StaffActivity | undefined; failed: boolean; hasLogin: boolean; number: string }) {
  return (
    <WidgetCard number={number} name="Activity" status={activity && hasLogin ? `${activity.completedTotal} tasks in 26 weeks` : undefined} statusTone="muted">
      {!activity ? (
        <NotLoaded failed={failed} />
      ) : (
        <div className="space-y-5">
          {hasLogin ? (
            <ActivityHeatmap
              data={activity.completedByDay}
              weeks={26}
              weekStart={1}
              unit="tasks completed"
              ariaLabel={`Tasks completed per day: ${activity.completedTotal} in the last 26 weeks.`}
            />
          ) : (
            <p className="text-[13px] text-[var(--text-3)]">They don&apos;t sign in, so there&apos;s no task activity.</p>
          )}
          <div>
            <p className="widget-data-label text-[var(--text-4)]">Placements</p>
            {activity.placements.length ? (
              <ul className="mt-2 divide-y divide-[var(--border-3)]">
                {activity.placements.map((pl, i) => (
                  <li key={`${pl.clientName}:${pl.startDate}:${i}`} className="py-2 text-[13px]">
                    <div className="flex items-baseline justify-between gap-3">
                      <span
                        className="min-w-0 truncate text-[var(--text-1)]"
                        title={[pl.clientName, pl.projectName].filter(Boolean).join(" · ")}
                      >
                        {pl.clientName}
                        {pl.projectName && pl.projectName !== pl.clientName ? <span className="text-[var(--text-3)]"> · {pl.projectName}</span> : null}
                        {pl.allocationPercent < 100 ? <span className="text-[var(--text-3)]"> · {pl.allocationPercent}%</span> : null}
                      </span>
                      <span className="shrink-0 font-mono text-[12px] text-[var(--text-3)]">
                        {formatDate(pl.startDate)} – {pl.endDate ? formatDate(pl.endDate) : "now"}
                      </span>
                    </div>
                    {pl.notes ? <p className="mt-0.5 text-[12px] text-[var(--text-3)]">{pl.notes}</p> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[13px] text-[var(--text-3)]">None yet.</p>
            )}
          </div>
        </div>
      )}
    </WidgetCard>
  );
}

/**
 * Leave in the next 90 days and, for the person, HR and approvers, this holiday year's
 * allowance. The year runs from their start date when they have one. Whoever handles their
 * leave can change their days here (`allowance.canEdit`, decided on the server).
 */
function TimeOffCard({ activity, failed, number }: { activity: StaffActivity | undefined; failed: boolean; number: string }) {
  const a = activity?.allowance;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const save = useSetLeaveAllowance();
  const parsed = draft.trim() === "" ? null : Number(draft);
  const valid = parsed === null || (Number.isInteger(parsed) && parsed >= 0 && parsed <= 366);

  function start() {
    if (!a) return;
    setDraft(a.isDefaultAllowance ? "" : String(a.allocated));
    setEditing(true);
  }
  function submit() {
    if (!a || !valid) return;
    save.mutate({ userId: a.userId, days: parsed }, { onSuccess: () => setEditing(false) });
  }

  return (
    <WidgetCard
      number={number}
      name="Time off"
      status="Next 90 days"
      statusTone="muted"
      action={a?.canEdit && !editing ? <HeaderAction onClick={start} label="Edit holiday allowance">Edit allowance</HeaderAction> : undefined}
    >
      {!activity ? (
        <NotLoaded failed={failed} />
      ) : (
        <div className="space-y-4">
          {a ? (
            <div className="space-y-2">
              {editing ? (
                <form
                  className="flex flex-wrap items-end gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    submit();
                  }}
                >
                  <label className="min-w-[160px] flex-1">
                    <span className="widget-data-label text-[var(--text-4)]">Days per holiday year</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={366}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="Workspace default"
                      className="app-input mt-1 text-[16px] sm:text-sm"
                      aria-invalid={!valid}
                    />
                  </label>
                  <div className="flex gap-2">
                    <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setEditing(false)} disabled={save.isPending}>
                      Cancel
                    </button>
                    <button type="submit" className="app-button app-button-primary app-button-sm" disabled={!valid || save.isPending}>
                      {save.isPending ? "Saving…" : "Save"}
                    </button>
                  </div>
                  <p className="w-full text-[12px] text-[var(--text-3)]">
                    {valid ? "Leave blank to use the workspace default." : "Enter a whole number of days, 0 to 366."}
                  </p>
                  {save.isError ? (
                    <p role="alert" className="w-full text-[12px] text-[var(--danger-500)]">
                      {save.error instanceof Error ? save.error.message : "Could not save"}
                    </p>
                  ) : null}
                </form>
              ) : (
                <dl className="grid grid-cols-3 gap-4">
                  <Field label="Allowance">
                    {a.allocated} days
                    {a.isDefaultAllowance ? <span className="text-[var(--text-3)]"> · default</span> : null}
                  </Field>
                  <Field label="Used">{a.used}{a.pending ? <span className="text-[var(--text-3)]"> +{a.pending} pending</span> : null}</Field>
                  <Field label="Left">{a.remaining}</Field>
                </dl>
              )}
              {a.periodStart ? (
                <p className="font-mono text-[11px] text-[var(--text-3)]">
                  Holiday year {formatLeaveYear({ start: a.periodStart, end: a.periodEnd })}
                  {a.fromStartDate ? " · from start date" : " · no start date, so January to December"}
                </p>
              ) : null}
            </div>
          ) : null}
          {activity.upcomingLeave.length ? (
            <ul className="divide-y divide-[var(--border-3)]">
              {activity.upcomingLeave.map((l) => (
                <li key={`${l.start}:${l.end}`} className="flex items-baseline justify-between gap-3 py-2 text-[13px]">
                  <span className="text-[var(--text-1)]">
                    {l.label}
                    {l.pending ? <span className="text-[var(--text-3)]"> · waiting for approval</span> : null}
                  </span>
                  <span className="shrink-0 font-mono text-[12px] text-[var(--text-3)]">
                    {l.start === l.end ? formatDate(l.start) : `${formatDate(l.start)} – ${formatDate(l.end)}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-[var(--text-3)]">Nothing booked.</p>
          )}
        </div>
      )}
    </WidgetCard>
  );
}

// ── The page ────────────────────────────────────────────────────────────────────

/**
 * `mode="me"` is the same record opened by its owner from Backstage → Me: no way back to
 * People and no archive or delete, but every card works exactly as it does on Staff.
 */
export function StaffProfileView({
  recordId,
  basePath = "/app/staff",
  mode = "staff",
}: {
  recordId: string;
  basePath?: string;
  mode?: "staff" | "me";
}) {
  const profile = useStaffProfile(recordId);
  const activity = useStaffActivity(recordId);
  const roster = useStaffRoster();
  // The business's own name for their role (§391), as on People and the org chart.
  const { labelFor } = useWorkspaceRoles();
  const [editingDirectory, setEditingDirectory] = useState(false);
  const [editing, setEditing] = useProfileEditing({ fromLink: mode === "me" });
  const [tab, setTab] = useState<"profile" | "details" | null>(null);
  // Your own page, or one you may edit: the same rule, and the same cached read, as the banner's.
  const loaded = profile.data;
  const isSelf = mode === "me" || loaded?.relation === "self";
  const page = usePublicProfile(isSelf ? null : recordId, {
    enabled: Boolean(loaded) && (isSelf || Boolean(loaded?.canEditPublicProfile && loaded.memberId)),
  }).data?.page;

  if (profile.isPending) return <p className="text-sm text-[var(--text-3)]">Loading…</p>;
  if (profile.isError || !profile.data) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          {profile.error instanceof Error ? profile.error.message : "Could not load this person"}
        </p>
        <Link href={basePath} className="app-button app-button-secondary app-button-sm">
          Back to People
        </Link>
      </div>
    );
  }

  const p = profile.data;
  const displayName = p.preferredName || p.name;
  const type = isEmploymentType(p.employmentType) ? EMPLOYMENT_TYPE_LABEL[p.employmentType] : null;
  const rosterPerson: StaffPerson | undefined = roster.data?.people.find((x) => x.recordId === p.recordId);

  // Cards are numbered in the order they're listed below, after the ones this viewer can't see
  // are dropped, so the numbers always run 01, 02, 03 with no holes.
  const dev = activity.data?.developer ?? null;
  // One page per developer: their Code side (and notes) sits here, on Staff. Not in Me, where
  // a developer reads their own HR record; the Code side is the team's view of them.
  const showDeveloper = mode === "staff" && p.isDeveloper;
  const overview = (num: string) => (
    <WidgetCard
      number={num}
      name="Overview"
      status={p.role ? labelFor(p.role, p.customRole) : "No login"}
      statusTone={p.role ? "info" : "muted"}
      action={
        p.access.editDirectory && rosterPerson && !editingDirectory ? (
          <HeaderAction onClick={() => setEditingDirectory(true)} label="Edit overview">
            Edit
          </HeaderAction>
        ) : undefined
      }
    >
      {editingDirectory && rosterPerson ? (
        <DetailsDialog inline person={rosterPerson} people={roster.data?.people ?? []} onClose={() => setEditingDirectory(false)} />
      ) : (
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {p.preferredName && p.preferredName !== p.name ? <Field label="Legal name">{p.name}</Field> : null}
        <Field label="Email">{p.email ?? "—"}</Field>
        <Field label="Type">{type ?? "—"}</Field>
        <Field label="Developer">{p.isDeveloper ? "Yes" : "No"}</Field>
        <Field label="Started">{formatDate(p.startDate)}</Field>
        <Field label="Manager">
          {p.managerRecordId && p.managerName ? (
            <Link href={`${basePath}/${p.managerRecordId}`} className="hover:text-[var(--brand-600)] hover:underline">
              {p.managerName}
            </Link>
          ) : (
            "—"
          )}
        </Field>
        <Field label="Clients" className="sm:col-span-2">
          {p.currentClients.length ? p.currentClients.map((c) => c.name).join(", ") : "—"}
        </Field>
        {/* In Me a developer's own card shows these, so they aren't repeated here. */}
        {dev && !showDeveloper && !(mode === "me" && p.isDeveloper) ? (
          <>
            <Field label="GitHub">
              <a href={`https://github.com/${dev.githubHandle}`} target="_blank" rel="noreferrer noopener" className="hover:text-[var(--brand-600)] hover:underline">
                {dev.githubHandle}
              </a>
            </Field>
            <Field label="Stack">{[dev.primaryStack, ...dev.techStacks.filter((t) => t !== dev.primaryStack)].filter(Boolean).slice(0, 4).join(", ") || "—"}</Field>
          </>
        ) : null}
      </dl>
      )}
    </WidgetCard>
  );
  // Your own profile is the one place you manage yourself (Me and your page on Staff are the
  // same view). Your photo, name, password and public page are all reached from the banner.
  const self = isSelf;
  // You open on your profile, as a visitor sees it. Someone running the team opens on the record.
  const shown = page ? (tab ?? (self ? "profile" : "details")) : "details";
  const developer = (num: string) => showDeveloper ? <DeveloperCard recordId={p.recordId} number={num} /> : null;
  // In Me, a developer fills in what only they know (handle, stack, links).
  // Your own achievements, on your own page only: they're never shown to anyone else.
  // Neither is shown on an Admin's or Super Admin's profile (§401): achievements and task
  // activity measure delivery work, which isn't what those roles are there to do.
  const runsTheBusiness = p.role === "ADMIN" || p.role === "SUPER_ADMIN";
  const achievements = (num: string) => (self && !runsTheBusiness ? <AchievementsCard number={num} /> : null);
  const myDeveloper = (num: string) => mode === "me" && p.isDeveloper ? <MyDeveloperCard number={num} /> : null;
  const employment = (num: string) => p.employment ? <EmploymentCard key={JSON.stringify(p.employment)} profile={p} number={num} /> : null;
  const timeOff = (num: string) => p.lifecycle.hasLogin ? <TimeOffCard activity={activity.data} failed={activity.isError} number={num} /> : null;
  const notes = (num: string) => showDeveloper ? <DeveloperNotesCard recordId={p.recordId} number={num} /> : null;
  const activityCard = (num: string) =>
    runsTheBusiness ? null : <ActivityCard activity={activity.data} failed={activity.isError} hasLogin={p.lifecycle.hasLogin} number={num} />;
  // Documents are personal: the person, their manager (only what's shared with them) and HR.
  const documents = (num: string) => p.access.employment ? <DocumentsCard recordId={p.recordId} number={num} /> : null;
  const personal = (num: string) => p.access.sensitive ? <PersonalCard profile={p} number={num} /> : null;
  const accessLog = (num: string) => p.access.accessLog ? <AccessLogCard recordId={p.recordId} number={num} /> : null;

  const cards = (
    [
      ["overview", overview],
      ["achievements", achievements],
      ["activity", activityCard],
      ["developer", developer],
      ["my-developer", myDeveloper],
      ["documents", documents],
      ["employment", employment],
      ["personal", personal],
      ["time-off", timeOff],
      ["notes", notes],
      ["access-log", accessLog],
    ] as const
  ).filter(([, render]) => render("00") !== null) as unknown as [string, (num: string) => React.ReactNode][];

  return (
    <div className="space-y-5">
      {mode === "staff" ? (
        <Link href={basePath} className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-3)] hover:text-[var(--text-1)]">
          <ArrowLeftIcon aria-hidden className="h-4 w-4" />
          People
        </Link>
      ) : null}

      {mode === "staff" ? (
        <StaffBanner profile={p} displayName={displayName} self={self} basePath={basePath} editing={editing} onEditing={setEditing} gapsBelow={shown === "profile"} />
      ) : (
        <ProfileBanner profile={p} displayName={displayName} self={self} editing={editing} onEditing={setEditing} gapsBelow={shown === "profile"} />
      )}

      {p.lifecycle.archived ? (
        <p className="rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2 text-[13px] text-[var(--text-2)]">
          Archived{p.lifecycle.archivedAt ? ` on ${formatDate(p.lifecycle.archivedAt.slice(0, 10))}` : ""}.{" "}
          {p.lifecycle.restorable
            ? p.lifecycle.hasLogin
              ? "They have no access to Foundry and can be restored for 30 days from then."
              : "They can be restored any time."
            : "Past the 30-day window: reinstate them from Settings → People & access."}
        </p>
      ) : null}

      {page ? (
        <div className={segmentedTabsClass} role="group" aria-label="Show">
          <button type="button" aria-pressed={shown === "profile"} className={segmentedTabClass(shown === "profile")} onClick={() => setTab("profile")}>
            Profile
          </button>
          <button type="button" aria-pressed={shown === "details"} className={segmentedTabClass(shown === "details")} onClick={() => setTab("details")}>
            Work details
          </button>
        </div>
      ) : null}

      {page && shown === "profile" ? <ProfilePageContent page={page} self={self} onEdit={setEditing} /> : null}

      {/* Hidden, not removed, behind the Profile tab: a half-filled form keeps what was typed.
          Each card goes in whichever column is shorter, so both columns end level for every
          viewer, whichever cards they can see. Listed in reading order. */}
      <div hidden={shown !== "details"}>
        <BalancedColumns>
          {cards.map(([key, render], i) => (
            <Fragment key={key}>{render(String(i + 1).padStart(2, "0"))}</Fragment>
          ))}
        </BalancedColumns>
      </div>
    </div>
  );
}
