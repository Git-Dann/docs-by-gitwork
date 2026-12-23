"use client";

/**
 * The Social planner's data (§444). One query per planner. A saved post is changed on screen at
 * once and sent a moment after the last keystroke, so typing never waits on the network.
 */

import { useCallback, useEffect, useRef, useState } from "react";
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
    queryFn: () => apiFetch<SocialPlannerDTO>(`/api/social${forId ? `?for=${encodeURIComponent(forId)}` : ""}`),
    // Someone may be typing in a post: don't swap it under them when the window regains focus.
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    retry: 1,
  });
}

function useSetPlanner(forId: string | null) {
  const qc = useQueryClient();
  return useCallback((change: (p: SocialPlannerDTO) => SocialPlannerDTO) => qc.setQueryData<SocialPlannerDTO>(key(forId), (p) => (p ? change(p) : p)), [qc, forId]);
}

export type SavedPatch = Partial<SocialPostFields> & { posted?: boolean };

export type SaveState = "idle" | "saving" | "failed";

/** Change saved posts: on screen now, on the server 700ms after the last change to that post. */
export function useSocialPosts(forId: string | null) {
  const set = useSetPlanner(forId);
  const qc = useQueryClient();
  const waiting = useRef(new Map<string, { patch: SavedPatch; timer: ReturnType<typeof setTimeout> }>());
  const [state, setState] = useState<SaveState>("idle");

  const [turn] = useState(inTurn);
  const sendNow = useCallback(async (id: string, keepalive = false) => {
    const w = waiting.current.get(id);
    if (!w) return;
    clearTimeout(w.timer);
    waiting.current.delete(id);
    const patch = { ...w.patch };
    // An emptied box is someone mid-rewrite, not a post with no words.
    if (patch.text !== undefined && !patch.text.trim()) delete patch.text;
    if (Object.keys(patch).length === 0) return;
    setState("saving");
    try {
      await apiFetch(`/api/social/posts/${id}`, json("PATCH", patch, keepalive));
      if (waiting.current.size === 0) setState("idle");
    } catch (e) {
      setState("failed");
      // Keep the change so the next edit, or Try again, sends it too.
      const later = waiting.current.get(id);
      if (later) later.patch = { ...patch, ...later.patch };
      else waiting.current.set(id, { patch, timer: setTimeout(() => {}, 0) });
      throw e;
    }
  }, []);
  // One save of a post at a time, or a slow older one could land last and undo a newer one.
  const send = useCallback((id: string) => turn(id, () => sendNow(id)), [sendNow, turn]);

  const change = useCallback(
    (id: string, patch: SavedPatch) => {
      const { posted, ...fields } = patch;
      set((p) => ({
        ...p,
        posts: p.posts.map((x) => (x.id === id ? { ...x, ...fields, ...(posted === undefined ? {} : { postedAt: posted ? new Date().toISOString() : null }) } : x)),
      }));
      const had = waiting.current.get(id);
      if (had) clearTimeout(had.timer);
      waiting.current.set(id, { patch: { ...had?.patch, ...patch }, timer: setTimeout(() => void send(id).catch(() => {}), 700) });
    },
    [send, set],
  );

  const retry = useCallback(async () => {
    await Promise.all([...waiting.current.keys()].map((id) => send(id)));
  }, [send]);

  // Leaving with a change still waiting: send it on the way out.
  useEffect(() => {
    const queue = waiting.current;
    const flush = () => [...queue.keys()].forEach((id) => void sendNow(id, true).catch(() => {}));
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [sendNow, forId]);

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
      const w = waiting.current.get(id);
      if (w) clearTimeout(w.timer);
      waiting.current.delete(id);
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
