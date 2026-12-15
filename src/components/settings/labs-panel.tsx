"use client";

import { useState } from "react";
import { ArrowsPointingOutIcon, ArrowTopRightOnSquareIcon, SparklesIcon } from "@heroicons/react/24/outline";

import { SettingsCard } from "@/components/settings/settings-card";
import { BadgeStudio } from "@/components/settings/labs/badge-studio";
import { MotionLibrary } from "@/components/settings/labs/motion-library";
import { Button } from "@/components/ui/button";
import { useAccount } from "@/hooks/use-account";

/**
 * Labs — the home for internal and experimental surfaces that are real enough to use
 * but are not products, so they should not take a top-level sidebar item or an /app
 * namespace of their own. Adding one? Put its entry point here, not in the sidebar.
 *
 * The rule this encodes: /app/<name> is for a main product. A feature of a product
 * gets an entry point inside that product (Study sits inside Pulse). An
 * experiment lives here, and so does Deck's scratch editor (decks that belong to a
 * client are made in Docs).
 *
 * An entry either opens a route in a new tab (`href`) or a surface in place
 * (`panel`). The badge studio is the second kind on purpose: `/app/settings/**`
 * sits in `UNGATED_APP_PREFIXES`, so giving it a route would make it reachable by
 * any signed-in member, while this section is Super-Admin-only.
 *
 * These are entry points, not routes — nothing is moved by listing it here, which
 * matters for /edge in particular: it hard-codes its own path in two duplicated
 * dark-mode regexes (theme-provider.tsx and the inline anti-flash script in
 * layout.tsx), so relocating it means editing both in the same commit or the board
 * flashes the wrong theme on first paint.
 *
 * Notes for builders (not shown on the page): Badge studio codes are FA-01 … PS-04
 * (docs/badges.md); motion is written up in docs/motion.md; Canvas is built from
 * Git-Dann/canvas; Provenance issuing needs the `provenance.issue` permission
 * (docs/provenance.md); Mission Control renders as the signed-in user.
 *
 * The Platform console (/app/platform, every business on Foundry) is listed here rather
 * than in the sidebar (§276), and only for platform admins: a workspace Super Admin who
 * isn't one doesn't see the row. Hiding it is tidiness, not the gate — the page itself
 * 404s anyone who isn't a platform admin, and every /api/platform route refuses them.
 */

interface LabEntry {
  name: string;
  /** Opens in a new tab. Mutually exclusive with `panel`. */
  href?: string;
  /** Opens in place, inside this section's gate. */
  panel?: "badges" | "motion";
  /** Runs a server action and then opens what it created. */
  action?: "block-gallery";
  blurb: string;
}

const GROUPS: { title: string; entries: LabEntry[]; platformAdminOnly?: boolean }[] = [
  {
    title: "Platform",
    platformAdminOnly: true,
    entries: [
      { name: "Platform console", href: "/app/platform", blurb: "Every business on Foundry, and what each one has." },
    ],
  },
  {
    title: "Create",
    entries: [
      { name: "Deck", href: "/deck", blurb: "The slide editor on its own. A client's deck belongs in Docs." },
      { name: "Canvas", href: "/canvas", blurb: "Generative artwork tools. Export SVG, PNG or text for posts and decks." },
      { name: "Brand guidelines", href: "/guidelines", blurb: "The Gitwork brand book: logo, type, colour, and where Foundry fits." },
    ],
  },
  {
    title: "Demos & boards",
    entries: [
      { name: "Demo builder", href: "/app/studio/demo", blurb: "Configure the white-labelled sales demos served at /demo." },
      { name: "Gitwork OS", href: "/demo/os", blurb: "A Mac in the browser that sells Gitwork. Public, with sample data only." },
      { name: "Mission Control", href: "/edge", blurb: "A full-screen board for the Corsair Xeneon Edge: client health and your day." },
    ],
  },
  {
    title: "Build tools",
    entries: [
      {
        name: "Block gallery",
        action: "block-gallery",
        blurb: "Makes one document with every block Docs can show, to check a design change. Replaces the last one.",
      },
      { name: "Badge studio", panel: "badges", blurb: "Foundry Approved marks and the Pulse score badge, with the code to add each one." },
      { name: "Motion library", panel: "motion", blurb: "Every shared animation, live: spinners, skeletons, entrances and toasts." },
      { name: "Costing", href: "/app/studio/costing", blurb: "Gitwork costing and quote calculator. Super Admin only." },
    ],
  },
  {
    title: "Experiments",
    entries: [
      { name: "Provenance", href: "/app/provenance", blurb: "Issue a signed, expiring certificate of what a Pulse scan found." },
    ],
  },
];

