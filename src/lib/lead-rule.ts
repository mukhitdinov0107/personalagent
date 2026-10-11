// When the graded item (lib/lead) leads over the top task, and when it is still there to do today.
// Pure and isomorphic: Today's Now block and the Inbox's free-window nudge (lib/notify) read the
// same rule, so the two never name different things to do now (docs/DESIGN.md §4.18).

import { dayOfDate } from "./assessmentDates";
import type { LeadItem } from "./lead";
import { isoDate } from "./time";

/** How far a first prep task toward the item must score above the top task before the item leads. */
export const OUTRANK = 10;

type Lead = Pick<LeadItem, "due" | "need_min" | "points" | "prep">;

/** Its due day is today (it isn't over yet, or the snapshot wouldn't name it). */
export function leadDueToday(lead: Pick<LeadItem, "due">, now: Date): boolean {
  return dayOfDate(lead.due) === isoDate(now);
}

/**
 * The graded item leads over a task with this score (§4.18, The item outranks the top task): it has
 * no plan and nothing on the list toward it, and a first prep task for it would rank clearly above
 * the task (`points`). Its due day included: an item due tonight that nothing tracks matters more
 * than a to-do due tomorrow, though Plan prep no longer takes it.
 */
export function leadOutranks(lead: Lead | null | undefined, task: { score?: number | null }): boolean {
  return !!lead && !lead.prep.planned && lead.prep.open === 0 && lead.points >= (task.score ?? 0) + OUTRANK;
}

/**
 * Due today with work still to do and nothing on the list toward it: the day isn't clear, so the Now
 * block names it rather than "You're clear for today", whatever is done already.
 */
export function leadOpenToday(lead: Lead | null | undefined, now: Date): boolean {
  return !!lead && leadDueToday(lead, now) && lead.prep.open === 0 && lead.need_min > 0;
}
