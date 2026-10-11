"use client";

import { ChevronDown } from "lucide-react";
import { useShell } from "@/components/shell/useShell";
import { rankedFor, rankingFree } from "@/components/today/fit";
import { RankingPopover } from "@/components/today/RankingPopover";
import { Icon } from "@/components/ui/glyphs";
import { cx, focusRing } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { hoursOf } from "@/lib/day";
import { freeWindow } from "@/lib/freewindow";
import type { DayState, Profile } from "@/lib/profile";
import type { CalendarEvent } from "@/lib/types";
import { dayFrom } from "../../_components/days";

/*
 * The ranking line (§5.2): what the order assumes about right now, "Ranked for 47 min free" in the
 * Now block's wording, opening the same RankingPopover as Today's eyebrow (its setDay updates
 * /api/profile at once). Free time is the server's free window from the shell (calendar plus plan
 * commitments, as the ranking used), else today's calendar; the page never fetches /api/dashboard.
 */

type ProfileResponse = { profile: Profile; day: DayState };

/** Today's events (the Today view's strip uses the same request). */
export function useTodayEvents(now: Date | null): CalendarEvent[] | null {
  const url = now ? `/api/calendar?from=${dayFrom(now, 0)}&to=${dayFrom(now, 1)}` : null;
  return useData<{ events: CalendarEvent[] }>(url).data?.events ?? null;
}

export function RankingLine({ className, phone = false }: { className?: string; phone?: boolean }) {
  const now = useNow();
  const { data } = useData<ProfileResponse>("/api/profile");
  const events = useTodayEvents(now);
  const shell = useShell();
  if (!data || !now) return null;
  const hours = hoursOf(data.profile);
  const window = shell?.freeWindow !== undefined ? shell.freeWindow : events ? freeWindow(events, now, hours) : null;
  // Counted live by the function Today's eyebrow uses, so both say the same at the same moment.
  const ranking = rankingFree(window, now, hours);
  const free = ranking?.minutes ?? null;
  return (
    <RankingPopover
      day={data.day}
      calendarMin={free}
      windowEnd={window?.end ?? null}
      // So a free time set with no window left shows when it resets ("Resets at 04:00.") at once, as on Today.
      hours={hours}
      deepWork={data.profile.deep_work}
      placement={phone ? "bottom-start" : "bottom-end"}
      trigger={
        <button
          type="button"
          className={cx(
            "inline-flex items-center gap-1 rounded-sm text-ui text-fg-3 transition-colors duration-150 hover:text-fg-2 hover:duration-0",
            phone && "h-11 w-full",
            focusRing,
            className,
          )}
        >
          <span className="truncate">{rankedFor(data.day, free, ranking?.from)}</span>
          <Icon icon={ChevronDown} size={12} />
        </button>
      }
    />
  );
}
