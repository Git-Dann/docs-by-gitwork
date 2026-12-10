import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * /pulse-overview is an internal pitch for Pulse — "the tool that lets us… sell the fix",
 * written for the team, with an illustrative mock scan card. It used to be the one page in
 * the sitemap at priority 1, so search engines were told it was the host's main page.
 *
 * §249 made /production-ready THE marketing page. This one stays reachable (the team links
 * to it, and it carries the embed snippet), but it is `noindex, follow` and out of the
 * sitemap, and it points visitors at the page that should rank. Chosen over rewriting it:
 * a second customer-facing page would compete with /production-ready for the same queries,
 * and over a redirect: the team still uses it.
 *
 * Deliberately NOT disallowed in robots.txt: a crawler that is blocked never reads the
 * noindex, and can still index the bare URL from a link elsewhere.
 */
export const metadata: Metadata = {
  title: "Pulse overview",
  description: "An internal overview of Pulse, Gitwork's production-readiness scanner.",
  robots: { index: false, follow: true },
};

export default function PulseOverviewLayout({ children }: { children: ReactNode }) {
  return (
    <div>
      <style>{`
        .pulse-overview h1,
        .pulse-overview h2,
        .pulse-overview h3 {
          font-family: var(--font-display), "Times New Roman", Georgia, serif;
        }
      `}</style>
      <p style={{ margin: 0, padding: "10px 24px", background: "#0f172a", color: "#e2e8f0", fontSize: 14, textAlign: "center" }}>
        Want your own app checked?{" "}
        <a href="/production-ready" style={{ color: "#ffffff", fontWeight: 700, textDecoration: "underline" }}>
          Book a production-readiness audit with Gitwork →
        </a>
      </p>
      {children}
    </div>
  );
}
