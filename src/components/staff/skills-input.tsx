"use client";

/**
 * Skills as chips: type and press Enter, paste a list with commas, or tap an idea that suits the
 * job. What's typed but not yet added is the caller's (`text`), so Save can include it.
 */
import { useRef } from "react";
import { PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { SKILL_LIMITS, cleanSkills, parseSkills, skillIdeas } from "@/lib/profile-skills";

export function SkillsInput({
  skills,
  text,
  job,
  onChange,
  onText,
}: {
  skills: string[];
  text: string;
  /** Job title and headline, for the ideas. */
  job: string;
  onChange: (skills: string[]) => void;
  onText: (text: string) => void;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  const full = skills.length >= SKILL_LIMITS.count;
  const ideas = full ? [] : skillIdeas(job, skills);

  function add(raw: string) {
    onChange(cleanSkills([...skills, ...parseSkills(raw)]));
    onText("");
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-[12px] font-medium text-[var(--text-2)]" htmlFor="pp-skills">
          Skills
        </label>
        <div
          className="mt-1 flex min-h-[96px] cursor-text flex-wrap content-start items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] p-2 focus-within:border-[var(--brand-500)]"
          onClick={(e) => {
            if (e.target === e.currentTarget) ref.current?.focus();
          }}
        >
          {skills.map((s) => (
            <span key={s} className="inline-flex max-w-full items-center gap-1 rounded-[6px] border border-[var(--border-1)] bg-[var(--surface-1)] py-1 pl-2.5 pr-1 text-[13px] text-[var(--text-1)]">
              <span className="min-w-0 truncate" title={s}>
                {s}
              </span>
              <button
                type="button"
                aria-label={`Remove ${s}`}
                onClick={() => onChange(skills.filter((x) => x !== s))}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-4)] hover:bg-[var(--surface-2)] hover:text-[var(--danger-500)]"
              >
                <XMarkIcon aria-hidden className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
          {full ? null : (
            <input
              id="pp-skills"
              ref={ref}
              value={text}
              autoComplete="off"
              enterKeyHint="done"
              placeholder={skills.length ? "Add another" : "Type a skill and press Enter"}
              className="h-8 min-w-[160px] flex-1 bg-transparent px-1 text-base text-[var(--text-1)] outline-none placeholder:text-[var(--text-4)] sm:text-[14px]"
              style={{ outline: "none" }}
              onChange={(e) => {
                const v = e.target.value;
                // A comma (typed, or in a pasted list) finishes a skill.
                if (/[,;\n]/.test(v)) add(v);
                else onText(v);
              }}
              onKeyDown={(e) => {
                // Not while an input method is still composing the word.
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (text.trim()) add(text);
                } else if (e.key === "Backspace" && !text && skills.length) {
                  onChange(skills.slice(0, -1));
                }
              }}
              onBlur={() => {
                if (text.trim()) add(text);
              }}
            />
          )}
        </div>
        <p className="mt-1 flex justify-between gap-3 text-[12px] text-[var(--text-4)]">
          <span>{full ? "That's the most you can have." : "Press Enter or a comma after each one."}</span>
          <span className="shrink-0 tabular-nums">
            {skills.length} / {SKILL_LIMITS.count}
          </span>
        </p>
      </div>
      {ideas.length ? (
        <div>
          <p className="text-[12px] font-medium text-[var(--text-2)]">Ideas</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {ideas.map((s) => (
              <li key={s}>
                <button
                  type="button"
                  aria-label={`Add ${s}`}
                  // Keeps focus in the box, so a half-typed skill isn't added by tapping an idea.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onChange(cleanSkills([...skills, s]))}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-[6px] border border-dashed border-[var(--border-3)] px-2.5 text-[13px] text-[var(--text-2)] transition hover:border-[var(--brand-500)] hover:text-[var(--brand-700)]"
                >
                  <PlusIcon aria-hidden className="h-3.5 w-3.5" />
                  {s}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
