import type { AnyTask, TaskLookups } from "@/components/task/options";
import { areaOf, type Area } from "@/lib/area";
import { parseUtc } from "@/lib/format";
import { holdsWords, searchText, searchWords } from "@/lib/task-search";
import type { ScoredTask, Task } from "@/lib/types";
import { dayFrom, dayHeading, dayOf, daysFromToday, isForToday, localDay, mondayOf } from "../../_components/days";
import type { Ordering } from "./useDisplay";
import type { View } from "./useTasksUrl";

/*
 * The five /tasks views (§5.2) as groups of rows. Pure: the page passes in the cached lists, the
 * lookups and the clock, so every optimistic change re-groups at once.
 */

export type Group = {
  key: string;
  /** No title: the view is one plain list (Today). */
  title: string | null;
  tasks: AnyTask[];
  /** Projects: the area dot and the group's total estimate. */
  area?: Area;
  estimate?: number;
  /** Overdue: the Reschedule menu. */
  reschedule?: boolean;
  /** Collapsible groups and how they start (Blocked starts closed). */
  collapse?: "open" | "closed";
  /** Rows hide their context column (grouped by it). */
  hideContext?: boolean;
  /** Logbook: whole weeks back from this one (0 this week), so the page can show four and then "Show older". */
  weeksAgo?: number;
};

export type ViewInput = {
  /** /api/tasks/ranked: open tasks in the engine's order (plus rows mid-completion). */
  ranked: readonly ScoredTask[];
  /** Done tasks (the Logbook's weeks, or every match while searching), and cancelled ones when Display asks for them. */
  finished: readonly Task[];
  lookups: TaskLookups;
  now: Date;
  order: Ordering;
  showBlocked: boolean;
  query: string;
  /** Rows shown last render: a row completing in place stays until its choreography ends. */
  keep: (t: AnyTask) => boolean;
};

const isOpen = (t: Pick<Task, "status">) => t.status === "todo" || t.status === "in_progress";

/** Title, project name and course code (and name): what search reads (lib/task-search, as the data API's ?q= reads it). */
function haystack(t: AnyTask, lookups: TaskLookups): string {
  const scored = t as Partial<ScoredTask>;
  const project = t.project_id ? lookups.projects.find((p) => p.id === t.project_id)?.name : scored.project_name;
  const course = t.course_id ? lookups.courses.find((c) => c.id === t.course_id) : undefined;
  return searchText([t.title, project, course?.code, course?.name, scored.course_name]);
}

export function matches(query: string, lookups: TaskLookups): (t: AnyTask) => boolean {
  const words = searchWords(query);
  if (!words.length) return () => true;
  return (t) => holdsWords(haystack(t, lookups), words);
}

/** Rank, deadline (soonest first, undated last) or created (newest first); ties keep the rank. */
function sorter(order: Ordering, rank: Map<number, number>): (a: AnyTask, b: AnyTask) => number {
  const byRank = (a: AnyTask, b: AnyTask) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9);
  if (order === "deadline")
    return (a, b) => (dayOf(a.deadline) ?? "9999").localeCompare(dayOf(b.deadline) ?? "9999") || byRank(a, b);
  if (order === "created")
    return (a, b) => parseUtc(b.created_at).getTime() - parseUtc(a.created_at).getTime() || byRank(a, b);
  return byRank;
}

/**
 * The day that files a task under Upcoming: the earlier of its Do on day and its deadline. A task
 * moved past today (Not today) files under the day it was moved to, even when its deadline has
 * passed: it left Today for that day, and Overdue's Reschedule would only move it again.
 */
function keyDay(t: AnyTask, today: string): string | null {
  const scheduled = dayOf(t.scheduled_for);
  const days = [scheduled, dayOf(t.deadline)].filter((d): d is string => !!d && (!scheduled || scheduled <= today || d > today)).sort();
  return days[0] ?? null;
}

/** A row mid-completion was in progress if it had started; it stays in its group until it leaves. */
const wasInProgress = (t: AnyTask) => t.status === "in_progress" || (t.status === "done" && Boolean(t.started_at));

function upNext(open: ScoredTask[]): Group[] {
  return [
    { key: "progress", title: "In progress", tasks: open.filter((t) => !t.blocked && wasInProgress(t)) },
    { key: "upnext", title: "Up next", tasks: open.filter((t) => !t.blocked && !wasInProgress(t)) },
    { key: "blocked", title: "Blocked", tasks: open.filter((t) => t.blocked), collapse: "closed" as const },
  ];
}

/**
 * Upcoming's buckets. Weeks run Monday to Sunday (§6.3), as on University and Goals: This week ends
 * on this Sunday and Next week is the following Monday to Sunday, so on a Thursday a task for next
 * Monday files under Next week, not This week. Tomorrow wins over both (Sunday's tomorrow is next
 * week's Monday); on a Saturday This week is empty.
 */
