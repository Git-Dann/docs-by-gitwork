"use client";

/**
 * Who inside the workspace can see a document (§277): the small tag every card and row carries,
 * and the dialog that changes it. Not the public client link, which is Share in the editor.
 *
 * Three settings, in the words the tag uses:
 * - Only you: private to its owner (Admins and Super Admins can still open it);
 * - Shared with N: the owner plus the people named;
 * - Everyone: anyone in the workspace who can use Docs.
 */

import { GlobeAltIcon, LockClosedIcon, MagnifyingGlassIcon, UsersIcon } from "@heroicons/react/24/outline";
import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useDocumentAccess, useSetDocumentAccess } from "@/hooks/use-proposals";
import { visibilityLabel } from "@/lib/document-access";
import { cn } from "@/lib/format";
import type { DocumentAccess, DocumentVisibility } from "@/types/proposal";

export const VISIBILITY_ICON: Record<DocumentVisibility, ComponentType<{ className?: string }>> = {
  PRIVATE: LockClosedIcon,
  SHARED: UsersIcon,
  WORKSPACE: GlobeAltIcon,
};

/**
 * The tag: an icon and a few words. Plain text in `--text-3`, not a pill, so it sits under the
 * status badge without competing with it. When the viewer sees the document only because they are
 * an admin, the tooltip says so; the label already names whose it is ("Only Harry").
 */
export function VisibilityTag({
  doc,
  className,
}: {
  doc: { visibility?: DocumentVisibility; sharedWithCount?: number; access?: DocumentAccess; ownerName?: string | null };
  className?: string;
}) {
  const visibility = doc.visibility ?? "PRIVATE";
  const Icon = VISIBILITY_ICON[visibility];
  const label = visibilityLabel(doc);
  const tip =
    doc.access === "admin"
      ? `${label}. You can see it because you're an admin.`
      : visibility === "WORKSPACE"
        ? "Everyone in the workspace can see this"
        : visibility === "SHARED"
          ? `Its owner and ${doc.sharedWithCount ?? 0} ${doc.sharedWithCount === 1 ? "person" : "people"} can see this`
          : "Only its owner (and admins) can see this";
  return (
    <span title={tip} className={cn("inline-flex min-w-0 items-center gap-1 text-[12px] text-[var(--text-3)]", className)}>
      <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
      <span className="truncate">{label}</span>
    </span>
  );
}

const OPTIONS: Array<{ value: DocumentVisibility; title: string; body: string }> = [
  { value: "PRIVATE", title: "Only the owner", body: "Private. Admins can still open it." },
  { value: "SHARED", title: "Specific people", body: "The owner and the people you pick. They can edit it." },
  { value: "WORKSPACE", title: "Everyone", body: "Anyone in the workspace who uses Docs." },
];

