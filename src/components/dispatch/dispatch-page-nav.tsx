"use client";

/**
 * The tabs along the top of Dispatch's page (§371), and a button that opens the assistant itself.
 * There is no full-page chat: Dispatch is the panel every page opens, so this page is where it is
 * set up, and "Ask Dispatch" opens the same panel the header button does.
 *
 * The tabs are links (each has its own URL, as they did in Settings), drawn as the Settings rail's
 * segmented control, which wraps rather than scrolls on a phone.
 */

import Link from "next/link";
import { DispatchIcon } from "@/components/dispatch/dispatch-icon";
import { Button } from "@/components/ui/button";
import { segmentedTabClass, segmentedTabsClass } from "@/components/ui/segmented-tabs";
import { useDispatchAvailable } from "@/hooks/use-dispatch";
import { openDispatch } from "@/lib/dispatch/open";
import { DISPATCH_TABS, type DispatchTab } from "@/lib/dispatch/page";

export function DispatchPageNav({ active }: { active: DispatchTab }) {
  const available = useDispatchAvailable();
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <nav aria-label="Dispatch" className={segmentedTabsClass}>
        {DISPATCH_TABS.map((tab) => (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={tab.id === active ? "page" : undefined}
            className={segmentedTabClass(tab.id === active)}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {available ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => openDispatch()}
          leadingIcon={<DispatchIcon aria-hidden className="h-4 w-4" />}
        >
          Ask Dispatch
        </Button>
      ) : null}
    </div>
  );
}
