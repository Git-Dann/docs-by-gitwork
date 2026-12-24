/**
 * The parts of a person's profile (CLAUDE.md §139, §472): About, Experience, Skills and the rest.
 *
 * ⚠️ One set, drawn in two places: the public page at /u/<handle>, and the Profile tab inside
 * Foundry. They used to be different layouts of different fields, so "View" showed someone a page
 * they didn't recognise. Add or change a part here, never in one of the two.
 *
 * With `edit` (only ever the owner, or an Admin who may edit the page) each part has an Edit link,
 * and what's still empty is offered as Add buttons. A visitor gets neither.
 */
import type { CSSProperties, ReactNode } from "react";
import { AcademicCapIcon, ArrowTopRightOnSquareIcon, PencilSquareIcon, PlusIcon, TrophyIcon } from "@heroicons/react/24/outline";
import type { PublicProfile } from "@/server/public-profile";
import { PlatformMark } from "@/lib/platform-icons";
import { achievementPeriod, type ProfileAchievement, type ProfileEditTarget, type ProfileExtras, type ProfileSectionId } from "@/lib/public-profile";

/** Where Edit and Add go: an address (the public page) or a handler (inside Foundry). */
export type ProfileEdit = { href: (target: ProfileEditTarget) => string } | { open: (target: ProfileEditTarget) => void };

/** Opens the right place whichever kind of `edit` it was given. */
export function EditTo({ edit, target, className, label, children }: { edit: ProfileEdit; target: ProfileEditTarget; className?: string; label?: string; children: ReactNode }) {
  return "href" in edit ? (
    <a href={edit.href(target)} aria-label={label} className={className}>
      {children}
    </a>
  ) : (
    <button type="button" onClick={() => edit.open(target)} aria-label={label} className={className}>
      {children}
    </button>
  );
}

export const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";
export const rise = (i: number): CSSProperties => ({ animationDelay: `${i * 70}ms` });

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

type Part = { p: PublicProfile; step: number; edit?: ProfileEdit };

export function Card({ title, step, edit, target, children }: { title: string; step: number; edit?: ProfileEdit; target?: ProfileSectionId; children: ReactNode }) {
  return (
    <section className="widget-card motion-rise" style={rise(step)}>
      <div className="widget-header">
        <span className="widget-header__label" style={{ fontFamily: MONO }}>
          {title}
        </span>
        {edit && target ? (
          <EditTo edit={edit} target={target} label={`Edit ${title.toLowerCase()}`} className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-[var(--brand-700)] hover:underline">
            <PencilSquareIcon aria-hidden className="h-3.5 w-3.5" />
            Edit
          </EditTo>
        ) : null}
      </div>
      <div className="p-5 sm:p-6">{children}</div>
    </section>
  );
}

/** "Head of Product, Gitwork" reads as a role at an organisation; anything else stays whole. */
function splitRole(title: string): { role: string; org: string | null } {
  const i = title.lastIndexOf(", ");
  return i > 0 ? { role: title.slice(0, i), org: title.slice(i + 2) } : { role: title, org: null };
}

function About({ p, step, edit }: Part) {
  return p.summary ? (
    <Card title="About" step={step} edit={edit} target="about">
      <div className="space-y-3 text-[15px] leading-7 text-[var(--text-2)]">
        {p.summary.split(/\n{2,}/).map((para, i) => (
          <p key={i} className="whitespace-pre-line [overflow-wrap:anywhere]">
            {para}
          </p>
        ))}
      </div>
    </Card>
  ) : null;
}

function Skills({ p, step, edit }: Part) {
  return p.skills.length ? (
    <Card title="Skills" step={step} edit={edit} target="skills">
      <ul className="flex flex-wrap gap-2">
        {p.skills.map((s) => (
          <li key={s} className="rounded-[6px] border border-[var(--border-1)] bg-[var(--surface-1)] px-2.5 py-1 text-[13px] text-[var(--text-2)]">
            {s}
          </li>
        ))}
      </ul>
    </Card>
  ) : null;
}

const KIND_TITLE = { role: "Experience", education: "Education", award: "Achievements" } as const;

