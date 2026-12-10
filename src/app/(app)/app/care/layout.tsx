import { redirect } from "next/navigation";
import { CARE_UI_VISIBLE } from "@/lib/care-links";

/**
 * Care's screens are hidden (§277): every /app/care page, the report print view included, sends
 * you to HQ instead. The old /app/support links redirect here first, so they land on HQ too.
 * The data and connectors behind Care are untouched; see `CARE_UI_VISIBLE`.
 */
export default function CareLayout({ children }: { children: React.ReactNode }) {
  if (!CARE_UI_VISIBLE) redirect("/app");
  return children;
}
