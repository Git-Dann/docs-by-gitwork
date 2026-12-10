"use client";

import { useEffect, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { KnowledgeBasePanel } from "@/components/settings/knowledge-base-panel";
import { KnowledgeLibrary } from "@/components/settings/knowledge-library";

type Tab = "knowledge" | "library";

/**
 * In the app these are two Settings tabs under Dispatch (/app/settings/knowledge and /library). The
 * demo has no settings rail, so it switches here; ?tab=library opens on the Library.
 */
export function KnowledgeDemoTabs() {
  const [tab, setTab] = useState<Tab>("knowledge");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "library") setTab("library");
  }, []);
  function choose(next: Tab) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "library") url.searchParams.set("tab", "library");
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }
  return (
    <div className="space-y-5">
      <Segmented
        label="Dispatch settings"
        value={tab}
        onChange={choose}
        options={[
          { value: "knowledge", label: "Knowledge base" },
          { value: "library", label: "Library" },
        ]}
      />
      {tab === "library" ? <KnowledgeLibrary /> : <KnowledgeBasePanel />}
    </div>
  );
}