export function DocumentAccessDialog({
  documentId,
  documentTitle,
  open,
  onClose,
}: {
  documentId: string;
  documentTitle?: string;
  open: boolean;
  onClose: () => void;
}) {
  const query = useDocumentAccess(open ? documentId : null);
  const save = useSetDocumentAccess(documentId);
  const access = query.data?.access;

  const [visibility, setVisibility] = useState<DocumentVisibility>("PRIVATE");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [filter, setFilter] = useState("");

  // Start from what is saved, each time the dialog opens on a loaded answer.
  useEffect(() => {
    if (!open || !access) return;
    setVisibility(access.visibility);
    setMemberIds(access.members.map((m) => m.userId));
    setFilter("");
    save.reset();
    // `save` is stable enough for this; including it would reset on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, access]);

  const people = useMemo(() => {
    const term = filter.trim().toLowerCase();
    const all = access?.people ?? [];
    return term ? all.filter((p) => p.name.toLowerCase().includes(term)) : all;
  }, [access?.people, filter]);

  const canManage = access?.canManage ?? false;
  const unchanged =
    !!access &&
    access.visibility === visibility &&
    (visibility !== "SHARED" ||
      [...access.members.map((m) => m.userId)].sort().join() === [...memberIds].sort().join());
  const needsPeople = visibility === "SHARED" && memberIds.length === 0;

  async function onSave() {
    await save.mutateAsync({ visibility, memberIds: visibility === "SHARED" ? memberIds : [] });
    onClose();
  }

  function toggle(userId: string) {
    setMemberIds((current) => (current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]));
  }

  return (
    <Modal open={open} onClose={onClose} title="WHO CAN SEE THIS" panelClassName="flex max-h-[calc(100vh-32px)] w-full max-w-lg flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        {documentTitle ? <p className="truncate text-sm font-medium text-[var(--text-1)]">{documentTitle}</p> : null}

        {query.isPending ? (
          <p className="text-sm text-[var(--text-4)]">Loading…</p>
        ) : query.error ? (
          <p className="text-sm text-[var(--danger-700)]">{(query.error as Error).message}</p>
        ) : access ? (
          <>
            <div className="flex items-center gap-2 text-[13px] text-[var(--text-3)]">
              <Avatar src={access.owner.avatarUrl} name={access.owner.name} size={20} />
              <span className="min-w-0 truncate">
                Owner: <span className="text-[var(--text-1)]">{access.owner.name}</span>
              </span>
            </div>

            <fieldset className="space-y-2" disabled={!canManage}>
              <legend className="sr-only">Visibility</legend>
              {OPTIONS.map((option) => {
                const Icon = VISIBILITY_ICON[option.value];
                const checked = visibility === option.value;
                return (
                  <label
                    key={option.value}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-[8px] border px-3 py-2.5 transition",
                      checked
                        ? "border-[var(--brand-300)] bg-[var(--surface-brand)]"
                        : "border-[var(--border-2)] hover:bg-[var(--surface-1)]",
                      !canManage && "cursor-default opacity-70",
                    )}
                  >
                    <input
                      type="radio"
                      name="document-visibility"
                      value={option.value}
                      checked={checked}
                      onChange={() => setVisibility(option.value)}
                      className="mt-1 h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--brand-700)]"
                    />
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-3)]" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-[var(--text-1)]">{option.title}</span>
                      <span className="block text-[12px] leading-5 text-[var(--text-3)]">{option.body}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>

            {visibility === "SHARED" ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="app-field-label">People</span>
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]">
                    {memberIds.length} picked
                  </span>
                </div>
                <label className="relative block">
                  <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
                  <input
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    placeholder="Find a person"
                    className="app-input pl-9"
                    disabled={!canManage}
                  />
                </label>
                <ul className="max-h-[240px] divide-y divide-[var(--border-3)] overflow-y-auto rounded-[8px] border border-[var(--border-2)]">
                  {people.length === 0 ? (
                    <li className="px-3 py-3 text-[13px] text-[var(--text-4)]">No one matches.</li>
                  ) : (
                    people.map((p) => (
                      <li key={p.userId}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-[var(--surface-1)]">
                          <input
                            type="checkbox"
                            className="app-checkbox"
                            checked={memberIds.includes(p.userId)}
                            onChange={() => toggle(p.userId)}
                            disabled={!canManage}
                          />
                          <Avatar src={p.avatarUrl} name={p.name} size={24} />
                          <span className="min-w-0 truncate text-sm text-[var(--text-1)]">{p.name}</span>
                        </label>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            ) : null}

            {!canManage ? (
              <p className="text-[12px] text-[var(--text-4)]">Only the owner or an admin can change this.</p>
            ) : null}
            {save.error ? (
              <p className="text-[13px] text-[var(--danger-700)]">{(save.error as Error).message}</p>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
        <Button type="button" variant="secondary" size="md" onClick={onClose}>
          {canManage ? "Cancel" : "Close"}
        </Button>
        {canManage ? (
          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={() => void onSave()}
            disabled={unchanged || needsPeople || save.isPending}
            title={needsPeople ? "Pick at least one person" : undefined}
          >
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        ) : null}
      </div>
    </Modal>
  );
}

/**
 * The editor's toolbar button (§277): what the document is set to, and the dialog behind it. It
 * loads the setting itself, since the editor's own copy of the document doesn't carry it.
 */
export function DocumentAccessButton({
  documentId,
  documentTitle,
  className,
}: {
  documentId: string;
  documentTitle?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { data } = useDocumentAccess(documentId);
  const access = data?.access;
  const visibility = access?.visibility ?? "PRIVATE";
  const Icon = VISIBILITY_ICON[visibility];
  const label = !access
    ? "Visibility"
    : visibility === "WORKSPACE"
      ? "Everyone"
      : visibility === "SHARED"
        ? `Shared with ${access.members.length}`
        : "Private";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Who can see this"
        aria-label={`Who can see this: ${label}`}
        className={className}
      >
        <Icon className="h-4 w-4" />
        <span className="hidden sm:inline">{label}</span>
      </button>
      <DocumentAccessDialog documentId={documentId} documentTitle={documentTitle} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
