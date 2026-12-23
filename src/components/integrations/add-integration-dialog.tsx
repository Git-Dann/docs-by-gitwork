"use client";

/**
 * Add an integration (CLAUDE.md §445): pick a tool, then either get the link the client opens to
 * connect it, an address for an automation to send to (§448), or, for the AI collector, a form
 * for what to read.
 */

import { useState } from "react";
import { ArrowLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { Button, buttonStyles } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { IntegrationDialog } from "@/components/integrations/integration-dialog";
import { ProviderMark } from "@/components/integrations/provider-mark";
import { useAddIntegration } from "@/hooks/use-integrations";
import { COLLECT_LIMITS, splitLinks } from "@/lib/integrations/collect";
import { providerInfo, isPush, type IntegrationProviderId } from "@/lib/integrations/providers";
import type { IntegrationProviderOption } from "@/types/integrations";

export function ConnectLink({ url, provider }: { url: string; provider: IntegrationProviderId }) {
  const { success } = useToast();
  const info = providerInfo(provider);
  return (
    <div className="space-y-3">
      <p className="text-[14px] leading-relaxed text-[var(--text-2)]">
        Send this link to the client. They {info.auth === "oauth" ? "approve access" : info.auth === "feed" ? "add the address" : "paste their key"} and pick their {info.scope}. It
        takes a couple of minutes, and the link works for 14 days.
      </p>
      <input readOnly value={url} className="app-input" aria-label="Connect link" onFocus={(e) => e.currentTarget.select()} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" size="sm" onClick={() => void navigator.clipboard?.writeText(url).then(() => success("Link copied"), () => undefined)}>
          Copy link
        </Button>
        <a href={url} target="_blank" rel="noreferrer" className={buttonStyles({ variant: "secondary", size: "sm" })}>
          Open it myself
        </a>
      </div>
    </div>
  );
}

const EXAMPLE = `{
  "id": "42",
  "title": "Rebuild the checkout page",
  "status": "In progress",
  "due": "2027-01-31",
  "release": "Version 2.1"
}`;

/** The address, shown once, and what to send to it. */
export function PushAddress({ url }: { url: string }) {
  const { success } = useToast();
  const copy = (text: string, what: string) => void navigator.clipboard?.writeText(text).then(() => success(`${what} copied`), () => undefined);
  return (
    <div className="space-y-4">
      <p className="text-[14px] leading-relaxed text-[var(--text-2)]">
        Paste this address into a webhook step in Zapier, Make or n8n, or call it from your own code. Anyone who has it can add to this board, so keep it private.
      </p>
      <div className="space-y-2">
        <input readOnly value={url} className="app-input" aria-label="Address to send to" onFocus={(e) => e.currentTarget.select()} data-push-address />
        <p className="app-field-hint">Copy it now. It isn&apos;t shown again, but you can make a new one.</p>
        <Button type="button" variant="primary" size="sm" onClick={() => copy(url, "Address")}>
          Copy address
        </Button>
      </div>
      <div>
        <p className="app-field-label mb-1.5">What to send</p>
        <pre className="overflow-x-auto rounded-[6px] border border-[var(--border-1)] bg-[var(--surface-1)] p-3 text-[12px] leading-relaxed text-[var(--text-2)]" style={{ fontFamily: "var(--font-mono)" }}>
          {EXAMPLE}
        </pre>
        <p className="app-field-hint mt-1.5">
          As a POST, in JSON or as a form. Only a title is needed. Add the item&apos;s own id and sending it again updates the same card, with just what changed. You can also send description, priority and url, or a
          list of items.
        </p>
      </div>
    </div>
  );
}

/** Named before it's made, so two of them can be told apart and looking doesn't leave one behind. */
function PushForm({ pending, onSubmit }: { pending: boolean; onSubmit: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        // As in CollectorForm: the Edit client form underneath mustn't hear this.
        e.stopPropagation();
        if (name.trim()) onSubmit(name.trim());
      }}
    >
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <p className="text-[14px] leading-relaxed text-[var(--text-2)]">
          You get an address to paste into Zapier, Make, n8n or your own code. Whatever is sent to it lands on this client&apos;s board.
        </p>
        <label className="block">
          <span className="app-field-label mb-1.5">Where the work comes from</span>
          <input className="app-input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Basecamp, through Zapier" autoFocus />
          <span className="app-field-hint mt-1 block">So you can tell it from the others.</span>
        </label>
      </div>
      <div className="flex shrink-0 justify-end border-t border-[var(--border-1)] px-5 py-3">
        <Button type="submit" variant="primary" size="sm" loading={pending} disabled={!name.trim()}>
          Make the address
        </Button>
      </div>
    </form>
  );
}

