"use client";

/** What the writer knows about someone and may say for them (§444), plus their photos and days. */

import { useRef, useState } from "react";
import { PhotoIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { PACKS } from "@/lib/social/scenes";
import type { SocialPlannerDTO, SocialProfileDTO } from "@/types/social";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const flip = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function ProfileDialog({
  planner,
  saving,
  onSave,
  onClose,
  onAddPhoto,
  onRemovePhoto,
}: {
  planner: SocialPlannerDTO;
  saving: boolean;
  onSave: (p: SocialProfileDTO) => Promise<void>;
  onClose: () => void;
  onAddPhoto: (f: File) => Promise<string>;
  onRemovePhoto: (id: string) => void;
}) {
  const [p, setP] = useState(planner.profile);
  const [topics, setTopics] = useState(planner.profile.topics.join("\n"));
  const [adding, setAdding] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const { error } = useToast();
  const set = (patch: Partial<SocialProfileDTO>) => setP((x) => ({ ...x, ...patch }));

  const field = "text-sm font-medium text-[var(--text-1)]";
  const help = "text-xs leading-relaxed text-[var(--text-3)]";

  return (
    <Modal open onClose={onClose} title={`Voice and facts: ${planner.owner.name}`} panelClassName="app-dialog-fixed w-full max-w-2xl">
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          const list = [...new Set(topics.split("\n").map((t) => t.trim()).filter(Boolean))];
          if (list.length > 20 || list.some((t) => t.length > 60)) return error("Keep subjects short", "Up to 20, each under 60 characters.");
          void onSave({ ...p, topics: list, link: p.link.trim() });
        }}
      >
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
          <div className="space-y-1.5">
            <label htmlFor="sp-facts" className={field}>
              Facts
            </label>
            <p className={help}>One per line. The writer uses only these, so leave out anything that isn&apos;t public.</p>
            <textarea id="sp-facts" className="app-input min-h-[200px] w-full resize-y leading-relaxed" maxLength={12000} value={p.facts} onChange={(e) => set({ facts: e.target.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="sp-role" className={field}>
                Who they are
              </label>
              <input id="sp-role" className="app-input w-full" maxLength={160} value={p.role} onChange={(e) => set({ role: e.target.value })} placeholder="Co-founder of…" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sp-link" className={field}>
                Link for the first comment
              </label>
              <input id="sp-link" type="url" className="app-input w-full" maxLength={300} value={p.link} onChange={(e) => set({ link: e.target.value })} placeholder="https://" />
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="sp-voice" className={field}>
              How they sound
            </label>
            <textarea id="sp-voice" className="app-input min-h-[72px] w-full resize-y" maxLength={1000} value={p.voice} onChange={(e) => set({ voice: e.target.value })} placeholder="Direct, honest, a bit dry. Talks to…" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="sp-topics" className={field}>
              Subjects
            </label>
            <p className={help}>One per line. Posts are shared out between them.</p>
            <textarea id="sp-topics" className="app-input min-h-[96px] w-full resize-y" value={topics} onChange={(e) => setTopics(e.target.value)} />
          </div>

          <fieldset className="space-y-2">
            <legend className={field}>Days they post</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {WEEK.map((d) => (
                <label key={d} className="flex items-center gap-2 text-sm text-[var(--text-2)]">
                  <input type="checkbox" checked={p.days.includes(d)} onChange={() => set({ days: flip(p.days, d) })} />
                  {DAYS[d]}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <p className={field}>Photos</p>
            <p className={help}>Theirs to use as images. Your business&apos;s admins can see them too.</p>
            <div className="flex flex-wrap items-center gap-2">
              {planner.photos.map((ph) => (
                <div key={ph.id} className="relative size-20 overflow-hidden rounded-[6px]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/social/photos/${ph.id}`} alt={ph.name} className="size-full object-cover" loading="lazy" />
                  <button type="button" aria-label={`Remove ${ph.name || "photo"}`} onClick={() => onRemovePhoto(ph.id)} className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-[6px] bg-black/70 text-white">
                    <XMarkIcon className="size-4" />
                  </button>
                </div>
              ))}
              <input
                ref={file}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setAdding(true);
                  await onAddPhoto(f).catch(() => {});
                  setAdding(false);
                }}
              />
              <Button size="sm" loading={adding} leadingIcon={<PhotoIcon className="size-4" />} onClick={() => file.current?.click()}>
                Add photo
              </Button>
            </div>
          </div>

          {planner.packs.length ? (
            <fieldset className="space-y-2">
              <legend className={field}>Extra pictures</legend>
              {planner.packs.map((k) => (
                <label key={k} className="flex items-center gap-2 text-sm text-[var(--text-2)]">
                  <input type="checkbox" checked={p.packs.includes(k)} onChange={() => set({ packs: flip(p.packs, k) })} />
                  {PACKS[k]}
                </label>
              ))}
            </fieldset>
          ) : null}

          {planner.brands.length ? (
            <fieldset className="space-y-2">
              <legend className={field}>Clients they post about</legend>
              <p className={help}>The writer can sign an image with these clients&apos; colours and logo.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {planner.brands.map((b) => (
                  <label key={b.slug} className="flex items-center gap-2 text-sm text-[var(--text-2)]">
                    <input type="checkbox" checked={p.brands.includes(b.slug)} onChange={() => set({ brands: flip(p.brands, b.slug) })} />
                    {b.name}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-1)] p-4">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