/** Roles, education and achievements, each its own card, newest first as entered. */
function Entries({ items, step, edit }: { items: ProfileAchievement[]; step: number; edit?: ProfileEdit }) {
  const groups = (["role", "education", "award"] as const)
    .map((k) => ({ k, list: items.filter((a) => (a.kind ?? "role") === k) }))
    .filter((g) => g.list.length);
  return (
    <>
      {groups.map((g, gi) => (
        <Card key={g.k} title={KIND_TITLE[g.k]} step={step + gi} edit={edit} target="experience">
          <ol className="divide-y divide-[var(--border-1)]">
            {g.list.map((a, i) => {
              const { role, org } = g.k === "role" ? splitRole(a.title) : { role: a.title, org: null };
              const period = achievementPeriod(a);
              return (
                <li key={`${a.title}-${i}`} className="flex gap-3.5 py-4 first:pt-0 last:pb-0 sm:gap-4">
                  <span
                    aria-hidden
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-1)] text-[15px] text-[var(--text-2)] sm:h-12 sm:w-12 sm:text-[16px]"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {g.k === "education" ? (
                      <AcademicCapIcon className="h-5 w-5 text-[var(--text-3)]" />
                    ) : g.k === "award" ? (
                      <TrophyIcon className="h-5 w-5 text-[var(--text-3)]" />
                    ) : (
                      initials(org ?? role)
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-[var(--text-1)] [overflow-wrap:anywhere] sm:text-[16px]">{role}</p>
                    {org ? <p className="text-[14px] text-[var(--text-2)]">{org}</p> : null}
                    {period ? (
                      <p className="mt-0.5 text-[12px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                        {period}
                      </p>
                    ) : null}
                    {a.detail ? <p className="mt-1.5 max-w-[68ch] text-[14px] leading-6 text-[var(--text-3)]">{a.detail}</p> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
      ))}
    </>
  );
}

/** Headline numbers: a large figure over a short line, DESIGN.md's stat grammar. */
export function Highlights({ items, className = "" }: { items: ProfileExtras["highlights"]; className?: string }) {
  if (!items.length) return null;
  // As many columns as there are figures (two on a phone, the last odd one full width): never an
  // empty tile.
  const cols = items.length === 1 ? "sm:grid-cols-1" : items.length % 3 === 0 ? "sm:grid-cols-3" : items.length === 4 ? "sm:grid-cols-4" : "sm:grid-cols-2";
  return (
    <ul className={`grid grid-cols-2 gap-px overflow-hidden rounded-[12px] border border-[var(--border-1)] bg-[var(--border-1)] ${cols} ${className}`}>
      {items.map((h) => (
        <li key={`${h.value}-${h.label}`} className={`bg-[var(--surface-0)] px-4 py-3.5 last:odd:col-span-2 ${items.length === 5 ? "" : "sm:last:odd:col-span-1"}`}>
          <p className="text-[26px] leading-none text-[var(--text-1)] sm:text-[30px]" style={{ fontFamily: "var(--font-display)" }}>
            {h.value}
          </p>
          <p className="mt-1.5 text-[12px] leading-4 text-[var(--text-3)]">{h.label}</p>
        </li>
      ))}
    </ul>
  );
}

function Featured({ items, step, edit }: { items: ProfileExtras["featured"]; step: number; edit?: ProfileEdit }) {
  if (!items.length) return null;
  return (
    <Card title="Featured" step={step} edit={edit} target="work">
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((f) => {
          const body = (
            <>
              <span className="flex items-start justify-between gap-2">
                <span className="text-[15px] font-semibold text-[var(--text-1)]">{f.title}</span>
                {f.url ? <ArrowTopRightOnSquareIcon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-4)] group-hover:text-[var(--brand-600)]" /> : null}
              </span>
              {f.detail ? <span className="mt-1 block text-[13px] leading-5 text-[var(--text-3)]">{f.detail}</span> : null}
            </>
          );
          const box = "group block h-full rounded-[12px] border border-[var(--border-1)] bg-[var(--surface-1)] p-4";
          return (
            <li key={f.title}>
              {f.url ? (
                <a href={f.url} target="_blank" rel="noopener noreferrer" className={`${box} transition hover:border-[var(--brand-500)]`}>
                  {body}
                </a>
              ) : (
                <div className={box}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Recommendations({ items, step, edit }: { items: ProfileExtras["testimonials"]; step: number; edit?: ProfileEdit }) {
  if (!items.length) return null;
  return (
    <Card title="Recommendations" step={step} edit={edit} target="recommendations">
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((t) => (
          <li key={`${t.name}-${t.quote.slice(0, 20)}`}>
            <figure className="h-full rounded-[12px] border border-[var(--border-1)] bg-[var(--surface-1)] p-4">
              <blockquote className="text-[15px] leading-6 text-[var(--text-1)]">“{t.quote}”</blockquote>
              <figcaption className="mt-3 text-[13px] text-[var(--text-2)]">
                <span className="font-semibold">{t.name}</span>
                {t.role ? <span className="block text-[12px] text-[var(--text-4)]">{t.role}</span> : null}
              </figcaption>
            </figure>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function WorkedWith({ clients, step, edit }: { clients: string[]; step: number; edit?: ProfileEdit }) {
  if (!clients.length) return null;
  return (
    <Card title="Worked with" step={step} edit={edit} target="work">
      <ul className="flex flex-wrap gap-2">
        {clients.map((c) => (
          <li key={c} className="rounded-[6px] border border-[var(--border-1)] bg-[var(--surface-0)] px-2.5 py-1 text-[13px] font-medium text-[var(--text-2)]">
            {c}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Every part of the main column, in the page's order. Empty ones draw nothing. */
export function ProfileSections({ p, edit }: { p: PublicProfile; edit?: ProfileEdit }) {
  return (
    <>
      <About p={p} step={1} edit={edit} />
      <Featured items={p.extras.featured} step={2} edit={edit} />
      <Entries items={p.achievements} step={3} edit={edit} />
      <Recommendations items={p.extras.testimonials} step={6} edit={edit} />
      <Skills p={p} step={7} edit={edit} />
    </>
  );
}

/** Links written out, each with its official mark. */
export function LinksCard({ p, step, edit }: Part) {
  return p.links.length ? (
    <Card title="Links" step={step} edit={edit} target="links">
      <ul className="-my-1.5 divide-y divide-[var(--border-1)]">
        {p.links.map((l) => (
          <li key={l.url}>
            <a href={l.url} target="_blank" rel="noopener noreferrer me" className="group flex items-center gap-3 py-2.5">
              <LinkMark url={l.url} />
              <span className="min-w-0">
                <span className="block text-[14px] font-medium text-[var(--text-1)] group-hover:text-[var(--brand-700)]">{l.label}</span>
                <span className="block truncate text-[12px] text-[var(--text-4)]" title={l.url}>
                  {hostOf(l.url)}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </Card>
  ) : null;
}

/** What's still empty, as buttons that open the place to fill it in. Never drawn for a visitor. */
export function AddToProfile({ p, edit, photo, step = 1 }: { p: PublicProfile; edit: ProfileEdit; /** Whether there's a photo; defaults to the page's own. */ photo?: boolean; step?: number }) {
  const gaps: { target: ProfileEditTarget; label: string }[] = [
    ...((photo ?? Boolean(p.avatarUrl)) ? [] : [{ target: "photo" as const, label: "Photo" }]),
    ...(p.skills.length ? [] : [{ target: "skills" as const, label: "Skills" }]),
    ...(p.summary ? [] : [{ target: "about" as const, label: "About" }]),
    ...(p.achievements.length ? [] : [{ target: "experience" as const, label: "Experience" }]),
    ...(p.bio ? [] : [{ target: "intro" as const, label: "Short bio" }]),
    ...(p.links.length ? [] : [{ target: "links" as const, label: "Links" }]),
    ...(p.extras.featured.length ? [] : [{ target: "work" as const, label: "Featured work" }]),
    ...(p.extras.highlights.length ? [] : [{ target: "numbers" as const, label: "Headline numbers" }]),
    ...(p.extras.testimonials.length ? [] : [{ target: "recommendations" as const, label: "Recommendations" }]),
  ];
  if (!gaps.length) return null;
  return (
    <section className="motion-rise rounded-[12px] border border-dashed border-[var(--border-3)] bg-[var(--surface-0)] p-5" style={rise(step)} data-add-to-profile>
      <p className="text-[14px] font-medium text-[var(--text-1)]">Add to this profile</p>
      <p className="mt-0.5 text-[12px] text-[var(--text-3)]">Visitors don&apos;t see this.</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {gaps.map((g) => (
          <li key={g.target}>
            <EditTo
              edit={edit}
              target={g.target}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 text-[13px] font-medium text-[var(--text-1)] transition hover:border-[var(--brand-500)] hover:text-[var(--brand-700)]"
            >
              <PlusIcon aria-hidden className="h-4 w-4 text-[var(--brand-600)]" />
              {g.label}
            </EditTo>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** LinkedIn's own mark. Simple Icons doesn't carry it (LinkedIn had it removed), so the official
 *  file is served from public/brand rather than redrawn (no hand-drawn logos, Dan's rule). */
export function isLinkedIn(url: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === "linkedin.com" || h.endsWith(".linkedin.com");
  } catch {
    return false;
  }
}

/** A link's official mark at button size. */
export function LinkMark({ url }: { url: string }) {
  return isLinkedIn(url) ? (
    <span className="flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--border-3)] bg-[var(--surface-1)]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/linkedin.svg" alt="" width={18} height={18} className="h-[18px] w-[18px]" />
    </span>
  ) : (
    <PlatformMark url={url} size="md" />
  );
}
