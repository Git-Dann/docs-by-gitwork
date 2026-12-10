"use client";

/**
 * Settings → Developer: API keys, and where the API lives.
 *
 * It used to carry a hand-kept list of ~134 endpoints (a copy of /api-docs that drifted), a note
 * telling people to set `API_KEY` in Vercel (retired, and contradicted by workspace keys), and the
 * candidate bulk import, which is a Hiring task and now lives in Hiring as "Import CSV".
 */

import { useEffect, useState } from "react";
import { ArrowTopRightOnSquareIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { ApiKeysCard } from "@/components/settings/api-keys-card";
import { SettingsCard } from "@/components/settings/settings-card";

/** `apiKeyConfigured` is still passed by the settings page; nothing here needs it any more. */
export function DeveloperTab(props: { apiKeyConfigured?: boolean }) {
  void props;
  return (
    <div className="space-y-6">
      <ApiKeysCard />
      <BaseUrlSection />
    </div>
  );
}

function BaseUrlSection() {
  const toast = useToast();
  const [baseUrl, setBaseUrl] = useState("https://foundry.gitwork.co.uk");

  useEffect(() => {
    setBaseUrl(window.location.origin);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(baseUrl);
      toast.success("Base URL copied");
    } catch {
      toast.error("Couldn't copy", "Select the address and copy it by hand.");
    }
  }

  return (
    <SettingsCard
      title="Base URL"
      description="Every API path starts here."
      right={
        <a href="/api-docs" target="_blank" rel="noopener noreferrer" className="app-button app-button-secondary app-button-sm">
          API reference
          <ArrowTopRightOnSquareIcon className="h-4 w-4" aria-hidden="true" />
        </a>
      }
    >
      <div className="flex max-w-xl items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2 font-mono text-sm text-[var(--text-1)]" title={baseUrl}>
          {baseUrl}
        </code>
        <Button type="button" variant="secondary" size="sm" leadingIcon={<ClipboardDocumentIcon className="h-4 w-4" />} onClick={() => void copy()}>
          Copy
        </Button>
      </div>
    </SettingsCard>
  );
}