function CollectorForm({ pending, onSubmit }: { pending: boolean; onSubmit: (v: { name?: string; links: string[]; text?: string; brief?: string }) => void }) {
  const [name, setName] = useState("");
  const [links, setLinks] = useState("");
  const [text, setText] = useState("");
  const [brief, setBrief] = useState("");
  const list = splitLinks(links);
  const problem =
    list.length > COLLECT_LIMITS.links
      ? `That's ${list.length} links. Up to ${COLLECT_LIMITS.links} at a time.`
      : text.length > COLLECT_LIMITS.text
        ? `That's ${text.length.toLocaleString("en-GB")} characters. Up to ${COLLECT_LIMITS.text.toLocaleString("en-GB")}.`
        : null;
  const empty = !list.length && !text.trim();
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        // The Edit client dialog underneath is a form too, and React would pass this on to it.
        e.stopPropagation();
        if (empty || problem) return;
        onSubmit({ name: name.trim() || undefined, links: list, text: text.trim() || undefined, brief: brief.trim() || undefined });
      }}
    >
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <p className="text-[14px] leading-relaxed text-[var(--text-2)]">
          The AI reads what you give it and brings back the pieces of work it finds. You check each one before anything goes on the board.
        </p>
        <label className="block">
          <span className="app-field-label mb-1.5">Links to read</span>
          <textarea className="app-textarea !min-h-[72px]" rows={2} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://example.com/roadmap" autoFocus />
          <span className="app-field-hint mt-1 block">One a line, up to {COLLECT_LIMITS.links}. Public pages, PDFs and Office files; nothing behind a sign-in.</span>
        </label>
        <label className="block">
          <span className="app-field-label mb-1.5">Or paste some text</span>
          <textarea className="app-textarea" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="An email, meeting notes, a brief…" />
        </label>
        <label className="block">
          <span className="app-field-label mb-1.5">
            What to look for <span className="font-normal text-[var(--text-4)]">(optional)</span>
          </span>
          <input className="app-input" value={brief} maxLength={COLLECT_LIMITS.brief} onChange={(e) => setBrief(e.target.value)} placeholder="Only the changes to checkout" />
        </label>
        <label className="block">
          <span className="app-field-label mb-1.5">
            Name <span className="font-normal text-[var(--text-4)]">(optional)</span>
          </span>
          <input className="app-input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="January roadmap" />
        </label>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-[var(--border-1)] px-5 py-3">
        {problem ? (
          <p role="alert" className="mr-auto text-[13px] text-[var(--danger-500)]">
            {problem}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="sm" loading={pending} disabled={empty || Boolean(problem)}>
          Start reading
        </Button>
      </div>
    </form>
  );
}

export function AddIntegrationDialog({
  slug,
  providers,
  relink = null,
  onClose,
  onCollector,
}: {
  slug: string;
  providers: IntegrationProviderOption[];
  /** Give a connection that's there a fresh link, rather than adding one. */
  relink?: { provider: IntegrationProviderId; url: string } | null;
  onClose: () => void;
  /** A collector was made: the card runs it. */
  onCollector: (id: string) => void;
}) {
  const add = useAddIntegration(slug);
  const { error } = useToast();
  const [picked, setPicked] = useState<IntegrationProviderId | null>(relink?.provider ?? null);
  const [url, setUrl] = useState<string | null>(relink?.url ?? null);
  const failed = (e: unknown) => error("Couldn't add it", e instanceof Error ? e.message : undefined);

  function pick(id: IntegrationProviderId) {
    if (id === "AI" || id === "PUSH") return setPicked(id);
    add.mutate(
      { provider: id },
      {
        onSuccess: (r) => {
          setPicked(id);
          setUrl(r.connectUrl);
        },
        onError: failed,
      },
    );
  }

  return (
    <IntegrationDialog title={picked ? `ADD ${(providerInfo(picked).offeredAs ?? providerInfo(picked).label).toUpperCase()}` : "ADD AN INTEGRATION"} onClose={onClose} panelClassName="app-dialog-fixed w-full max-w-[560px]">
      {picked && !relink ? (
        <div className="shrink-0 px-5 pt-3">
          <Button
            type="button"
            variant="tertiary"
            size="xs"
            className="-ml-2"
            leadingIcon={<ArrowLeftIcon className="h-3.5 w-3.5" />}
            onClick={() => {
              setPicked(null);
              setUrl(null);
            }}
          >
            All integrations
          </Button>
        </div>
      ) : null}
      {picked === "AI" ? (
        <CollectorForm
          pending={add.isPending}
          onSubmit={(v) =>
            add.mutate(
              { provider: "AI", ...v },
              {
                onSuccess: (r) => {
                  onClose();
                  onCollector(r.connection.id);
                },
                onError: failed,
              },
            )
          }
        />
      ) : picked === "PUSH" && !url ? (
        <PushForm pending={add.isPending} onSubmit={(name) => add.mutate({ provider: "PUSH", name }, { onSuccess: (r) => setUrl(r.connectUrl), onError: failed })} />
      ) : picked && url ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {isPush(picked) ? <PushAddress url={url} /> : <ConnectLink url={url} provider={picked} />}
        </div>
      ) : (
        <ul className="grid min-h-0 flex-1 auto-rows-max content-start overflow-y-auto sm:grid-cols-2" data-provider-list>
          {providers.map((p) => {
            const info = providerInfo(p.id);
            const making = add.isPending && add.variables?.provider === p.id;
            return (
              <li key={p.id} className="border-b border-[var(--border-1)] sm:odd:border-r">
                <button
                  type="button"
                  disabled={Boolean(p.unavailable) || add.isPending}
                  onClick={() => pick(p.id)}
                  className="flex h-full w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-[var(--surface-1)] focus-visible:bg-[var(--surface-1)] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
                >
                  <ProviderMark provider={p.id} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium text-[var(--text-1)]">{info.offeredAs ?? info.label}</span>
                    <span className="block text-[12px] text-[var(--text-3)]">{p.unavailable ?? (making ? "Making the link…" : info.blurb)}</span>
                  </span>
                  <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--text-4)]" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </IntegrationDialog>
  );
}
