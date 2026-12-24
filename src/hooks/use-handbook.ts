"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { HandbookListItem, HandbookRecord, HandbookStatus } from "@/server/handbook";

// ── Fetch helper ──────────────────────────────────────────────────────────────

export class HandbookRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new HandbookRequestError(
      (body as { error?: string }).error ?? `Request failed: ${res.status}`,
      res.status,
    );
  }
  return res.json() as Promise<T>;
}

export interface HandbookCategoryCount {
  category: string;
  count: number;
}

export interface HandbookInput {
  title: string;
  summary?: string | null;
  category?: string | null;
  content?: string | null;
  tags?: string[];
  keywords?: string[];
  status?: HandbookStatus;
}

interface HandbookListResponse {
  articles: HandbookListItem[];
  categories: HandbookCategoryCount[];
}

// ── Queries ───────────────────────────────────────────────────────────────────

/** The library. Sections are picked out in the browser, so every count stays about the same list. */
export function useHandbookList(params?: { q?: string; includeArchived?: boolean }) {
  const q = params?.q?.trim() ?? "";
  const includeArchived = params?.includeArchived ?? false;
  return useQuery({
    queryKey: ["handbook", "list", { q, includeArchived }],
    queryFn: () => {
      const search = new URLSearchParams();
      if (q) search.set("q", q);
      if (includeArchived) search.set("includeArchived", "true");
      const suffix = search.toString();
      return apiFetch<HandbookListResponse>(`/api/handbook${suffix ? `?${suffix}` : ""}`);
    },
    staleTime: 1000 * 20,
    // Keep the last results up while the next search loads, rather than flashing skeletons.
    placeholderData: keepPreviousData,
  });
}

/** One article, by id or slug (articles link to each other by slug). */
export function useHandbookArticle(id: string | null) {
  return useQuery({
    queryKey: ["handbook", "article", id],
    queryFn: () =>
      apiFetch<{ article: HandbookRecord }>(`/api/handbook/${encodeURIComponent(id ?? "")}`).then((r) => r.article),
    enabled: Boolean(id),
    staleTime: 1000 * 10,
  });
}

// ── Mutations ─────────────────────────────────────────────────────────────────

export function useCreateHandbookArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: HandbookInput) =>
      apiFetch<{ article: HandbookRecord }>("/api/handbook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }).then((r) => r.article),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["handbook", "list"] }),
  });
}

export function useUpdateHandbookArticle(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<HandbookInput> & { featured?: boolean }) =>
      apiFetch<{ article: HandbookRecord }>(`/api/handbook/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }).then((r) => r.article),
    // The open article may be cached under its id or its slug, so refresh the lot.
    onSuccess: () => qc.invalidateQueries({ queryKey: ["handbook"] }),
  });
}

export function useDeleteHandbookArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/api/handbook/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["handbook", "list"] }),
  });
}

export function useToggleHandbookFeatured() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, featured }: { id: string; featured: boolean }) =>
      apiFetch<{ article: HandbookRecord }>(`/api/handbook/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ featured }),
      }).then((r) => r.article),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["handbook"] }),
  });
}
