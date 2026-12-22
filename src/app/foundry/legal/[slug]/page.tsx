import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LEGAL_DOCUMENTS, LEGAL_LAST_UPDATED, LEGAL_REVIEWED, LEGAL_VERSION_LABEL, findLegalDocument, legalPath } from "@/lib/legal";
import { loadLegalDocument } from "@/server/legal/documents";

/**
 * One of Foundry's legal documents (CLAUDE.md §425), rendered from docs/legal/<slug>.md at build
 * time. Static: every slug is known, and an unknown one is a 404.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return LEGAL_DOCUMENTS.map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const doc = findLegalDocument(slug);
  if (!doc) return {};
  return {
    title: `${doc.title} | Foundry by Gitwork`,
    description: doc.summary,
    alternates: { canonical: `https://foundry.gitwork.co.uk${legalPath(slug)}` },
  };
}

function formatDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export default async function LegalDocumentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const doc = findLegalDocument(slug);
  const rendered = doc ? loadLegalDocument(slug) : null;
  if (!doc) notFound();
  // A listed document with no file is a broken build, not a 404: fail loudly (see .dockerignore).
  if (!rendered) throw new Error(`docs/legal/${slug}.md is missing. Is "!docs/legal/*.md" still in .dockerignore?`);

  return (
    <article>
      <header className="mb-6 border-b border-[var(--border-1)] pb-5">
        <h1 className="text-[28px] font-normal leading-tight tracking-[-0.01em] text-[var(--text-1)] sm:text-[34px]" style={{ fontFamily: "var(--font-display)" }}>
          {doc.title}
        </h1>
        <p className="mt-2 text-[14px] text-[var(--text-3)]">{doc.summary}</p>
        <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-4)]">
          Last updated {formatDay(LEGAL_LAST_UPDATED)} · {LEGAL_VERSION_LABEL}
          {LEGAL_REVIEWED ? "" : " · Draft"}
        </p>
      </header>

      {rendered.headings.length > 2 ? (
        <nav aria-label="On this page" className="mb-6 rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] p-4">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]">On this page</p>
          <ol className="grid gap-1 text-[13px] sm:grid-cols-2">
            {rendered.headings.map((h) => (
              <li key={h.id} className="min-w-0">
                <a href={`#${h.id}`} className="text-[var(--text-2)] hover:text-[var(--text-1)] hover:underline">
                  {h.text}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      ) : null}

      <div className="legal-prose" dangerouslySetInnerHTML={{ __html: rendered.html }} />
    </article>
  );
}
