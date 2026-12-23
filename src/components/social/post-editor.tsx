"use client";

/**
 * A post opened up (§444): the image on the left as it will look, its words and the post on the
 * right. Every change shows in the image straight away. One image or a carousel is a switch: the
 * carousel is cut from the post itself, so switching costs nothing, and switching back keeps the
 * pages in case you change your mind.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownTrayIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowTopRightOnSquareIcon,
  ClipboardDocumentIcon,
  ExclamationTriangleIcon,
  EyeIcon,
  PhotoIcon,
  PlusIcon,
  ShareIcon,
  SparklesIcon,
  Squares2X2Icon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Modal } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/format";
import { changeSocialPost, type PostChange } from "@/hooks/use-social";
import { useTyped } from "@/hooks/use-typed";
import { carouselFrom } from "@/lib/social/carousel";
import { headWords, retype, toggleWord } from "@/lib/social/headline";
import { coversFor, MAX_HEAD, MAX_ITEMS, MAX_SLIDES, scene, type SceneKind } from "@/lib/social/scenes";
import type { SocialArt, SocialPlannerDTO, SocialPostFields } from "@/types/social";
import { ArtImage } from "./art-image";
import { ChangeWords } from "./change-words";
import { plainHead } from "./draw";
import { FeedPreview } from "./feed-preview";
import { PictureGrid } from "./picture-grid";
import { pagesOf, type PostActions } from "./post-actions";

const FORMATS = [
  { value: "one", label: "1 image" },
  { value: "carousel", label: "Carousel" },
] as const;

const TONES = [
  { value: "0", label: "Dark" },
  { value: "1", label: "Bright" },
  { value: "2", label: "Light" },
] as const;

/** Shorter than this may be notes for a post rather than the post. */
const NOTES = 300;

/** On a phone the footer is two even columns, and an odd last button fills its row. */
const wide = "col-span-2 sm:col-auto";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const swap = (slides: SocialArt[], at: number, art: SocialArt) => slides.map((s, i) => (i === at ? art : s));
/** Both notes: a new picture says nothing about a name in the words. */
const bothChecks = (a: string, b: string) => (!b || a.includes(b) ? a : a ? `${a} ${b}` : b).slice(0, 500);
/** An Undo that would throw away something newer says so instead. */
const EDITED = "You've changed it since, so it was left as it is.";
const label = "text-xs font-medium text-[var(--text-2)]";

