import { cn } from "@/lib/format";

/**
 * One section of a Settings page: a plain heading on a hairline, then its content.
 *
 * Settings is the one place that does NOT use the numbered `NN // NAME` widget card (Dan, 10 Dec
 * 2026: "cards like this that just sort of seem to float in space i don't like… throughout the
 * platform it is alright but in here we need a better way"). A Settings page is a form you read top
 * to bottom, not a dashboard of instruments, so its sections are headed like a document (title
 * left, an optional control right, a rule under them) and sit on the page itself, not in boxes.
 * See DESIGN.md → "Settings sections".
 *
 * The section owns its spacing: content starts flush with the heading. `bodyClassName` is for
 * layout (`space-y-*`, `flex`, overflow), not padding.
 */
export function SettingsCard({
  title,
  description,
  right,
  tone = "default",
  className,
  bodyClassName,
  children,
}: {
  /** Section name, in normal case. */
  title: string;
  /** One line under the title, when the section needs saying what it's for. */
  description?: React.ReactNode;
  /** Optional right-aligned header content: a status chip, count, or compact control. */
  right?: React.ReactNode;
  /** `danger` for destructive zones (delete workspace, etc.): red title, content in a tinted box. */
  tone?: "default" | "danger";
  className?: string;
  /** Layout for the content (`space-y-*`, `flex`…). Not padding: the section sets that. */
  bodyClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("settings-section pb-4", className)}>
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-[var(--border-2)] pb-2.5">
        <div className="min-w-0">
          <h2
            className={cn(
              "text-[15px] font-semibold leading-6",
              tone === "danger" ? "text-[var(--danger-600)]" : "text-[var(--text-1)]",
            )}
          >
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-[13px] leading-5 text-[var(--text-3)]">{description}</p> : null}
        </div>
        {right ? <div className="flex shrink-0 items-center gap-2">{right}</div> : null}
      </header>
      <div
        className={cn(
          tone === "danger"
            ? "mt-4 rounded-[10px] border border-[var(--danger-200)] bg-[var(--danger-50)] p-4"
            : "pt-4",
          bodyClassName,
        )}
      >
        {children}
      </div>
    </section>
  );
}
