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

export interface SavedTemplate {
  id: string;
  name: string;
  createdAt: number;
  createdByName: string | null;
  doc: CanvasDoc;
}

interface TemplateDTO {
  id: string;
  name: string;
  createdAt: string;
  createdByName: string | null;
  doc: CanvasDoc;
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
export interface SavedTemplatesApi {
  items: SavedTemplate[];
  loading: boolean;
  error: string | null;
  /** Resolves when Foundry has stored it; rejects with a reason it can show. */
  save: (name: string, doc: CanvasDoc) => Promise<void>;
  remove: (id: string) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
}

export function useSavedTemplates(clientKey: string, enabled = true): SavedTemplatesApi {
  const qc = useQueryClient();
  const queryKey = useMemo(() => ["studio-templates", clientKey] as const, [clientKey]);
  const slug = slugOfKey(clientKey);

  const query = useQuery({
    queryKey,
    enabled,
    queryFn: async () => {
      const qs = slug ? `?client=${encodeURIComponent(slug)}` : "";
      const data = await apiFetch<{ templates: TemplateDTO[] }>(`/api/studio/templates${qs}`);
      return data.templates.map<SavedTemplate>((t) => ({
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
    if (!enabled) return;
    let alive = true;
    void moveLegacyTemplates(clientKey).then((n) => {
      if (alive && n > 0) void qc.invalidateQueries({ queryKey });
    });
    return () => {
      alive = false;
    };
  }, [clientKey, enabled, qc, queryKey]);

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey }), [qc, queryKey]);

  const saveM = useMutation({
    mutationFn: (v: { name: string; doc: CanvasDoc }) =>
      apiFetch("/api/studio/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client: slug, name: v.name, doc: v.doc }),
      }),
    onSuccess: refresh,
  });
  const removeM = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/studio/templates/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey });
      const prev = qc.getQueryData<SavedTemplate[]>(queryKey);
      qc.setQueryData<SavedTemplate[]>(queryKey, (old) => (old ?? []).filter((t) => t.id !== id));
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
      const prev = qc.getQueryData<SavedTemplate[]>(queryKey);
      const name = v.name.trim();
      if (name) qc.setQueryData<SavedTemplate[]>(queryKey, (old) => (old ?? []).map((t) => (t.id === v.id ? { ...t, name } : t)));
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
