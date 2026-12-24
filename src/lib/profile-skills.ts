/**
 * Skills on a person's profile. Anyone has them, whatever their job: a tester's skills are as
 * much a part of their page as a developer's stack. Pure rules shared by the editor and the server.
 *
 * They live in the same two columns as a developer's stack (`primaryStack`, `techStacks`), so a
 * developer has one list, not two that disagree. `splitSkills` keeps their main stack where it is.
 */

export const SKILL_LIMITS = { count: 20, length: 40 } as const;

/** Trimmed, blanks and repeats (any case) dropped, each at most 40 characters, 20 at most. */
export function cleanSkills(raw: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of raw) {
    const v = s?.trim().replace(/\s+/g, " ").slice(0, SKILL_LIMITS.length).trim();
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
    if (out.length === SKILL_LIMITS.count) break;
  }
  return out;
}

/** What someone typed or pasted: "Manual testing, Jira; Postman" is three skills. */
export function parseSkills(text: string): string[] {
  return cleanSkills(text.split(/[,;\n]/));
}

/**
 * The list as it's stored. A main stack stays the main stack while it's still in the list. When a
 * developer takes theirs off, the first skill left becomes it (it's what their card is headed
 * with); anyone else doesn't have one.
 */
export function splitSkills(
  skills: readonly string[],
  current: { primaryStack: string | null; isDeveloper: boolean },
): { primaryStack: string; techStacks: string[] } {
  const list = cleanSkills(skills);
  const main = current.primaryStack?.trim().toLowerCase();
  const kept = main ? list.find((s) => s.toLowerCase() === main) : undefined;
  const primary = kept ?? (current.isDeveloper ? list[0] : undefined) ?? "";
  return { primaryStack: primary, techStacks: list.filter((s) => s !== primary) };
}

/** Ideas to tap, by what the job title or headline says. The first match wins. */
const IDEAS: { when: RegExp; skills: string[] }[] = [
  {
    when: /\b(qa|quality|test(er|ing)?|sdet)\b/i,
    skills: ["Manual testing", "Test planning", "Regression testing", "Test automation", "API testing", "Mobile testing", "Accessibility testing", "Bug reporting", "Playwright", "Postman", "Jira"],
  },
  {
    when: /\b(design(er)?|ux|ui|creative|brand)\b/i,
    skills: ["UI design", "UX research", "Prototyping", "Design systems", "Figma", "Accessibility", "Brand identity", "Motion design", "User testing", "Wireframing"],
  },
  {
    when: /\b(product|project|delivery|scrum|programme|program|account)\b/i,
    skills: ["Roadmapping", "Stakeholder management", "Agile delivery", "Discovery", "User stories", "Prioritisation", "Workshops", "Jira", "Analytics", "Budgeting"],
  },
  {
    when: /\b(hr|people|talent|recruit(er|ment)?|office|operations|ops|finance|admin(istrator)?)\b/i,
    skills: ["People management", "Recruitment", "Onboarding", "Employee relations", "Payroll", "Policy writing", "Process improvement", "Supplier management", "Budgeting", "Event planning"],
  },
  {
    when: /\b(market(ing|er)|content|seo|social|growth|sales|copywriter)\b/i,
    skills: ["Content strategy", "SEO", "Copywriting", "Social media", "Email marketing", "Analytics", "Campaign planning", "Paid media", "Brand voice", "CRM"],
  },
  {
    when: /\b(develop(er|ment)|engineer(ing)?|programmer|front.?end|back.?end|full.?stack|ios|android|flutter|react|devops|software|cto)\b/i,
    skills: ["TypeScript", "React", "Node.js", "Swift", "Kotlin", "Flutter", "PostgreSQL", "AWS", "Docker", "CI/CD", "Code review", "API design"],
  },
];
const ANY_JOB = ["Communication", "Problem solving", "Project management", "Mentoring", "Documentation", "Presenting", "Teamwork", "Time management"];

/** Up to eight ideas that suit the job and aren't already on the list. */
export function skillIdeas(job: string, have: readonly string[]): string[] {
  const got = new Set(have.map((s) => s.trim().toLowerCase()));
  const match = IDEAS.find((i) => i.when.test(job));
  return [...(match?.skills ?? []), ...ANY_JOB].filter((s) => !got.has(s.toLowerCase())).slice(0, 8);
}