export function LabsPanel() {
  const [panel, setPanel] = useState<LabEntry["panel"] | null>(null);
  const isPlatformAdmin = Boolean(useAccount().data?.isPlatformAdmin);
  const groups = GROUPS.filter((group) => !group.platformAdminOnly || isPlatformAdmin);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function createBlockGallery() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/dev/seed-block-gallery", { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error ?? "Could not create the gallery.");

      // `apiOk(data)` returns the payload UNWRAPPED — there is no `{ data: … }` envelope.
      // This read `body.data.href` and threw "Cannot read properties of undefined" on every
      // click, because the gallery was built and the redirect was the only untested line.
      const href = typeof body?.href === "string" ? body.href : null;
      if (!href) throw new Error("The gallery was created but the server returned no link to it.");

      // It's made in Demo Co (§361). From anywhere else its link would 404, so say where it is.
      if (body?.elsewhere) {
        setNotice("Made in Demo Co. Switch to Demo Co from the business switcher to open it.");
        setBusy(false);
        return;
      }

      // Same tab: you asked for a document, so you get taken to it.
      window.location.href = href;
    } catch (cause) {
      // Surfaced, not swallowed — a silent no-op button is indistinguishable from a broken one.
      setError(cause instanceof Error ? cause.message : "Could not create the gallery.");
      setBusy(false);
    }
  }

  function control(entry: LabEntry) {
    if (entry.href) {
      return (
        <a
          href={entry.href}
          target="_blank"
          // noopener, NOT noreferrer: these are our own pages, and Deck's Back link reads the
          // referrer to return you here. Stripping it sent Back to Docs instead.
          rel="noopener"
          className="app-button app-button-secondary app-button-sm shrink-0 whitespace-nowrap"
        >
          Open
          <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
        </a>
      );
    }
    if (entry.action) {
      return (
        <Button
          type="button"
          variant="secondary"
          loading={busy}
          onClick={() => void createBlockGallery()}
          trailingIcon={busy ? undefined : <SparklesIcon className="h-3.5 w-3.5" />}
          className="whitespace-nowrap"
        >
          {busy ? "Creating…" : "Create"}
        </Button>
      );
    }
    return (
      <Button
        type="button"
        variant="secondary"
        onClick={() => setPanel(entry.panel ?? null)}
        // Deliberately NOT the external-link arrow the href entries use: this one opens in place.
        trailingIcon={<ArrowsPointingOutIcon className="h-3.5 w-3.5" />}
        className="whitespace-nowrap"
      >
        Open
      </Button>
    );
  }

  return (
    <div className="space-y-8">
      {groups.map((group) => (
        <SettingsCard key={group.title} title={group.title}>
          <ul className="divide-y divide-[var(--border-2)]">
            {group.entries.map((entry) => (
              <li key={entry.href ?? entry.panel ?? entry.action} className="py-3 first:pt-0">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[var(--text-1)]">{entry.name}</h3>
                    <p className="mt-0.5 text-sm text-[var(--text-3)]">{entry.blurb}</p>
                  </div>
                  {control(entry)}
                </div>
                {entry.action && error ? <p className="mt-2 text-sm text-[var(--danger-500)]">{error}</p> : null}
                {entry.action && notice ? <p className="mt-2 text-sm text-[var(--text-2)]">{notice}</p> : null}
              </li>
            ))}
          </ul>
        </SettingsCard>
      ))}

      <BadgeStudio open={panel === "badges"} onClose={() => setPanel(null)} />
      <MotionLibrary open={panel === "motion"} onClose={() => setPanel(null)} />
    </div>
  );
}
