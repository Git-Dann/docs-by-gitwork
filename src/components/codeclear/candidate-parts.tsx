"use client";

/**
 * The parts of a developer's page that the Hiring review (`codeclear-candidate-profile.tsx`)
 * and the Staff profile's Developer card share: the hero readouts, the edit-dev dialog and the
 * notes. One copy each, so the two pages can't drift (docs/hr-platform.md, "One page per
 * developer").
 */

import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { CandidateProfileForm, type CandidateProfileValue } from "@/components/codeclear/candidate-profile-form";
import { useAddCodeClearCandidateNote, useUpdateCodeClearCandidate } from "@/hooks/use-codeclear";
import { usePermissions } from "@/hooks/use-permissions";
import { useToast } from "@/components/ui/toast";
import { cn, formatDate } from "@/lib/format";
import { isCurrentPlacement } from "@/lib/staff";
import type { CandidateAvailability, CodeClearCandidateDetail } from "@/types/codeclear";

/** Where a placement is in time. Ended is the one rule People and the lists use (`isCurrentPlacement`). */
export function placementState(p: { startDate: string; endDate: string | null }): { isPast: boolean; isUpcoming: boolean } {
  const isPast = !isCurrentPlacement(p.endDate);
  return { isPast, isUpcoming: !isPast && new Date(p.startDate).getTime() > Date.now() };
}

export function AvailabilityBadge({ availability }: { availability: CandidateAvailability | null }) {
  if (!availability) return null;
  const label = availability === "AVAILABLE" ? "Available" : availability === "ENGAGED" ? "Engaged" : "Unavailable";
  const tone =
    availability === "AVAILABLE"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : availability === "ENGAGED"
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : "border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-3)]";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em]",
        tone,
      )}
    >
      {label}
    </span>
  );
}

export function ExternalLinks({
  linkedinUrl,
  cvUrl,
  portfolioUrl,
}: {
  linkedinUrl: string | null;
  cvUrl: string | null;
  portfolioUrl: string | null;
}) {
  const links = [
    linkedinUrl ? { href: linkedinUrl, label: "LinkedIn" } : null,
    cvUrl ? { href: cvUrl, label: "CV" } : null,
    portfolioUrl ? { href: portfolioUrl, label: "Portfolio" } : null,
  ].filter((entry): entry is { href: string; label: string } => entry !== null);
  if (links.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {links.map((link) => (
        <a
          key={link.label}
          href={link.href}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-2)] bg-white px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-3)] transition hover:border-[var(--brand-400)] hover:text-[var(--brand-700)]"
        >
          {link.label}
          <ArrowTopRightOnSquareIcon className="h-3 w-3" />
        </a>
      ))}
    </div>
  );
}

/**
 * The edit form's starting values. The monthly rate is the linked rate-card figure first (it is
 * the source of truth; `monthlyRate` itself falls back to the legacy Candidate.hourlyRate), so
 * Save never writes a stale legacy figure over the rate card (§430).
 */
export function candidateToForm(candidate: CodeClearCandidateDetail): CandidateProfileValue {
  return {
    name: candidate.name,
    githubHandle: candidate.githubHandle,
    email: candidate.email ?? "",
    primaryStack: candidate.primaryStack,
    techStacks: candidate.techStacks.length ? candidate.techStacks : [candidate.primaryStack],
    location: candidate.location ?? "",
    bio: candidate.bio ?? "",
    wikiBio: candidate.wikiBio ?? "",
    linkedinUrl: candidate.linkedinUrl ?? "",
    cvUrl: candidate.cvUrl ?? "",
    portfolioUrl: candidate.portfolioUrl ?? "",
    yearsExperience: candidate.yearsExperience != null ? String(candidate.yearsExperience) : "",
    hourlyRate:
      candidate.monthlyRate != null ? String(candidate.monthlyRate) : candidate.hourlyRate != null ? String(candidate.hourlyRate) : "",
    currency: candidate.monthlyRateCurrency ?? candidate.currency ?? "USD",
    timezone: candidate.timezone ?? "",
    availability: candidate.availability ?? "",
    origin: candidate.origin,
    // Clients are managed by the current-client picker, not this form.
    clientIds: [],
  };
}

/**
 * The rate, only when it was changed. Someone who can't see rates never had it in the form, and
 * someone on Off Bench has theirs hidden, so an untouched box must send nothing, not a blank
 * (§430). Emptying it also lets go of the rate card entry: that is where the figure is read from,
 * so leaving the link brought the old rate straight back.
 */
