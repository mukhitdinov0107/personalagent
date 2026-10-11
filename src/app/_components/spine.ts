import { SPINE_CAP, spineVisibleTaskIds } from "@/components/today/DaySpine";
import { hoursOf } from "@/lib/day";
import type { Snapshot } from "@/lib/snapshot";

/*
 * Which planned tasks the DaySpine shows as rows right now, so Up next and Coming up can leave them
 * out (law 5: every object appears once per page). DaySpine computes it from the same item list it
 * draws (§4.18); this reads the snapshot's events, plan and working hours for it.
 */

export { SPINE_CAP };

export function spineTaskIds(
  s: Pick<Snapshot, "events" | "plan" | "profile">,
  now: Date,
  nowTaskId: number | null,
  cap: number,
): ReadonlySet<number> {
  return spineVisibleTaskIds({ events: s.events, plan: s.plan, hours: hoursOf(s.profile), nowTaskId }, now, cap);
}
