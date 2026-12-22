"use client";

/**
 * "Get help" (CLAUDE.md §420): ask Foundry support a question. Opened from the profile menu and
 * from Settings → Privacy & data → Support. Never offered in Gitwork's own workspace.
 */

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { HELP_BODY_MAX, HELP_SUBJECT_MAX } from "@/lib/business-rules";
import { useHelpActions } from "@/hooks/use-business";

export function GetHelpDialog({ open, onClose, onSent }: { open: boolean; onClose: () => void; onSent?: (id: string) => void }) {
  const { ask } = useHelpActions();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sent, setSent] = useState(false);

  const close = () => {
    if (ask.isPending) return;
    setSubject("");
    setBody("");
    setSent(false);
    ask.reset();
    onClose();
  };

  return (
    <Modal open={open} onClose={close} title="Get help" panelClassName="w-full max-w-lg">
      <div className="space-y-4 p-5">
        {sent ? (
          <>
            <p className="text-sm text-[var(--text-1)]">Sent. Foundry support will reply by email, and you can follow it in Settings.</p>
            <div className="flex justify-end gap-2 border-t border-[var(--border-2)] pt-3">
              <Link href="/app/settings/support" className="app-button app-button-secondary app-button-md" onClick={close}>
                See your requests
              </Link>
              <Button type="button" variant="primary" onClick={close}>
                Done
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[13px] text-[var(--text-3)]">Tell us what&rsquo;s wrong or what you need. A person at Foundry reads every one.</p>
            <label className="block">
              <span className="widget-data-label mb-1.5 block">Subject</span>
              <input className="app-input w-full" maxLength={HELP_SUBJECT_MAX} value={subject} onChange={(e) => setSubject(e.target.value)} />
            </label>
            <label className="block">
              <span className="widget-data-label mb-1.5 block">What do you need?</span>
              <textarea className="app-input min-h-[140px] w-full py-2" maxLength={HELP_BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
            {ask.isError ? (
              <p role="alert" className="text-[13px] text-[var(--danger-500)]">{ask.error instanceof Error ? ask.error.message : "Could not send"}</p>
            ) : null}
            <div className="flex justify-end gap-2 border-t border-[var(--border-2)] pt-3">
              <Button type="button" variant="tertiary" onClick={close} disabled={ask.isPending}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={!subject.trim() || !body.trim()}
                loading={ask.isPending}
                onClick={() =>
                  ask.mutate(
                    { subject: subject.trim(), body: body.trim() },
                    {
                      onSuccess: (r) => {
                        setSent(true);
                        onSent?.(r.request.id);
                      },
                    },
                  )
                }
              >
                Send
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
