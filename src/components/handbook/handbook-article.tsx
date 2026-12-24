"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeftIcon,
  PencilSquareIcon,
  TrashIcon,
  StarIcon as StarOutline,
} from "@heroicons/react/24/outline";
import { StarIcon as StarSolid } from "@heroicons/react/24/solid";
import {
  HandbookRequestError,
  useHandbookArticle,
  useDeleteHandbookArticle,
  useToggleHandbookFeatured,
} from "@/hooks/use-handbook";
import { usePermissions } from "@/hooks/use-permissions";
import { formatDate } from "@/lib/format";
import { Button, buttonStyles } from "@/components/ui/button";
import { ArticleMarkdown } from "@/components/handbook/article-markdown";
import { ArticleHero } from "@/components/handbook/article-hero";
import { useToast } from "@/components/ui/toast";
import { HandbookForm } from "@/components/handbook/handbook-form";
import { ConfirmDialog } from "@/components/settings/documents/confirm-dialog";
import { Skeleton } from "@/components/ui/motion/skeleton";

export function HandbookArticleView({ articleId }: { articleId: string }) {
  const router = useRouter();
  const { canManageHandbook } = usePermissions();
  const { data: article, isPending, error, refetch, isFetching } = useHandbookArticle(articleId);
  const { mutate: deleteArticle, isPending: deleting } = useDeleteHandbookArticle();
  const { mutate: toggleFeatured, isPending: pinning } = useToggleHandbookFeatured();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const toast = useToast();

  if (isPending) {
    return (
      <div className="mx-auto max-w-5xl">
        <Skeleton className="h-72 rounded-[10px] border border-[var(--border-2)]" />
      </div>
    );
  }

  if (!article) {
    // Only a 404 means it isn't there. Anything else is worth another go.
    const missing = error instanceof HandbookRequestError && error.status === 404;
    return (
      <div className="widget-card px-6 py-16 text-center">
        <p className="text-sm text-[var(--text-2)]">
          {missing ? "This article isn't in the handbook any more." : "The article didn't load."}
        </p>
        {!missing && error ? <p className="mt-1 text-sm text-[var(--text-3)]">{error.message}</p> : null}
        <div className="mt-4 flex justify-center gap-2">
          {missing ? null : (
            <Button type="button" variant="secondary" size="sm" loading={isFetching} onClick={() => refetch()}>
              Try again
            </Button>
          )}
          <Link href="/app/handbook" className={buttonStyles({ variant: "secondary", size: "sm" })}>
            Back to the handbook
          </Link>
        </div>
      </div>
    );
  }

  if (editing) {
    return <HandbookForm article={article} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Nav + actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/app/handbook"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-3)] transition hover:text-[var(--text-1)]"
        >
          <ArrowLeftIcon className="h-3.5 w-3.5" />
          Back to the handbook
        </Link>
        {canManageHandbook && (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={pinning}
              aria-pressed={article.featured}
              onClick={() =>
                toggleFeatured(
                  { id: article.id, featured: !article.featured },
                  { onError: (err) => toast.error(article.featured ? "Couldn't unpin it" : "Couldn't pin it", err.message) },
                )
              }
              leadingIcon={
                article.featured ? (
                  <StarSolid className="h-4 w-4 text-amber-500" />
                ) : (
                  <StarOutline className="h-4 w-4" />
                )
              }
            >
              {article.featured ? "Pinned" : "Pin"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setEditing(true)}
              leadingIcon={<PencilSquareIcon className="h-4 w-4" />}
            >
              Edit
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setConfirmingDelete(true)}
              leadingIcon={<TrashIcon className="h-4 w-4" />}
            >
              Delete
            </Button>
          </div>
        )}
      </div>

      {/* Editorial reading surface — scoped `.handbook-reader` theme (never leaks into the app) */}
      <article className="handbook-reader overflow-hidden rounded-[10px] border border-[var(--hb-border)]">
        <ArticleHero
          title={article.title}
          summary={article.summary}
          category={article.category}
          readMinutes={article.readMinutes}
          author={article.author?.name}
          updatedLabel={formatDate(article.updatedAt)}
          status={article.status}
          tags={article.tags}
        />
        {/* Cream paper body */}
        <div className="px-6 py-10 sm:px-12 sm:py-12" style={{ background: "var(--hb-cream)" }}>
          <div className="mx-auto max-w-4xl">
            <ArticleMarkdown content={article.content} />
          </div>
        </div>
      </article>

      <ConfirmDialog
        open={confirmingDelete}
        title="Delete this article?"
        confirmLabel="Delete article"
        busy={deleting}
        onClose={() => setConfirmingDelete(false)}
        onConfirm={() =>
          deleteArticle(article.id, {
            onSuccess: () => router.push("/app/handbook"),
            onError: (err) => toast.error("Couldn't delete the article", err.message),
          })
        }
      >
        “{article.title}” will be gone for good. To take it out of the handbook and keep it, edit it and set its status
        to Archived.
      </ConfirmDialog>
    </div>
  );
}
