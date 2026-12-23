"use client";

/**
 * The Social planner's data (§444). One query per planner. A saved post is changed on screen at
 * once and sent a moment after the last keystroke, so typing never waits on the network.
 */

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { inTurn } from "@/lib/social/in-turn";
import type { SocialArt, SocialPlannerDTO, SocialPostDTO, SocialPostFields, SocialProfileDTO } from "@/types/social";

const key = (forId: string | null) => ["social", forId ?? "me"] as const;

const json = (method: string, body: unknown, keepalive = false): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  keepalive,
});

export function useSocialPlanner(forId: string | null) {
  return useQuery({
    queryKey: key(forId),
    queryFn: () => fetchPlanner(forId),
    // Someone may be typing in a post: don't swap it under them when the window regains focus.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 60_000,
    retry: 1,
  });
}

function useSetPlanner(forId: string | null) {
  const qc = useQueryClient();
  return useCallback((change: (p: SocialPlannerDTO) => SocialPlannerDTO) => qc.setQueryData<SocialPlannerDTO>(key(forId), (p) => (p ? change(p) : p)), [qc, forId]);
}

export type SavedPatch = Partial<SocialPostFields> & { posted?: boolean };

/** A change to a post, or how to work one out from the post as it is now. Null leaves it alone. */
export type PostChange<P = Partial<SocialPostFields>> = P | ((now: SocialPostFields) => P | null);

export type SaveState = "idle" | "saving" | "failed";

/*
 * Changes on their way to the server, by post. Outside the page, so switching planner or leaving
 * for another screen neither loses one nor lets an older save land after a newer one.
 */
const waiting = new Map<string, { patch: SavedPatch; timer: ReturnType<typeof setTimeout> | null }>();
const sending = new Map<string, SavedPatch>();
const failing = new Set<string>();
const turn = inTurn();
const saveState = (): SaveState => (failing.size ? "failed" : sending.size ? "saving" : "idle");
const heard = new Set<() => void>();
const tell = () => heard.forEach((f) => f());

/** Changes made while the planner is being fetched, which what comes back won't have. */
const fetching = new Set<Map<string, SavedPatch>>();
const note = (into: Map<string, SavedPatch>, id: string, patch: SavedPatch) => into.set(id, { ...into.get(id), ...patch });

const applied = (post: SocialPostDTO, { posted, ...fields }: SavedPatch): SocialPostDTO => ({
  ...post,
  ...fields,
  ...(posted === undefined ? {} : { postedAt: posted ? (post.postedAt ?? new Date().toISOString()) : null }),
});

/** The planner, with anything not saved yet still on it. */
async function fetchPlanner(forId: string | null): Promise<SocialPlannerDTO> {
  const since = new Map<string, SavedPatch>();
  sending.forEach((patch, id) => note(since, id, patch));
  waiting.forEach((w, id) => note(since, id, w.patch));
  fetching.add(since);
  try {
    const planner = await apiFetch<SocialPlannerDTO>(`/api/social${forId ? `?for=${encodeURIComponent(forId)}` : ""}`);
    return since.size ? { ...planner, posts: planner.posts.map((p) => (since.has(p.id) ? applied(p, since.get(p.id)!) : p)) } : planner;
  } finally {
    fetching.delete(since);
  }
}

async function sendNow(id: string, keepalive = false): Promise<void> {
  const w = waiting.get(id);
  if (!w) return;
  if (w.timer) clearTimeout(w.timer);
  waiting.delete(id);
  const patch = { ...w.patch };
  // An emptied box is someone mid-rewrite, not a post with no words.
  if (patch.text !== undefined && !patch.text.trim()) delete patch.text;
  if (Object.keys(patch).length === 0) return;
  failing.delete(id);
  sending.set(id, patch);
  tell();
  try {
    await apiFetch(`/api/social/posts/${id}`, json("PATCH", patch, keepalive));
  } catch (e) {
    // Keep the change so the next edit, or Try again, sends it too.
    failing.add(id);
    const later = waiting.get(id);
    if (later) later.patch = { ...patch, ...later.patch };
    else waiting.set(id, { patch, timer: null });
    throw e;
  } finally {
    sending.delete(id);
    tell();
  }
}

// One save of a post at a time, or a slow older one could land last and undo a newer one.
const send = (id: string, keepalive = false) => turn(id, () => sendNow(id, keepalive));
const sendAll = (keepalive = false) => Promise.all([...waiting.keys()].map((id) => send(id, keepalive)));
const quietly = () => {};