function ratePatch(form: CandidateProfileValue, before: CandidateProfileValue, includeRates: boolean) {
  if (!includeRates || (form.hourlyRate === before.hourlyRate && form.currency === before.currency)) return {};
  if (form.hourlyRate === "") return before.hourlyRate === "" ? {} : { hourlyRate: null, rateCardPersonId: null };
  return { hourlyRate: Number(form.hourlyRate), currency: form.currency || null };
}

/**
 * What Save sends. Blanks become null; the stack list is never empty. A blank GitHub handle
 * or main stack is left out, not cleared: a developer may not have them yet (they add them
 * in Backstage → Me), and that mustn't stop anyone saving the rest, such as their rate.
 */
export function formToCandidatePatch(
  form: CandidateProfileValue,
  before: CandidateProfileValue,
  opts: { includeRates: boolean } = { includeRates: true },
) {
  const handle = form.githubHandle.trim();
  const stack = form.primaryStack.trim();
  const stacks = form.techStacks.length ? form.techStacks : stack ? [stack] : [];
  return {
    name: form.name,
    ...(handle ? { githubHandle: handle } : {}),
    email: form.email || null,
    ...(stack ? { primaryStack: stack } : {}),
    ...(stacks.length ? { techStacks: stacks } : {}),
    location: form.location || null,
    bio: form.bio || null,
    wikiBio: form.wikiBio || null,
    linkedinUrl: form.linkedinUrl || null,
    cvUrl: form.cvUrl || null,
    portfolioUrl: form.portfolioUrl || null,
    yearsExperience: form.yearsExperience !== "" ? Number(form.yearsExperience) : null,
    ...ratePatch(form, before, opts.includeRates),
    timezone: form.timezone || null,
    availability: form.availability || null,
  };
}

/** The edit-dev dialog. Mounted only while open, so it always starts from the saved values. */
export function EditDevModal({ candidate, onClose }: { candidate: CodeClearCandidateDetail; onClose: () => void }) {
  const update = useUpdateCodeClearCandidate(candidate.id);
  const { canViewRates } = usePermissions();
  const [before] = useState<CandidateProfileValue>(() => candidateToForm(candidate));
  const [form, setForm] = useState(before);
  return (
    <Modal open onClose={onClose} title="01 // EDIT DEV" panelClassName="app-dialog-fixed w-full max-w-2xl">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <p className="mb-4 text-sm text-[var(--text-4)]">Editing {candidate.name}. Changes apply immediately on Save.</p>
        <CandidateProfileForm value={form} onChange={setForm} />
        {update.error ? (
          <p role="alert" className="mt-3 text-[13px] text-[var(--danger-500)]">
            {update.error instanceof Error ? update.error.message : "Could not save"}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-2)] px-6 py-4">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() =>
            update.mutate(formToCandidatePatch(form, before, { includeRates: canViewRates }), { onSuccess: onClose })
          }
          loading={update.isPending}
          disabled={!form.name.trim()}
        >
          Save
        </Button>
      </div>
    </Modal>
  );
}

/** Notes about a developer: add one, read them newest first. */
export function CandidateNotes({ candidate }: { candidate: CodeClearCandidateDetail }) {
  const addNote = useAddCodeClearCandidateNote(candidate.id);
  const toast = useToast();
  const { canManageCode } = usePermissions();
  const [body, setBody] = useState("");
  const add = () => {
    if (!body.trim()) return;
    addNote.mutate(
      { body: body.trim() },
      {
        onSuccess: () => setBody(""),
        // What they typed stays in the box, so nothing is lost.
        onError: (error) => toast.error("Couldn't add the note", error instanceof Error ? error.message : undefined),
      },
    );
  };
  return (
    <div className="space-y-3">
      {canManageCode ? (
        <div className="flex items-start gap-2">
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder="Add a note about this dev…"
            aria-label="New note"
            className="app-input min-h-[64px] flex-1 resize-y text-sm"
            rows={2}
          />
          <Button type="button" variant="primary" size="sm" onClick={add} disabled={!body.trim() || addNote.isPending}>
            Add
          </Button>
        </div>
      ) : null}
      {candidate.notes.length ? (
        <ul className="space-y-2">
          {candidate.notes.map((note) => (
            <li key={note.id} className="rounded-[10px] border border-[var(--border-2)] bg-white px-4 py-3">
              <p className="text-sm leading-6 text-[var(--text-2)]">{note.body}</p>
              <p className="mt-2 font-mono text-[11px] text-[var(--text-4)]">
                {note.createdBy} · {formatDate(note.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-2 text-center text-sm text-[var(--text-4)]">No notes yet.</p>
      )}
    </div>
  );
}
