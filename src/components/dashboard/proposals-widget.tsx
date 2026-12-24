"use client";

import Link from "next/link";
import { useProposalList } from "@/hooks/use-proposals";
import { LoadFailed } from "@/components/dashboard/tile-parts";
import { SkeletonWidget } from "@/components/ui/motion/skeleton";
import { TileHeader } from "@/components/dashboard/tile-header";
import { useCountUp } from "@/components/ui/motion/use-count-up";

const STATUS_STYLES: Record<string, string> = {
  DRAFT:            "bg-[var(--surface-2)] text-[var(--text-3)]",
  IN_REVIEW:        "bg-blue-50 text-blue-700",
  PRODUCT_SIGN_OFF: "bg-purple-50 text-purple-700",
  TECH_SIGN_OFF:    "bg-purple-50 text-purple-700",
  APPROVED:         "bg-emerald-50 text-emerald-700",
  SENT:             "bg-emerald-50 text-emerald-700",
  ACCEPTED:         "bg-emerald-50 text-emerald-700",
  DECLINED:         "bg-red-50 text-red-700",
  ARCHIVED:         "bg-[var(--surface-2)] text-[var(--text-3)]",
};

const STATUS_LABEL: Record<string, string> = {
  DRAFT:            "Draft",
  IN_REVIEW:        "In review",
  PRODUCT_SIGN_OFF: "Sign-off",
  TECH_SIGN_OFF:    "Tech sign-off",
  APPROVED:         "Approved",
  SENT:             "Sent",
  ACCEPTED:         "Accepted",
  DECLINED:         "Declined",
  ARCHIVED:         "Archived",
};

export default function ProposalsWidget({ index }: { index: number }) {
  const { data, isLoading, isFetching, refetch } = useProposalList({});
  const count = useCountUp(isLoading ? null : (data?.proposals ?? []).length);

  if (isLoading) {
    return <SkeletonWidget />;
  }

  if (!data) {
    return (
      <div className="flex h-full flex-col">
        <TileHeader index={index} label="DOCS" href="/app/docs" />
        <LoadFailed what="your documents" onRetry={() => void refetch()} retrying={isFetching} />
      </div>
    );
  }

  const proposals = data.proposals ?? [];
  const inReview = proposals.filter((p) =>
    ["IN_REVIEW", "PRODUCT_SIGN_OFF", "TECH_SIGN_OFF"].includes(p.status),
  ).length;
  // The two most recently updated, as quick links.
  const recent = [...proposals]
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, 2);

  return (
    <div className="flex h-full flex-col">
      <TileHeader
        index={index}
        label="DOCS"
        href="/app/docs"
        status={inReview > 0 ? `${inReview} IN REVIEW` : null}
        statusTone="brand"
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-3 pt-3">
        <div className="flex items-baseline gap-2">
          <p className="text-2xl tabular-nums leading-none text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>
            {count}
          </p>
          <p className="text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]" style={{ fontFamily: "var(--font-mono)" }}>
            docs
          </p>
        </div>
        <StatusSplit proposals={proposals} />
        {recent.length > 0 ? (
          <div className="mt-2 space-y-0.5">
            {recent.map((p) => (
              <Link
                key={p.id}
                href={`/app/docs/${p.id}`}
                className="flex items-center justify-between gap-2 rounded-[6px] px-2 py-1 transition-colors hover:bg-[var(--surface-1)]"
              >
                <span className="truncate text-xs text-[var(--text-1)]" title={p.title}>{p.title}</span>
                <span
                  className={`ml-2 shrink-0 rounded-[4px] px-1.5 py-0.5 text-[9px] font-medium ${STATUS_STYLES[p.status] ?? STATUS_STYLES.DRAFT}`}
                >
                  {STATUS_LABEL[p.status] ?? p.status.replace(/_/g, " ")}
                </span>
              </Link>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const SPLIT: Array<{ key: string; label: string; match: string[]; colour: string }> = [
  { key: "draft", label: "Draft", match: ["DRAFT"], colour: "var(--border-1)" },
  { key: "review", label: "Review", match: ["IN_REVIEW", "PRODUCT_SIGN_OFF", "TECH_SIGN_OFF"], colour: "var(--brand-500)" },
  { key: "done", label: "Approved/sent", match: ["APPROVED", "SENT", "ACCEPTED"], colour: "var(--text-3)" },
  { key: "declined", label: "Declined", match: ["DECLINED"], colour: "var(--danger-500)" },
];

/** Drafts, in review, approved/sent and declined (once there are any) as one proportional bar with counts, so the pipeline reads at a glance. */
function StatusSplit({ proposals }: { proposals: Array<{ status: string }> }) {
  const counts = SPLIT.map((s) => ({ ...s, n: proposals.filter((p) => s.match.includes(p.status)).length })).filter(
    (c) => c.n > 0 || c.key !== "declined",
  );
  const total = counts.reduce((n, c) => n + c.n, 0);
  if (total === 0) return null;
  return (
    <div className="mt-2.5">
      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-[3px]" role="img" aria-label={counts.map((c) => `${c.n} ${c.label.toLowerCase()}`).join(", ")}>
        {counts.map((c) =>
          c.n > 0 ? <span key={c.key} className="h-full transition-[width] duration-500" style={{ width: `${(c.n / total) * 100}%`, background: c.colour }} /> : null,
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-[var(--text-4)]" style={{ fontFamily: "var(--font-mono)" }}>
        {counts.map((c) => (
          <span key={c.key} className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-[2px]" style={{ background: c.colour }} />
            {c.n} {c.label.toUpperCase()}
          </span>
        ))}
      </div>
    </div>
  );
}
