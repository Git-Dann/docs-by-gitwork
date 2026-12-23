"use client";

/**
 * The Social planner (§444): someone's LinkedIn posts, each with an image or a carousel to match.
 *
 * New posts are drafts in this browser until they're saved, so trying ideas costs the database
 * nothing. Images are drawn here from a few words and never stored. Nothing is ever posted for
 * anyone: they copy it out, or open LinkedIn with it ready, and press Post themselves.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdjustmentsHorizontalIcon, PlusIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { SkeletonCards } from "@/components/ui/motion/skeleton";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { useSaveSocialProfile, useSocialPhotos, useSocialPlanner, useSocialPosts, writeSocialPost } from "@/hooks/use-social";
import { localToday } from "@/lib/my-work/views";
import { nextPostingDates } from "@/lib/social/dates";
import { MAX_DRAFTS, readDrafts, writeDrafts, type SocialDraft } from "@/lib/social/drafts";
import type { SocialPlannerDTO, SocialPostDTO, SocialPostFields } from "@/types/social";
import { usePostActions } from "./post-actions";
import { PostCard } from "./post-card";
import { PostEditor } from "./post-editor";
import { ProfileDialog } from "./profile-dialog";
import { WritePanel, type WriteAsk } from "./write-panel";

const CARDS = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3";

const fieldsOf = ({ date, about, strength, text, comment, check, carousel, slides }: SocialPostFields): SocialPostFields => ({ date, about, strength, text, comment, check, carousel, slides });

export function SocialPlanner() {
  const [forId, setForId] = useState<string | null>(null);
  const { data, error, isPending, refetch } = useSocialPlanner(forId);
  if (isPending) return <SkeletonCards count={3} />;
  if (error || !data)
    return (
      <div className="app-card rounded-[10px] p-5 text-sm text-[var(--text-2)]">
        <p>{error instanceof Error ? error.message : "Your planner couldn't be loaded."}</p>
        <Button className="mt-3" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  return <Planner key={data.owner.id} planner={data} forId={forId} onOwner={setForId} />;
}

function Planner({ planner, forId, onOwner }: { planner: SocialPlannerDTO; forId: string | null; onOwner: (id: string) => void }) {
  const { owner, posts, profile } = planner;
  const { success, error, undo } = useToast();
  const actions = usePostActions(owner);
  const saved = useSocialPosts(forId);
  const photos = useSocialPhotos(forId);
  const saveProfile = useSaveSocialProfile(forId);
  const [view, setView] = useState<"todo" | "posted">("todo");
  const [open, setOpen] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [writing, setWriting] = useState(0);
  const [canShare, setCanShare] = useState(false);
  const { drafts, setDrafts } = useDrafts(planner.draftsKey, () => error("Drafts aren't being kept", "This browser's storage is full or switched off. Save the ones you want."));

  useEffect(() => {
    // Only a touch device: a desktop's share menu is a detour from copy and paste.
    const probe = new File([""], "a.png", { type: "image/png" });
    setCanShare(window.matchMedia("(pointer: coarse)").matches && !!navigator.canShare?.({ files: [probe] }));
  }, []);

  const todo = useMemo(() => posts.filter((p) => !p.postedAt).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9")), [posts]);
  const done = useMemo(() => posts.filter((p) => p.postedAt).sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? "")), [posts]);

  // The newest value, for posts that arrive while others are still being written.
  const latest = useRef({ drafts, todo });
  latest.current = { drafts, todo };
  const nextDate = () => nextPostingDates(localToday(), profile.days, [...latest.current.drafts, ...latest.current.todo].map((p) => p.date), 1)[0] ?? null;

  const addDraft = useCallback(
    (post: SocialPostFields): string => {
      const key = crypto.randomUUID();
      setDrafts((d) => [{ ...post, key }, ...d].slice(0, MAX_DRAFTS));
      return key;
    },
    [setDrafts],
  );

  const write = async ({ count, ...ask }: WriteAsk) => {
    if (drafts.length + count > MAX_DRAFTS) return error("That's a lot of drafts", "Save or discard some first.");
    setWriting(count);
    const used = drafts.flatMap((d) => [d.text.split("\n")[0], d.slides[0].head]).map((s) => s.slice(0, 200)).slice(0, 60);
    let ok = 0;
    let why = "";
    await Promise.all(
      Array.from({ length: count }, async (_, slot) => {
        try {
          const { post } = await writeSocialPost(forId, { ...ask, slot, used });
          const date = nextDate();
          const draft = { ...post, date, key: crypto.randomUUID() };
          // Straight away, so the next one to arrive doesn't take the same day.
          latest.current = { ...latest.current, drafts: [draft, ...latest.current.drafts] };
          setDrafts((d) => [draft, ...d]);
          ok++;
        } catch (e) {
          why = e instanceof Error ? e.message : "";
        }
        setWriting((n) => n - 1);
      }),
    );
    if (ok) success(ok === 1 ? "1 post ready" : `${ok} posts ready`, why ? `${count - ok} didn't work: ${why}` : "They're drafts until you save them.");
    else error("Nothing was written", why);
  };

  const blank = () =>
    setOpen(
      addDraft({ date: nextDate(), about: "", strength: "", text: "", comment: profile.link, check: "", carousel: false, slides: [{ kind: "say", brand: "house", tone: 0, head: "Your question?", items: ["Yes.", "But…", ""] }] }),
    );

  const save = async (d: SocialDraft): Promise<boolean> => {
    if (!d.text.trim()) {
      error("Write something first");
      return false;
    }
    try {
      const made = await saved.create(fieldsOf(d));
      setDrafts((all) => all.filter((x) => x.key !== d.key));
      setOpen((o) => (o === d.key ? made.id : o));
      return true;
    } catch (e) {
      error("That didn't save", e instanceof Error ? e.message : undefined);
      return false;
    }
  };
  const [savingAll, setSavingAll] = useState(false);
  const saveAll = async () => {
    setSavingAll(true);
    let n = 0;
    for (const d of [...drafts].reverse()) if (await save(d)) n++;
    setSavingAll(false);
    if (n) success(n === 1 ? "1 post saved" : `${n} posts saved`);
  };

  const discard = (d: SocialDraft) => {
    setDrafts((all) => all.filter((x) => x.key !== d.key));
    undo("Draft discarded", () => setDrafts((all) => [d, ...all]));
  };
  const remove = async (p: SocialPostDTO) => {
    try {
      await saved.remove(p.id);
      undo("Post deleted", async () => {
        const back = await saved.create(fieldsOf(p));
        if (p.postedAt) saved.change(back.id, { posted: true });
      });
    } catch (e) {
      error("That didn't delete", e instanceof Error ? e.message : undefined);
    }
  };
  const setPosted = (p: SocialPostDTO, posted: boolean) => {
    saved.change(p.id, { posted });
    undo(posted ? "Marked as posted" : "Moved back to To post", () => saved.change(p.id, { posted: !posted }), { variant: "success" });
  };

  const addPhoto = async (f: File): Promise<string> => {
    try {
      return (await photos.add.mutateAsync(f)).photo.id;
    } catch (e) {
      error("That photo didn't upload", e instanceof Error ? e.message : undefined);
      throw e;
    }
  };

  const openDraft = drafts.find((d) => d.key === open);
  const openPost = posts.find((p) => p.id === open);
  const editing = openDraft ?? openPost;
  const shown = view === "todo" ? todo : done;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {planner.people.length > 1 ? (
            <select aria-label="Whose planner" className="app-select !w-auto max-w-full" value={owner.id} onChange={(e) => onOwner(e.target.value)}>
              {planner.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : null}
          <p className="text-sm text-[var(--text-3)]">Posts and images to copy into LinkedIn.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button leadingIcon={<AdjustmentsHorizontalIcon className="size-4" />} onClick={() => setSettings(true)}>
            Voice and facts
          </Button>
          <Button leadingIcon={<PlusIcon className="size-4" />} onClick={blank}>
            Write my own
          </Button>
        </div>
      </div>

      {planner.canWrite ? (
        planner.hasFacts ? (
          <WritePanel topics={profile.topics} busy={writing > 0} onWrite={(a) => void write(a)} />
        ) : (
          <div className="app-card flex flex-wrap items-center justify-between gap-3 rounded-[10px] p-4">
            <p className="text-sm text-[var(--text-2)]">Add a few facts and posts can be written for you, with images to match.</p>
            <Button variant="primary" onClick={() => setSettings(true)}>
              Add facts
            </Button>
          </div>
        )
      ) : null}

      {drafts.length || writing > 0 ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-1)]">Drafts</h2>
              <p className="text-xs text-[var(--text-3)]">Only in this browser until you save them.</p>
            </div>
            {drafts.length > 1 ? (
              <Button loading={savingAll} disabled={writing > 0} onClick={() => void saveAll()}>
                Save all {drafts.length}
              </Button>
            ) : null}
          </div>
          <p className="sr-only" role="status">
            {writing > 0 ? `Writing ${writing} more` : ""}
          </p>
          {writing > 0 ? <SkeletonCards count={writing} className={CARDS} cardClassName="h-[420px]" /> : null}
          <div className={CARDS}>
            {drafts.map((d) => (
              <PostCard
                key={d.key}
                post={d}
                forId={owner.id}
                actions={actions}
                canShare={canShare}
                draft
                posted={false}
                onOpen={() => setOpen(d.key)}
                onSave={async () => void ((await save(d)) && success("Saved to planner"))}
                onDelete={() => discard(d)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <Segmented
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: "todo", label: "To post", count: todo.length },
            { value: "posted", label: "Posted", count: done.length },
          ]}
        />
        {shown.length ? (
          <div className={CARDS}>
            {shown.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                forId={owner.id}
                actions={actions}
                canShare={canShare}
                draft={false}
                posted={!!p.postedAt}
                onOpen={() => setOpen(p.id)}
                onPosted={() => setPosted(p, !p.postedAt)}
                onDelete={() => void remove(p)}
              />
            ))}
          </div>
        ) : (
          <p className="app-card rounded-[10px] p-5 text-sm text-[var(--text-3)]">{view === "todo" ? "Nothing planned yet. Saved posts show here in date order." : "Posts you mark as posted move here."}</p>
        )}
      </section>

      {editing ? (
        <PostEditor
          key={open}
          post={editing}
          planner={planner}
          actions={actions}
          canShare={canShare}
          status={
            openDraft ? "Draft, only in this browser" : saved.state === "saving" ? "Saving…" : saved.state === "failed" ? (
              <>
                Your last change didn&apos;t save.{" "}
                <Button variant="link" onClick={() => void saved.retry().catch((e: unknown) => error("Still not saved", e instanceof Error ? e.message : undefined))}>
                  Try again
                </Button>
              </>
            ) : (
              "Changes save by themselves"
            )
          }
          onChange={(patch) => (openDraft ? setDrafts((all) => all.map((d) => (d.key === openDraft.key ? { ...d, ...patch } : d))) : openPost && saved.change(openPost.id, patch))}
          onClose={() => {
            // A blank one nobody wrote in isn't worth keeping.
            if (openDraft && !openDraft.text.trim() && openDraft.slides[0].head === "Your question?") setDrafts((all) => all.filter((d) => d.key !== openDraft.key));
            setOpen(null);
          }}
          onSave={openDraft ? async () => void ((await save(openDraft)) && success("Saved to planner")) : undefined}
          onAddPhoto={addPhoto}
        />
      ) : null}

      {settings ? (
        <ProfileDialog
          planner={planner}
          saving={saveProfile.isPending}
          onClose={() => setSettings(false)}
          onSave={async (p) => {
            try {
              await saveProfile.mutateAsync(p);
              setSettings(false);
              success("Saved");
            } catch (e) {
              error("That didn't save", e instanceof Error ? e.message : undefined);
            }
          }}
          onAddPhoto={addPhoto}
          onRemovePhoto={(id) => photos.remove.mutate(id, { onError: (e) => error("That photo didn't delete", e.message) })}
        />
      ) : null}
    </div>
  );
}

/** Drafts in this browser: read once, written a moment after each change. */
function useDrafts(key: string, onLost: () => void) {
  const [drafts, setState] = useState<SocialDraft[]>([]);
  const ready = useRef(false);
  const warned = useRef(false);
  const lost = useRef(onLost);
  lost.current = onLost;

  useEffect(() => {
    setState(readDrafts(key));
    ready.current = true;
  }, [key]);

  const setDrafts = useCallback(
    (change: (d: SocialDraft[]) => SocialDraft[]) =>
      setState((d) => change(d)),
    [],
  );

  const now = useRef(drafts);
  now.current = drafts;
  useEffect(() => {
    if (!ready.current) return;
    const put = () => {
      if (!writeDrafts(key, now.current) && !warned.current) {
        warned.current = true;
        lost.current();
      }
    };
    const t = setTimeout(put, 250);
    window.addEventListener("pagehide", put);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pagehide", put);
    };
  }, [drafts, key]);

  return { drafts, setDrafts };
}