export function PostEditor({
  post,
  planner,
  actions,
  canShare,
  status,
  onChange,
  onClose,
  onGo,
  onSave,
  onAddPhoto,
}: {
  post: SocialPostFields;
  planner: SocialPlannerDTO;
  actions: PostActions;
  canShare: boolean;
  /** "Saved", "Saving…" and so on, or that it is only a draft. */
  status: ReactNode;
  /** Give a function for anything that finishes later, so it works on the post as it is by then. */
  onChange: (change: PostChange) => void;
  onClose: () => void;
  /** Take it to LinkedIn, or the phone's share sheet. */
  onGo: () => void;
  /** Only for a draft. */
  onSave?: () => Promise<void>;
  onAddPhoto: (file: File) => Promise<string>;
}) {
  const forId = planner.owner.id;
  const { undo, error } = useToast();
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const blank = useRef(!post.text.trim());
  // Straight into an empty post. A frame later, because the dialog focuses its close button first.
  useEffect(() => {
    if (!blank.current) return;
    const f = requestAnimationFrame(() => textRef.current?.focus());
    return () => cancelAnimationFrame(f);
  }, []);
  // The words each picture had, so trying another and coming back loses nothing.
  const kept = useRef(new Map<string, string[]>());
  const fileRef = useRef<HTMLInputElement>(null);
  const run = (id: string, f: () => Promise<unknown>) => async () => {
    setBusy(id);
    try {
      await f();
    } finally {
      setBusy(null);
    }
  };

  const pages = pagesOf(post);
  const page = Math.min(at, pages.length - 1);
  const art = pages[page];
  const info = scene(art.kind);
  const carousel = post.carousel;

  /** Do it if the post allows, or say why not: for an Undo pressed after more edits. */
  const undoing = (how: (now: SocialPostFields) => Partial<SocialPostFields> | null) => () => {
    let done = false;
    onChange((now) => {
      const patch = how(now);
      done = !!patch;
      return patch;
    });
    if (!done) throw new Error(EDITED);
  };

  const setSlides = (slides: SocialArt[]) => onChange({ slides });
  const setArt = (patch: Partial<SocialArt>) => onChange((now) => ({ slides: now.slides.map((s, i) => (i === page ? { ...s, ...patch } : s)) }));
  /** Brand and background belong to the whole set, or a carousel looks like three posts. */
  const setAll = (patch: Partial<SocialArt>) => onChange((now) => ({ slides: now.slides.map((s) => ({ ...s, ...patch })) }));

  const setFormat = (v: "one" | "carousel") => {
    setAt(0);
    if (v === "one") onChange({ carousel: false });
    else onChange({ carousel: true, slides: post.slides.length > 1 ? post.slides : carouselFrom(post.slides[0], post.text) });
  };
  const remake = () => {
    const before = post.slides;
    const made = carouselFrom(post.slides[0], post.text);
    setSlides(made);
    setAt(0);
    undo("Pages made again from the post", undoing((now) => (same(now.slides, made) ? { slides: before } : null)));
  };
  const move = (by: -1 | 1) => {
    const next = [...post.slides];
    [next[page], next[page + by]] = [next[page + by], next[page]];
    setSlides(next);
    setAt(page + by);
  };
  const addPage = () => {
    const made: SocialArt = { kind: "point", brand: art.brand, tone: art.tone, head: "Your next point", items: ["Say it in one sentence."] };
    const where = art.kind === "close" ? page : page + 1;
    setSlides([...post.slides.slice(0, where), made, ...post.slides.slice(where)]);
    setAt(where);
  };
  const removePage = () => {
    setSlides(post.slides.filter((_, i) => i !== page));
    setAt(Math.max(0, page - 1));
    undo("Page removed", undoing((now) => (now.slides.length < MAX_SLIDES ? { slides: [...now.slides.slice(0, page), art, ...now.slides.slice(page)] } : null)));
  };
  /** This image as another picture: its own words from last time, or that picture's sample ones. */
  const artAs = (kind: SceneKind): SocialArt => ({
    ...art,
    kind,
    items: kept.current.get(`${page}:${kind}`) ?? scene(kind).sample,
    ...(scene(kind).ownPhoto && !art.photo ? { photo: planner.photos[0]?.id ?? null } : {}),
  });
  const pick = (kind: SceneKind) => {
    if (kind === art.kind) return;
    kept.current.set(`${page}:${art.kind}`, art.items);
    setArt(artAs(kind));
  };

  const change = async (what: "words" | "picture", ask: string): Promise<boolean> => {
    const { text, check } = post;
    setBusy(`ai-${what}`);
    try {
      const got = await changeSocialPost(forId, { what, ask, text, art });
      // Only over what it was asked about: it may have been closed, reopened and edited since.
      const swapIn = (now: SocialPostFields): Partial<SocialPostFields> | null => {
        const checks = got.check ? { check: bothChecks(now.check, got.check) } : {};
        if (got.text) return now.text === text ? { text: got.text, ...checks } : null;
        return got.art && same(now.slides[page], art) ? { slides: swap(now.slides, page, got.art), ...checks } : null;
      };
      const swapOut = (now: SocialPostFields): Partial<SocialPostFields> | null => {
        if (got.text) return now.text === got.text ? { text, check } : null;
        return got.art && same(now.slides[page], got.art) ? { slides: swap(now.slides, page, art), check } : null;
      };
      try {
        undoing(swapIn)();
      } catch {
        error("Your own change was kept", "You edited the post while the new version was being written.");
        return false;
      }
      undo(what === "words" ? "Post changed" : "New picture", undoing(swapOut), { variant: "success" });
      return true;
    } catch (e) {
      error("That didn't change", e instanceof Error ? e.message : undefined);
      return false;
    } finally {
      setBusy(null);
    }
  };
  const working = busy === "ai-words" || busy === "ai-picture";
  // A photo or a new picture on its way is for the page it was asked for, so pages stay put.
  const placing = busy === "photo" || busy === "ai-picture";

  const words = useTyped(post.text, (text) => onChange({ text }));
  const comment = useTyped(post.comment, (c) => onChange({ comment: c }));
  const about = useTyped(post.about, (a) => onChange({ about: a }));
  const head = useTyped(plainHead(art.head), (typed) => {
    const next = retype(art.head, typed).slice(0, MAX_HEAD);
    setArt({ head: next });
    return plainHead(next);
  });
  const items = useTyped(art.items.join("\n"), (typed) => {
    const next = info.inside
      ? [typed.replace(/\n/g, " ").slice(0, 200)]
      : typed
          .split("\n")
          .slice(0, MAX_ITEMS)
          .map((l) => l.slice(0, 200));
    setArt({ items: next });
    return next.join("\n");
  });

  const covers = coversFor(planner.profile.packs, planner.photos.length > 0);
  // The one in use always shows, even if its pack was switched off since.
  const kinds: SceneKind[] = art.kind === "point" || art.kind === "close" || covers.includes(art.kind) ? covers : [art.kind, ...covers];
  const picking = choosing && !info.inside;
  // The first page is the hook, so it stays first; the pages after it can go anywhere.
  const middle = carousel && page > 0;

  return (
    <Modal open onClose={onClose} title={planner.owner.name ? `Post for ${planner.owner.name}` : "Post"} panelClassName="app-dialog-fixed !h-[88vh] !max-h-[920px] w-full max-w-5xl">
      <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto p-4 sm:p-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        {/* The image */}
        <div className="min-w-0 space-y-3 lg:sticky lg:top-0 lg:self-start">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented label="How many images" options={FORMATS} value={carousel ? "carousel" : "one"} onChange={setFormat} />
            {carousel ? (
              <Button variant="link" className="!text-xs" disabled={placing} onClick={remake}>
                Make again from the post
              </Button>
            ) : null}
          </div>
          {/* Keyed by page: a new page draws at once, and never shows the last one while it does. */}
          {reading ? (
            <FeedPreview post={post} name={planner.owner.name} role={planner.profile.role}>
              <ArtImage key={page} art={art} page={page + 1} pages={pages.length} forId={forId} />
            </FeedPreview>
          ) : (
            <ArtImage key={page} art={art} page={page + 1} pages={pages.length} forId={forId} className="rounded-[10px]" />
          )}

          {info.inside ? null : (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  void run("photo", async () => {
                    const photo = await onAddPhoto(f);
                    onChange((now) => ({ slides: now.slides.map((s, i) => (i === page ? { ...s, kind: scene(s.kind).ownPhoto ? s.kind : "photo", photo } : s)) }));
                  })().catch(() => {});
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button size="xs" leadingIcon={<Squares2X2Icon className="size-4" />} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
                  {choosing ? "Close pictures" : "Choose a picture"}
                </Button>
                {planner.canWrite ? (
                  <Button size="xs" leadingIcon={<SparklesIcon className="size-4" />} loading={busy === "ai-picture"} disabled={working || !post.text.trim()} onClick={() => void change("picture", "")}>
                    New idea
                  </Button>
                ) : null}
                <Button size="xs" leadingIcon={<PhotoIcon className="size-4" />} loading={busy === "photo"} onClick={() => fileRef.current?.click()}>
                  My photo
                </Button>
              </div>
            </>
          )}
          {info.ownPhoto ? (
            <div className="space-y-1">
              <p className={label}>Photo</p>
              <div className="flex flex-wrap gap-2">
                {planner.photos.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={art.photo === p.id}
                    aria-label={`Use ${p.name || "photo"}`}
                    onClick={() => setArt({ photo: p.id })}
                    className={cn("size-16 overflow-hidden rounded-[6px] border-2", art.photo === p.id ? "border-[var(--brand-600)]" : "border-transparent")}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/social/photos/${p.id}`} alt="" className="size-full object-cover" loading="lazy" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {carousel ? (
            <>
              <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Pages">
                {pages.map((s, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={i === page}
                    aria-label={`Page ${i + 1}`}
                    onClick={() => setAt(i)}
                    className={cn("w-16 shrink-0 overflow-hidden rounded-[6px] border-2", i === page ? "border-[var(--brand-600)]" : "border-transparent")}
                  >
                    <ArtImage art={s} page={i + 1} pages={pages.length} forId={forId} />
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="xs" leadingIcon={<PlusIcon className="size-4" />} onClick={addPage} disabled={placing || pages.length >= MAX_SLIDES}>
                  Add page
                </Button>
                <Button size="xs" leadingIcon={<ArrowLeftIcon className="size-4" />} onClick={() => move(-1)} disabled={placing || !middle || page < 2}>
                  Earlier
                </Button>
                <Button size="xs" leadingIcon={<ArrowRightIcon className="size-4" />} onClick={() => move(1)} disabled={placing || !middle || page >= pages.length - 1}>
                  Later
                </Button>
                <Button size="xs" leadingIcon={<TrashIcon className="size-4" />} onClick={removePage} disabled={placing || !middle || pages.length <= 2}>
                  Remove page
                </Button>
              </div>
            </>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {carousel ? (
              <Button size="xs" leadingIcon={<PhotoIcon className="size-4" />} loading={busy === "copy"} onClick={run("copy", () => actions.copyImage(post, page))}>
                Copy this page
              </Button>
            ) : null}
            <Button size="xs" leadingIcon={<EyeIcon className="size-4" />} aria-pressed={reading} onClick={() => setReading(!reading)}>
              {reading ? "Close preview" : "Preview"}
            </Button>
            <Button size="xs" leadingIcon={<ArrowDownTrayIcon className="size-4" />} loading={busy === "down"} onClick={run("down", () => (carousel ? actions.downloadAll(post) : actions.downloadImage(post, page)))}>
              {carousel ? "All pages as images" : "Download"}
            </Button>
          </div>
        </div>

        {/* The words, or the pictures to choose from while the image beside them changes */}
        {picking ? (
          <section className="min-w-0 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-1)]">Choose a picture</h3>
              <Button size="xs" variant="primary" onClick={() => setChoosing(false)}>
                Done
              </Button>
            </div>
            <PictureGrid key={`${page}:${art.brand}:${art.tone}`} art={art} kinds={kinds} artFor={artAs} forId={forId} onPick={pick} />
          </section>
        ) : null}
        <div className={cn("min-w-0 space-y-6", picking && "hidden")}>
          {post.check ? (
            <div className="flex items-start gap-2 rounded-[6px] bg-[var(--warning-50)] p-3 text-sm text-[var(--text-1)]">
              <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-[var(--warning-text)]" aria-hidden />
              <p className="flex-1 leading-relaxed">{post.check}</p>
              <Button variant="link" onClick={() => onChange({ check: "" })}>
                Checked
              </Button>
            </div>
          ) : null}

          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="social-text" className="text-sm font-semibold text-[var(--text-1)]">
                Post
              </label>
              <div className="flex items-center gap-2">
                <Button size="xs" leadingIcon={<ClipboardDocumentIcon className="size-4" />} onClick={() => actions.copyText(post.text, "Post")}>
                  Copy post
                </Button>
              </div>
            </div>
            <textarea
              id="social-text"
              className={cn("app-input min-h-[320px] w-full resize-y leading-relaxed", busy === "ai-words" && "opacity-60")}
              {...words}
              maxLength={3000}
              ref={textRef}
              placeholder={planner.canWrite ? "Rough notes are fine. Turn them into a post with the button below." : "What do you want to say?"}
              readOnly={busy === "ai-words"}
              aria-busy={busy === "ai-words"}
            />
            <p className="text-xs text-[var(--text-4)]">{post.text.length.toLocaleString("en-GB")} of 3,000 characters</p>
            {planner.canWrite && post.text.trim() ? <ChangeWords notes={post.text.length < NOTES} busy={busy === "ai-words"} disabled={working} onAsk={(ask) => change("words", ask)} /> : null}
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="social-comment" className="text-sm font-semibold text-[var(--text-1)]">
                First comment
              </label>
              <Button size="xs" leadingIcon={<ClipboardDocumentIcon className="size-4" />} disabled={!post.comment.trim()} onClick={() => actions.copyText(post.comment, "First comment")}>
                Copy comment
              </Button>
            </div>
            <textarea id="social-comment" className="app-input min-h-[72px] w-full resize-y" {...comment} maxLength={1250} />
          </section>

          <section className="space-y-3 border-t border-[var(--border-1)] pt-5">
            <h3 className="text-sm font-semibold text-[var(--text-1)]">{carousel ? `Page ${page + 1} of ${pages.length}` : "Image"}</h3>
            <div className="space-y-1">
              <label htmlFor="social-head" className={label}>
                {art.kind === "say" ? "Question at the top" : "Headline"}
              </label>
              <input id="social-head" key={`head-${page}`} className="app-input w-full" {...head} maxLength={MAX_HEAD - 20} />
              {art.head.trim() ? (
                <div className="flex flex-wrap items-center gap-1 pt-1" role="group" aria-label="Words in colour">
                  <span className="mr-1 text-xs text-[var(--text-4)]">Tap to colour:</span>
                  {headWords(art.head).map((w, i) => (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={w.on}
                      onClick={() => setArt({ head: toggleWord(art.head, i).slice(0, MAX_HEAD) })}
                      className={cn("rounded-[6px] px-2 py-0.5 text-xs transition", w.on ? "bg-[var(--brand-600)] text-white" : "bg-[var(--surface-2)] text-[var(--text-2)] hover:text-[var(--text-1)]")}
                    >
                      {w.word}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            {info.lines ? (
              <div className="space-y-1">
                <label htmlFor="social-items" className={label}>
                  {info.inside ? info.lines : "Words in the picture"}
                </label>
                <textarea
                  id="social-items"
                  key={`items-${page}`}
                  className="app-input min-h-[96px] w-full resize-y"
                  {...items}
                />
                {info.inside ? null : <p className="text-xs text-[var(--text-4)]">{info.lines}</p>}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              {planner.brands.length || art.brand !== "house" ? (
                <div className="space-y-1">
                  <label htmlFor="social-brand" className={label}>
                    Brand
                  </label>
                  <select id="social-brand" className="app-select w-full" value={art.brand} onChange={(e) => setAll({ brand: e.target.value })}>
                    <option value="house">Our own</option>
                    {planner.brands.map((b) => (
                      <option key={b.slug} value={b.slug}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              {info.ownColours && !carousel ? null : (
                <div className="space-y-1">
                  <p className={label}>Background</p>
                  <Segmented label="Background" options={TONES} value={String(art.tone) as "0" | "1" | "2"} onChange={(v) => setAll({ tone: Number(v) })} />
                </div>
              )}
            </div>
          </section>

          <section className="grid gap-3 border-t border-[var(--border-1)] pt-5 sm:grid-cols-2">
            <div className="space-y-1">
              <p className={label}>Day to post</p>
              <div className="flex items-center gap-1">
                <DatePicker value={post.date ?? ""} onChange={(v) => onChange({ date: v || null })} aria-label="Day to post" className="flex-1" />
                {post.date ? (
                  <Button variant="tertiary" size="icon-sm" aria-label="Clear the day" onClick={() => onChange({ date: null })}>
                    <XMarkIcon className="size-4" />
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="social-about" className={label}>
                About
              </label>
              <input id="social-about" className="app-input w-full" {...about} maxLength={60} />
            </div>
          </section>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--border-1)] p-4">
        <div className="text-xs text-[var(--text-3)]" role="status">
          {status}
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
          {carousel ? (
            <Button size="sm" leadingIcon={<ArrowDownTrayIcon className="size-4" />} loading={busy === "pdf"} onClick={run("pdf", () => actions.downloadPdf(post))}>
              Carousel
            </Button>
          ) : (
            <Button size="sm" leadingIcon={<PhotoIcon className="size-4" />} loading={busy === "copy"} onClick={run("copy", () => actions.copyImage(post, 0))}>
              Copy image
            </Button>
          )}
          <Button size="sm" leadingIcon={canShare ? <ShareIcon className="size-4" /> : <ArrowTopRightOnSquareIcon className="size-4" />} disabled={working || busy === "photo"} onClick={onGo} variant={onSave ? "secondary" : "primary"}>
            {canShare ? "Share" : "Open in LinkedIn"}
          </Button>
          {onSave ? (
            <Button size="sm" variant="primary" className={wide} loading={busy === "save"} onClick={run("save", onSave)}>
              Save to planner
            </Button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
