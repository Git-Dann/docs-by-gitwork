"use client";

/**
 * The first thing someone sees on a planner nobody has set up (§471): three short questions, then
 * their first posts. It saves the same profile as "Voice and facts", so nothing here is separate.
 */

import { useState } from "react";
import { SparklesIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/format";
import { START_TOPICS } from "@/lib/social/house";
import type { SocialPlannerDTO, SocialProfileDTO } from "@/types/social";

export const FIRST_POSTS = 3;

/** What they said goes above what the business already lets everyone say. */
export function startProfile(before: SocialProfileDTO, a: { role: string; about: string; topics: string[] }): SocialProfileDTO {
  return { ...before, role: a.role.trim(), topics: a.topics, facts: [a.about.trim(), before.facts].filter(Boolean).join("\n").slice(0, 12_000) };
}

export function StartHere({ planner, busy, onStart, onSkip }: { planner: SocialPlannerDTO; busy: boolean; onStart: (p: SocialProfileDTO) => void; /** Only when posts can be written without this. */ onSkip?: () => void }) {
  const choices = [...new Set([...START_TOPICS, ...planner.profile.topics])];
  const [role, setRole] = useState(planner.suggestedRole || planner.profile.role);
  const [about, setAbout] = useState("");
  const [topics, setTopics] = useState<string[]>(START_TOPICS.slice(0, 3));
  const first = planner.owner.name.split(" ")[0];
  const label = "block text-sm font-medium text-[var(--text-1)]";
  // Without the business's own facts there is nothing to write from until they add some.
  const needsAbout = !planner.hasFacts && !about.trim();

  return (
    <section className="widget-card" aria-label="Start here">
      <div className="widget-header">
        <span className="widget-header-label">01 {"// START HERE"}</span>
      </div>
      <form
        className="space-y-5 p-4 sm:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          onStart(startProfile(planner.profile, { role, about, topics }));
        }}
      >
        <p className="text-sm text-[var(--text-2)]">{planner.mine ? "Three quick questions, then your first posts are written for you." : `Three quick questions about ${first}, then their first posts are written.`}</p>
        <div className="space-y-1.5">
          <label htmlFor="start-role" className={label}>
            {planner.mine ? "What do you do?" : `What does ${first} do?`}
          </label>
          <input id="start-role" className="app-input w-full sm:max-w-md" maxLength={160} value={role} onChange={(e) => setRole(e.target.value)} placeholder="Frontend developer at…" />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="start-about" className={label}>
            {planner.mine ? "What are you good at, or proud of?" : `What is ${first} good at, or proud of?`}
          </label>
          <textarea id="start-about" className="app-input min-h-[96px] w-full resize-y" maxLength={3000} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="Rough notes are fine. What you've built, what you've learned, how you like to work…" />
          <p className="text-xs leading-relaxed text-[var(--text-3)]">Posts are public, so leave out client names and anything private.</p>
        </div>
        <fieldset className="space-y-2">
          <legend className={label}>{planner.mine ? "What do you want to talk about?" : "What should they talk about?"}</legend>
          <div className="flex flex-wrap gap-2">
            {choices.map((t) => {
              const on = topics.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setTopics(on ? topics.filter((x) => x !== t) : [...topics, t])}
                  className={cn(
                    "min-h-9 rounded-full border px-3 text-sm transition",
                    on ? "border-[var(--brand-600)] bg-[var(--brand-50)] font-medium text-[var(--brand-600)]" : "border-[var(--border-1)] bg-[var(--surface-0)] text-[var(--text-2)] hover:bg-[var(--surface-1)]",
                  )}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" loading={busy} disabled={needsAbout || !topics.length} leadingIcon={<SparklesIcon className="size-4" />}>
            {planner.mine ? `Write my first ${FIRST_POSTS} posts` : `Write their first ${FIRST_POSTS} posts`}
          </Button>
          {onSkip ? (
            <Button variant="tertiary" disabled={busy} onClick={onSkip}>
              Skip
            </Button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