function upcoming(open: AnyTask[], now: Date): Group[] {
  const today = dayFrom(now, 0);
  const tomorrow = dayFrom(now, 1);
  const toMonday = daysFromToday(mondayOf(today), now);
  const sunday = dayFrom(now, toMonday + 6);
  const nextSunday = dayFrom(now, toMonday + 13);
  const key = (t: AnyTask) => keyDay(t, today);
  const byDay = (a: AnyTask, b: AnyTask) => (key(a) ?? "").localeCompare(key(b) ?? "");
  const dated = open.filter((t) => key(t)).sort(byDay);
  const after = (k: string) => k > tomorrow;
  return [
    { key: "overdue", title: "Overdue", tasks: dated.filter((t) => key(t)! < today), reschedule: true },
    { key: "tomorrow", title: "Tomorrow", tasks: dated.filter((t) => key(t) === tomorrow) },
    { key: "week", title: "This week", tasks: dated.filter((t) => after(key(t)!) && key(t)! <= sunday) },
    { key: "nextweek", title: "Next week", tasks: dated.filter((t) => after(key(t)!) && key(t)! > sunday && key(t)! <= nextSunday) },
    { key: "later", title: "Later", tasks: dated.filter((t) => key(t)! > nextSunday) },
    { key: "undated", title: "No date", tasks: open.filter((t) => !key(t)) },
  ];
}

/** By project; University splits by course code. Projects keep their priority order, "No project" comes last. */
function projects(open: AnyTask[], lookups: TaskLookups): Group[] {
  const groups = new Map<string, Group>();
  const orderOf = new Map<string, number>();
  const projectIndex = new Map(lookups.projects.map((p, i) => [p.id, i]));
  const add = (key: string, at: number, make: () => Group, t: AnyTask) => {
    if (!groups.has(key)) {
      groups.set(key, make());
      orderOf.set(key, at);
    }
    groups.get(key)!.tasks.push(t);
  };
  for (const t of open) {
    const scored = t as Partial<ScoredTask>;
    const course = t.course_id ? lookups.courses.find((c) => c.id === t.course_id) : undefined;
    const project = t.project_id ? lookups.projects.find((p) => p.id === t.project_id) : undefined;
    if (t.course_id) {
      const name = course?.code ?? course?.name ?? scored.course_name ?? "Course";
      // Courses sit where the project holding them sits (University), in code order.
      const at = project ? (projectIndex.get(project.id) ?? 500) : 500;
      add(`c${t.course_id}`, at + 0.5, () => ({ key: `c${t.course_id}`, title: name, tasks: [], area: "sea" }), t);
    } else if (t.project_id) {
      const name = project?.name ?? scored.project_name ?? "Project";
      const at = projectIndex.get(t.project_id) ?? 600;
      add(`p${t.project_id}`, at, () => ({ key: `p${t.project_id}`, title: name, tasks: [], area: areaOf(project?.kind) }), t);
    } else {
      add("none", 1e6, () => ({ key: "none", title: "No project", tasks: [], area: "slate" }), t);
    }
  }
  return [...groups.values()]
    .sort((a, b) => orderOf.get(a.key)! - orderOf.get(b.key)! || (a.title ?? "").localeCompare(b.title ?? ""))
    .map((g) => ({
      ...g,
      hideContext: true,
      collapse: "open" as const,
      estimate: g.tasks.reduce((sum, t) => sum + (t.estimate_min ?? 0), 0),
    }));
}

/**
 * Finished tasks by the day they were finished, newest first ("Today", "Yesterday", "Mon Oct 5").
 * Each day knows how many whole weeks (Monday to Sunday, as Fitness and Goals count them) it is
 * back from this one, so the page shows four weeks and then "Show older". Cancelled ones use their
 * last change.
 */
function logbook(finished: readonly Task[], now: Date): Group[] {
  const at = (t: Task) => (t.status === "done" && t.completed_at ? t.completed_at : t.updated_at);
  const sorted = [...finished].sort((a, b) => parseUtc(at(b)).getTime() - parseUtc(at(a)).getTime());
  const monday = mondayOf(dayFrom(now, 0));
  const groups = new Map<string, Group>();
  for (const t of sorted) {
    const day = localDay(at(t));
    const weeksAgo = Math.round((daysFromToday(monday, now) - daysFromToday(mondayOf(day), now)) / 7);
    if (!groups.has(day)) groups.set(day, { key: day, title: dayHeading(day, now), tasks: [], weeksAgo });
    groups.get(day)!.tasks.push(t);
  }
  return [...groups.values()];
}

/** Every view's groups (empty groups dropped), for the one shown and for the search counts. */
export function buildView(view: View, input: ViewInput): Group[] {
  const { ranked, finished, lookups, now, order, showBlocked, query, keep } = input;
  const match = matches(query, lookups);
  const rank = new Map(ranked.map((t, i) => [t.id, i]));
  const sort = sorter(order, rank);
  const today = dayFrom(now, 0);
  const open = ranked.filter((t) => (isOpen(t) || keep(t)) && match(t) && (showBlocked || !t.blocked)).sort(sort);
  const groups =
    view === "upnext"
      ? upNext(open)
      : view === "today"
        ? [{ key: "today", title: null, tasks: open.filter((t) => isForToday(t, today)) }]
        : view === "upcoming"
          ? upcoming(open, now)
          : view === "projects"
            ? projects(open, lookups)
            : logbook(
                finished.filter((t) => !isOpen(t) && match(t)),
                now,
              );
  return groups.filter((g) => g.tasks.length > 0);
}

/** How many tasks a view would show. */
export const countOf = (groups: Group[]) => groups.reduce((n, g) => n + g.tasks.length, 0);

