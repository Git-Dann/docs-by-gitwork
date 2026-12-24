"use client";

/**
 * The Social planner (§444): someone's LinkedIn posts, each with an image or a carousel to match.
 *
 * New posts are drafts in this browser until they're saved, so trying ideas costs the database
 * nothing. Images are drawn here from a few words and never stored. Nothing is ever posted for
 * anyone: they copy it out, or open LinkedIn with it ready, and press Post themselves.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AdjustmentsHorizontalIcon, ExclamationTriangleIcon, PlusIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { SkeletonCards } from "@/components/ui/motion/skeleton";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { useSaveSocialProfile, useSocialPhotos, useSocialPlanner, useSocialPosts, writeSocialPost, type PostChange } from "@/hooks/use-social";
import { localToday } from "@/lib/my-work/views";
import { nextPostingDates, nextUp } from "@/lib/social/dates";
import { draftStore, MAX_DRAFTS, type SocialDraft } from "@/lib/social/drafts";
import type { SocialPlannerDTO, SocialPostDTO, SocialPostFields, SocialProfileDTO } from "@/types/social";
import { NextUp } from "./next-up";
import { usePostActions, type Sent } from "./post-actions";
import { PostCard } from "./post-card";
import { PostEditor } from "./post-editor";
import { PostGuide } from "./post-guide";
import { ProfileDialog } from "./profile-dialog";
import { FIRST_POSTS, StartHere } from "./start-here";
import { SocialCalendar, type CalendarPost } from "./social-calendar";
import { WritePanel, type WriteAsk } from "./write-panel";

// Three across only from xl: at lg the sidebar leaves too little for a card's two buttons.
const CARDS = "grid gap-4 sm:grid-cols-2 xl:grid-cols-3";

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
  const { success, error, undo, toast } = useToast();
  const actions = usePostActions(owner);
  const saved = useSocialPosts(forId);
  const photos = useSocialPhotos(forId);
  const saveProfile = useSaveSocialProfile(forId);
  const [view, setView] = useState<"todo" | "posted" | "calendar">("todo");
  const [open, setOpen] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [writing, setWriting] = useState(0);
  const [canShare, setCanShare] = useState(false);
  const [today, setToday] = useState(localToday);
  // The post being taken to LinkedIn, and what is ready for it so far.
  const [guide, setGuide] = useState<{ id: string; sharing: boolean; sent: Sent | null } | null>(null);
  // What a draft became once saved, for anything still on its way to it: a last word, an AI change.
  const became = useRef(new Map<string, string>());
  const saves = useRef(new Map<string, Promise<SocialPostDTO | null>>());
  const { drafts, setDrafts, store } = useDrafts(planner.draftsKey, () => error("Drafts aren't being kept", "This browser's storage is full or switched off. Save the ones you want."));

  useEffect(() => {
    // Only a touch device: a desktop's share menu is a detour from copy and paste.
    const probe = new File([""], "a.png", { type: "image/png" });
    setCanShare(window.matchMedia("(pointer: coarse)").matches && !!navigator.canShare?.({ files: [probe] }));
  }, []);

  const retry = () => void saved.retry().catch((e: unknown) => error("Still not saved", e instanceof Error ? e.message : undefined));
  // The open post says so itself; anything else would look done when it isn't.
  const quiet = useRef(false);
  quiet.current = open !== null;
  const told = useRef(false);
  useEffect(() => {
    if (saved.state === "idle") told.current = false;
    if (saved.state !== "failed" || quiet.current || told.current) return;
    told.current = true;
    toast({ variant: "error", title: "That change didn't save", description: "It's still here. Check your connection, then try again from the top of the page." });
  }, [saved.state, toast]);

  // A planner left open overnight should still know what day it is.
  useEffect(() => {
    const check = () => setToday(localToday());
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);

  const todo = useMemo(() => posts.filter((p) => !p.postedAt).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9")), [posts]);
  const done = useMemo(() => posts.filter((p) => p.postedAt).sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? "")), [posts]);

  // The newest value, for posts that arrive while others are still being written.
  const latest = useRef({ drafts, todo });
  latest.current = { drafts, todo };
  const nextDate = () => nextPostingDates(today, profile.days, [...latest.current.drafts, ...latest.current.todo].map((p) => p.date), 1)[0] ?? null;

  const addDraft = useCallback(
    (post: SocialPostFields): string => {
      const key = crypto.randomUUID();
      setDrafts((d) => [{ ...post, key }, ...d].slice(0, MAX_DRAFTS));
      return key;
    },
    [setDrafts],
  );

  /** `on` puts it on a day someone picked in the calendar. */
  const write = async ({ count, ...ask }: WriteAsk, on?: string) => {
    if (drafts.length + count > MAX_DRAFTS) return error("That's a lot of drafts", "Save or discard some first.");
    setWriting(count);
    const used = drafts.flatMap((d) => [d.text.split("\n")[0], d.slides[0].head]).map((s) => s.slice(0, 200)).slice(0, 60);
    const batch = new Set<string>();
    let ok = 0;
    let why = "";
    await Promise.all(
      Array.from({ length: count }, async (_, slot) => {
        try {
          const { post } = await writeSocialPost(forId, { ...ask, slot, used });
          const date = on ?? nextDate();
          const draft = { ...post, date, key: crypto.randomUUID() };
          // Straight away, so the next one to arrive doesn't take the same day.
          latest.current = { ...latest.current, drafts: [draft, ...latest.current.drafts] };
          // The newest batch goes on top, in date order: each lands after the last one to arrive.
          setDrafts((d) => {
            const at = d.filter((x) => batch.has(x.key)).length;
            batch.add(draft.key);
            return [...d.slice(0, at), draft, ...d.slice(at)];
          });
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

  /** The three questions, answered: keep them, then write the first posts. */
  const start = async (p: SocialProfileDTO) => {
    try {
      await saveProfile.mutateAsync(p);
    } catch (e) {
      return error("That didn't save", e instanceof Error ? e.message : undefined);
    }
    await write({ topic: "", brief: "", carousel: false, count: FIRST_POSTS });
  };

  const blank = (on?: string) =>
    setOpen(
      addDraft({ date: on ?? nextDate(), about: "", strength: "", text: "", comment: profile.link, check: "", carousel: false, slides: [{ kind: "say", brand: "house", tone: 0, head: "Your question?", items: ["Yes.", "But…", ""] }] }),
    );

  /** Change a draft or a saved post, as it is now rather than as it was when this was asked for. */
  const edit = (id: string, how: PostChange) => {
    if (store.get().some((d) => d.key === id))
      setDrafts((all) =>
        all.map((d) => {
          if (d.key !== id) return d;
          const patch = typeof how === "function" ? how(d) : how;
          return patch ? { ...d, ...patch } : d;
        }),
      );
    else saved.change(became.current.get(id) ?? id, how);
  };

  const save = (d: SocialDraft): Promise<SocialPostDTO | null> => {
    const had = saves.current.get(d.key);
    if (had) return had;
    const mine = saveOnce(d).finally(() => saves.current.delete(d.key));
    saves.current.set(d.key, mine);
    return mine;
  };
  const saveOnce = async (d: SocialDraft): Promise<SocialPostDTO | null> => {
    if (!d.text.trim()) {
      error("Write something first");
      return null;
    }
    try {
      const sent = fieldsOf(d);
      const made = await saved.create(sent);
      // Anything typed while it was saving goes to the saved post too.
      const now = store.get().find((x) => x.key === d.key);
      became.current.set(d.key, made.id);
      if (now && JSON.stringify(fieldsOf(now)) !== JSON.stringify(sent)) saved.change(made.id, fieldsOf(now));
      setDrafts((all) => all.filter((x) => x.key !== d.key));
      setOpen((o) => (o === d.key ? made.id : o));
      return made;
    } catch (e) {
      error("That didn't save", e instanceof Error ? e.message : undefined);
      return null;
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

  /** Ready the image and open LinkedIn, inside the click so the browser allows both; the guide says what's next. */
  const go = async (id: string, post: SocialPostFields) => {
    if (!post.text.trim()) return error("Write something first");
    setOpen(null);
    setGuide({ id, sharing: canShare, sent: null });
    const sent = await (canShare ? actions.share(post) : actions.openLinkedIn(post));
    setGuide((g) => (g?.id === id ? { ...g, sent } : g));
  };
  const finish = async () => {
    const draft = drafts.find((d) => d.key === guide?.id);
    const kept = posts.find((p) => p.id === (became.current.get(guide?.id ?? "") ?? guide?.id));
    if (draft) {
      const made = await save(draft);
      if (!made) return;
      setPosted(made, true);
    } else if (kept) setPosted(kept, true);
    setGuide(null);
  };
  const again = (p: SocialPostDTO) => {
    setOpen(addDraft({ ...fieldsOf(p), date: nextDate() }));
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
  // The instant a draft becomes a saved post, it is in neither list. Hold it, or the editor would
  // close and open again under someone still typing.
  const held = useRef<SocialPostFields | undefined>(undefined);
  held.current = openDraft ?? openPost ?? (open && [...became.current].some((pair) => pair.includes(open)) ? held.current : undefined);
  const editing = held.current;
  const up = nextUp(todo, today);
  const shown = view === "posted" ? done : todo.filter((p) => p.id !== up?.id);
  const guided = guide ? (drafts.find((d) => d.key === guide.id) ?? posts.find((p) => p.id === (became.current.get(guide.id) ?? guide.id))) : undefined;
  // Someone who already has posts has found their way in, whether or not they saved any facts.
  const starting = !planner.started && !skipped && !posts.length && !drafts.length && writing === 0;
  const onCalendar: CalendarPost[] = [
    ...drafts.map((d) => ({ ...inCalendar(d), id: d.key, state: "draft" as const })),
    ...posts.map((p) => ({ ...inCalendar(p), id: p.id, state: p.postedAt ? ("posted" as const) : ("planned" as const) })),
  ];
  // One editor from draft to saved post, so saving never takes the cursor away.
  const editorKey = [...became.current].find(([, id]) => id === open)?.[0] ?? open;

  return (
    <div className="space-y-5">
      {saved.state === "failed" && !editing ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[10px] bg-[var(--warning-50)] p-4 text-sm text-[var(--text-1)]">
          <ExclamationTriangleIcon className="size-5 shrink-0 text-[var(--warning-text)]" aria-hidden />
          <p className="min-w-0 flex-1">Your last change isn&apos;t saved yet. Keep this page open.</p>
          <Button onClick={retry}>Try again</Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {planner.people.length > 1 ? (
            <select aria-label="Whose planner" className="app-select !w-auto max-w-full" value={owner.id} onChange={(e) => onOwner(e.target.value)}>
              {planner.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.waiting ? `${p.name} (${p.waiting} to post)` : p.name}
                </option>
              ))}
            </select>
          ) : null}
          <p className="text-sm text-[var(--text-3)]">Posts and images to copy into LinkedIn.{planner.people.length > 1 ? "" : " Only you and Super Admins can see them."}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button leadingIcon={<AdjustmentsHorizontalIcon className="size-4" />} onClick={() => setSettings(true)}>
            Voice and facts
          </Button>
          <Button leadingIcon={<PlusIcon className="size-4" />} onClick={() => blank()}>
            Write my own
          </Button>
        </div>
      </div>

      {up ? (
        <NextUp
          key={`next-${up.id}`}
          post={up}
          today={today}
          forId={owner.id}
          actions={actions}
          canShare={canShare}
          onOpen={() => setOpen(up.id)}
          onGo={() => void go(up.id, up)}
          onPosted={() => setPosted(up, true)}
        />
      ) : null}

      {starting ? (
        <StartHere planner={planner} busy={saveProfile.isPending} onStart={(p) => void start(p)} onSkip={planner.hasFacts ? () => setSkipped(true) : undefined} />
      ) : planner.hasFacts ? (
        <WritePanel number={up ? "02" : "01"} topics={profile.topics} busy={writing > 0} onWrite={(a) => void write(a)} />
      ) : (
        <div className="app-card flex flex-wrap items-center justify-between gap-3 rounded-[10px] p-4">
          <p className="text-sm text-[var(--text-2)]">Add a few facts and posts can be written for you, with images to match.</p>
          <Button variant="primary" onClick={() => setSettings(true)}>
            Add facts
          </Button>
        </div>
      )}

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
                today={today}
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
            { value: "calendar", label: "Calendar" },
          ]}
        />
        {view === "calendar" ? (
          <SocialCalendar
            posts={onCalendar}
            days={profile.days}
            today={today}
            forId={owner.id}
            canWrite={planner.hasFacts && writing === 0}
            onOpen={setOpen}
            onMove={(id, date) => edit(id, { date })}
            onWrite={(date) => void write({ topic: "", brief: "", carousel: false, count: 1 }, date)}
            onBlank={blank}
          />
        ) : shown.length ? (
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
                today={today}
                onOpen={() => setOpen(p.id)}
                onGo={() => void go(p.id, p)}
                onAgain={() => again(p)}
                onPosted={() => setPosted(p, !p.postedAt)}
                onDelete={() => void remove(p)}
              />
            ))}
          </div>
        ) : (
          <p className="app-card rounded-[10px] p-5 text-sm text-[var(--text-3)]">{view === "posted" ? "Posts you mark as posted move here." : up ? "Nothing else planned after that one." : "Nothing planned yet. Saved posts show here in date order."}</p>
        )}
      </section>

      {editing ? (
        <PostEditor
          key={`edit-${editorKey}`}
          post={editing}
          planner={planner}
          actions={actions}
          canShare={canShare}
          status={
            openDraft ? "Draft, only in this browser" : saved.state === "saving" ? "Saving…" : saved.state === "failed" ? (
              <>
                Your last change didn&apos;t save.{" "}
                <Button variant="link" onClick={retry}>
                  Try again
                </Button>
              </>
            ) : (
              "Changes save by themselves"
            )
          }
          onChange={(how) => edit(open!, how)}
          onClose={() => {
            // A blank one nobody wrote in isn't worth keeping.
            if (openDraft && !openDraft.text.trim() && openDraft.slides[0].head === "Your question?") setDrafts((all) => all.filter((d) => d.key !== openDraft.key));
            setOpen(null);
          }}
          onGo={() => void go(open!, editing)}
          onSave={openDraft ? async () => void ((await save(openDraft)) && success("Saved to planner")) : undefined}
          onAddPhoto={addPhoto}
        />
      ) : null}

      {guide && guided ? (
        <PostGuide key={`guide-${guide.id}`} post={guided} sent={guide.sent} sharing={guide.sharing} actions={actions} onShare={() => void go(guide.id, guided)} onDone={finish} onClose={() => setGuide(null)} />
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

const inCalendar = (p: SocialPostFields) => ({ date: p.date, title: p.text.split("\n")[0].trim() || "Nothing written yet", art: p.slides[0], pages: p.carousel ? p.slides.length : 1 });

const NONE: SocialDraft[] = [];

/** Drafts in this browser, kept outside the page: see `draftStore`. */
function useDrafts(key: string, onLost: () => void) {
  const store = draftStore(key);
  const drafts = useSyncExternalStore(store.subscribe, store.get, () => NONE);
  const lost = useSyncExternalStore(store.subscribe, store.lost, () => false);
  const say = useRef(onLost);
  say.current = onLost;
  useEffect(() => {
    if (lost) say.current();
  }, [lost]);
  useEffect(() => {
    const elsewhere = (e: StorageEvent) => e.key === key && store.reload();
    window.addEventListener("pagehide", store.flush);
    window.addEventListener("storage", elsewhere);
    return () => {
      window.removeEventListener("storage", elsewhere);
      window.removeEventListener("pagehide", store.flush);
      store.flush();
    };
  }, [key, store]);
  return { drafts, setDrafts: store.set, store };
}
