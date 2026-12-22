"use client";

/**
 * TEAM tab — who's off, the next UK/PK holidays, and the Manchester↔Islamabad
 * working-hours globe. Moved off the Today focus tray (Dec 2026): Today is now
 * "the one thing to push + what's waiting on you", so the team-availability view
 * lives on its own tab.
 */

import { usePermissions } from "@/hooks/use-permissions";
import { useStaffingAlerts } from "@/hooks/use-backstage";
import { useDeskHolidays } from "@/hooks/use-desk";
import type { StaffingAlert } from "@/types/backstage";
import type { NextHoliday } from "@/types/desk";
import { EditorialRow } from "./desk-shared";
import { DeskGlobe } from "./desk-globe";
import { HQ_TZ, TEAM_TZ } from "./desk-time";
import { localToday } from "@/lib/my-work/views";

export function DeskTeam() {
  const { isAdminOrAbove } = usePermissions();
  // The "other hub": admins/super-admins see Islamabad; devs/staff see Manchester (HQ).
  const counterpart = isAdminOrAbove
    ? { tz: TEAM_TZ, label: "Islamabad" }
    : { tz: HQ_TZ, label: "Manchester" };

  const alerts = useStaffingAlerts();
  const holidays = useDeskHolidays();

  const now = new Date();
  // §430: the person's own calendar day. Leave dates arrive as plain "YYYY-MM-DD" days, so they
  // compare against a local day string; UTC's day was yesterday before 1am in BST.
  const todayStr = localToday(now);
  const leaves = (alerts.data?.alerts ?? []).filter(
    (a): a is Extract<StaffingAlert, { kind: "leave" }> => a.kind === "leave",
  );
  const offTodayNames = [
    ...new Set(
      leaves.filter((l) => l.startDate <= todayStr && todayStr <= l.endDate).map((l) => l.user.name),
    ),
  ];
  const { weekStart, weekEnd } = isoWeekRange(todayStr);
  const offThisWeek = new Set(
    leaves.filter((l) => l.startDate <= weekEnd && l.endDate >= weekStart).map((l) => l.user.id),
  ).size;

  return (
    <div>
      <EditorialRow title="Around the team" caption="Who's about, and what's coming up." first>
        <p className="text-sm text-[var(--text-2)]">
          {alerts.isPending ? (
            <span className="text-[var(--text-4)]">Checking who&apos;s around…</span>
          ) : offTodayNames.length === 0 ? (
            <>Everyone&apos;s in today.</>
          ) : (
            <>
              <span className="text-[var(--text-4)]">Off today — </span>
              {offTodayNames.join(", ")}
            </>
          )}
          {offThisWeek > 0 ? (
            <span className="text-[var(--text-4)]"> · {offThisWeek} off this week</span>
          ) : null}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <HolidayChip cc="UK" h={holidays.data?.gb} />
          <HolidayChip cc="PK" h={holidays.data?.pk} />
        </div>
        <div className="mt-3">
          <DeskGlobe counterpartTz={counterpart.tz} counterpartLabel={counterpart.label} />
        </div>
      </EditorialRow>
    </div>
  );
}

function HolidayChip({ cc, h }: { cc: string; h?: NextHoliday }) {
  if (!h) return null;
  const when = h.inDays === 0 ? "today" : h.inDays === 1 ? "tomorrow" : `${h.inDays}d`;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2.5 py-1 text-[11px] text-[var(--text-3)]"
      style={{ fontFamily: "var(--font-mono)" }}
    >
      <span className="font-semibold text-[var(--text-2)]">{cc}</span>
      <span className="max-w-[180px] truncate">{h.name}</span>
      <span className="text-[var(--text-4)]">· {when}</span>
    </span>
  );
}

/** Mon–Sun ISO-date range containing the day `ymd` ("YYYY-MM-DD"; arithmetic in UTC). */
function isoWeekRange(ymd: string): { weekStart: string; weekEnd: string } {
  const date = new Date(`${ymd}T00:00:00Z`);
  const dow = (date.getUTCDay() + 6) % 7; // 0 = Monday
  const start = new Date(date);
  start.setUTCDate(date.getUTCDate() - dow);
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 6);
  return { weekStart: start.toISOString().slice(0, 10), weekEnd: end.toISOString().slice(0, 10) };
}
