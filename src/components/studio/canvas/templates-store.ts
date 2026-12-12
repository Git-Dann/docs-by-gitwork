"use client";

// Studio Canvas — saved templates, kept in Foundry (§292). They used to live in each browser's
// localStorage, so clearing the browser or changing computer lost them. Now they are rows behind
// /api/studio/templates, filed under the selected client (or the workspace's own brand) and shared
// with everyone who can use Studio.
//
// Templates still sitting in this browser from before are moved up the first time their client's
// gallery opens, and only taken out of the browser once Foundry has stored each one.

import { useCallback, useEffect, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { CanvasDoc } from "./model";

/** Which Studio mode a saved design belongs to (§296). Canvas designs are its templates. */
export type StudioKind = "canvas" | "screenshots" | "icons";

export interface SavedTemplate<D = CanvasDoc> {
  id: string;
  name: string;
  createdAt: number;
  createdByName: string | null;
  doc: D;
}

interface TemplateDTO<D> {
  id: string;
  name: string;
  createdAt: string;
  createdByName: string | null;
  doc: D;
}

const LEGACY_KEY = "gitwork.studio.canvas.templates.v1";
const GITWORK_KEY = "__gitwork__";

export function clientKeyOf(slug: string | null): string {
  return slug ?? GITWORK_KEY;
}
function slugOfKey(clientKey: string): string | null {
  return clientKey === GITWORK_KEY ? null : clientKey;
}

// ── the old browser store, read once to move it up ────────────────────────────
type LegacyStore = Record<string, { id: string; name: string; createdAt: number; doc: CanvasDoc }[]>;

function readLegacy(): LegacyStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LEGACY_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as LegacyStore) : {};
  } catch {
    return {};
  }
}
function writeLegacy(store: LegacyStore): void {
  try {
    const left = Object.fromEntries(Object.entries(store).filter(([, v]) => Array.isArray(v) && v.length));
    if (Object.keys(left).length) window.localStorage.setItem(LEGACY_KEY, JSON.stringify(left));
    else window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* storage unavailable: the next open tries again */
  }
}

// One move per client per page load, however many galleries mount (StrictMode mounts twice).
const moving = new Set<string>();

async function moveLegacyTemplates(clientKey: string): Promise<number> {
  if (moving.has(clientKey)) return 0;
  const items = readLegacy()[clientKey];
  if (!Array.isArray(items) || !items.length) return 0;
  moving.add(clientKey);
  let moved = 0;
  try {
    // Oldest first, so the gallery keeps their order (it lists newest first).
    for (const t of [...items].reverse()) {
      try {
        await apiFetch("/api/studio/templates", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ client: slugOfKey(clientKey), name: t.name, doc: t.doc, createdAt: t.createdAt }),
        });
        // Take it out of the browser only once Foundry has it.
        const store = readLegacy();
        store[clientKey] = (store[clientKey] ?? []).filter((x) => x.id !== t.id);
        writeLegacy(store);
        moved += 1;
      } catch {
        // Left in the browser; the next open tries again.
      }
    }
  } finally {
    moving.delete(clientKey);
  }
  return moved;
}

// ── the hook the gallery uses ─────────────────────────────────────────────────
export interface SavedTemplatesApi<D = CanvasDoc> {
  items: SavedTemplate<D>[];
  loading: boolean;
  error: string | null;
  /** Resolves when Foundry has stored it; rejects with a reason it can show. */
  save: (name: string, doc: D) => Promise<void>;
  remove: (id: string) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
}

/** A client's saved designs of one kind, kept in Foundry. Canvas templates are kind "canvas". */
export function useSavedTemplates<D = CanvasDoc>(clientKey: string, enabled = true, kind: StudioKind = "canvas"): SavedTemplatesApi<D> {
  const qc = useQueryClient();
  const queryKey = useMemo(() => ["studio-templates", clientKey, kind] as const, [clientKey, kind]);
  const slug = slugOfKey(clientKey);

  const query = useQuery({
    queryKey,
    enabled,
    queryFn: async () => {
      const qs = new URLSearchParams({ kind });
      if (slug) qs.set("client", slug);
      const data = await apiFetch<{ templates?: TemplateDTO<D>[] }>(`/api/studio/templates?${qs}`);
      return (data.templates ?? []).map<SavedTemplate<D>>((t) => ({
        id: t.id,
        name: t.name,
        createdAt: Date.parse(t.createdAt),
        createdByName: t.createdByName,
        doc: t.doc,
      }));
    },
  });

  // Move anything left in this browser up to Foundry, then show it.
  useEffect(() => {
    // only canvas templates ever lived in the browser
    if (!enabled || kind !== "canvas") return;
    let alive = true;
    void moveLegacyTemplates(clientKey).then((n) => {
      if (alive && n > 0) void qc.invalidateQueries({ queryKey });
    });
    return () => {
      alive = false;
    };
  }, [clientKey, enabled, kind, qc, queryKey]);

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey }), [qc, queryKey]);

  const saveM = useMutation({
    mutationFn: (v: { name: string; doc: D }) =>
      apiFetch("/api/studio/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client: slug, kind, name: v.name, doc: v.doc }),
      }),
    onSuccess: refresh,
  });
  const removeM = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/studio/templates/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey });
      const prev = qc.getQueryData<SavedTemplate<D>[]>(queryKey);
      qc.setQueryData<SavedTemplate<D>[]>(queryKey, (old) => (old ?? []).filter((t) => t.id !== id));
      return { prev };
    },
    onError: (_e, _id, ctx) => ctx?.prev && qc.setQueryData(queryKey, ctx.prev),
    onSettled: refresh,
  });
  const renameM = useMutation({
    mutationFn: (v: { id: string; name: string }) =>
      apiFetch(`/api/studio/templates/${encodeURIComponent(v.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: v.name }),
      }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey });
      const prev = qc.getQueryData<SavedTemplate<D>[]>(queryKey);
      const name = v.name.trim();
      if (name) qc.setQueryData<SavedTemplate<D>[]>(queryKey, (old) => (old ?? []).map((t) => (t.id === v.id ? { ...t, name } : t)));
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(queryKey, ctx.prev),
    onSettled: refresh,
  });

  return {
    items: query.data ?? [],
    loading: query.isLoading,
    error: query.error ? (query.error as Error).message : null,
    save: async (name, doc) => {
      await saveM.mutateAsync({ name, doc });
    },
    remove: async (id) => {
      await removeM.mutateAsync(id);
    },
    rename: async (id, name) => {
      await renameM.mutateAsync({ id, name });
    },
  };
}