/** Change saved posts: on screen now, on the server 700ms after the last change to that post. */
export function useSocialPosts(forId: string | null) {
  const set = useSetPlanner(forId);
  const qc = useQueryClient();
  const state = useSyncExternalStore(
    useCallback((f: () => void) => {
      heard.add(f);
      return () => void heard.delete(f);
    }, []),
    saveState,
    (): SaveState => "idle",
  );

  const change = useCallback(
    (id: string, how: PostChange<SavedPatch>) => {
      const now = qc.getQueryData<SocialPlannerDTO>(key(forId))?.posts.find((x) => x.id === id);
      if (!now) return;
      const patch = typeof how === "function" ? how(now) : how;
      if (!patch) return;
      set((p) => ({ ...p, posts: p.posts.map((x) => (x.id === id ? applied(x, patch) : x)) }));
      fetching.forEach((since) => note(since, id, patch));
      const had = waiting.get(id);
      if (had?.timer) clearTimeout(had.timer);
      waiting.set(id, { patch: { ...had?.patch, ...patch }, timer: setTimeout(() => void send(id).catch(quietly), 700) });
    },
    [forId, qc, set],
  );

  const retry = useCallback(() => sendAll(), []);

  useEffect(() => {
    // The page is going: nothing can wait its turn any more.
    const leave = () => [...waiting.keys()].forEach((id) => void sendNow(id, true).catch(quietly));
    // Another tab or app: a phone may never bring this one back.
    const hide = () => document.visibilityState === "hidden" && void sendAll(true).catch(quietly);
    const online = () => void sendAll().catch(quietly);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("online", online);
      online();
    };
  }, []);

  const create = useCallback(
    async (post: SocialPostFields): Promise<SocialPostDTO> => {
      const { post: made } = await apiFetch<{ post: SocialPostDTO }>("/api/social/posts", json("POST", { ...post, for: forId }));
      set((p) => ({ ...p, posts: [...p.posts, made] }));
      return made;
    },
    [forId, set],
  );

  const remove = useCallback(
    async (id: string) => {
      const w = waiting.get(id);
      if (w?.timer) clearTimeout(w.timer);
      waiting.delete(id);
      failing.delete(id);
      tell();
      const before = qc.getQueryData<SocialPlannerDTO>(key(forId));
      set((p) => ({ ...p, posts: p.posts.filter((x) => x.id !== id) }));
      try {
        await apiFetch(`/api/social/posts/${id}`, { method: "DELETE" });
      } catch (e) {
        if (before) qc.setQueryData(key(forId), before);
        throw e;
      }
    },
    [forId, qc, set],
  );

  return { change, create, remove, retry, state };
}

export function useSaveSocialProfile(forId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (profile: SocialProfileDTO) => apiFetch<{ profile: SocialProfileDTO }>("/api/social/profile", json("PUT", { ...profile, for: forId })),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(forId) }),
  });
}

export function useSocialPhotos(forId: string | null) {
  const set = useSetPlanner(forId);
  const add = useMutation({
    mutationFn: async (file: File) => {
      const { shrinkPhoto } = await import("@/components/social/kit");
      const form = new FormData();
      form.set("file", await shrinkPhoto(file));
      if (forId) form.set("for", forId);
      return apiFetch<{ photo: { id: string; name: string } }>("/api/social/photos", { method: "POST", body: form });
    },
    onSuccess: ({ photo }) => set((p) => ({ ...p, photos: [photo, ...p.photos] })),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/social/photos/${id}`, { method: "DELETE" }),
    onSuccess: (_r, id) => set((p) => ({ ...p, photos: p.photos.filter((x) => x.id !== id) })),
  });
  return { add, remove };
}

export interface WriteRequest {
  topic: string;
  brief: string;
  carousel: boolean;
  slot: number;
  used: string[];
}

export function writeSocialPost(forId: string | null, input: WriteRequest): Promise<{ post: Omit<SocialPostFields, "date"> }> {
  return apiFetch("/api/social/generate", json("POST", { ...input, for: forId }));
}

export interface ChangeRequest {
  what: "words" | "picture";
  ask: string;
  text: string;
  art: SocialArt;
}

/** The new words, or the new picture, and anything about them to check. */
export function changeSocialPost(forId: string | null, input: ChangeRequest): Promise<{ text?: string; art?: SocialArt; check: string }> {
  return apiFetch("/api/social/change", json("POST", { ...input, for: forId }));
}
