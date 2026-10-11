// Weeks, streak-free consistency, weight trend and forms for /fitness (docs/DESIGN.md §5.10).
// Pure: everything is computed on the client from the three /api/data lists.

import type { Field } from "@/components/EntityForm";
import { dayKey, type WorkingHours } from "@/lib/day";
import { fmtDuration, pluralize } from "@/lib/format";
import type { NutritionLog, Workout } from "@/lib/types";
import { shortDay } from "@/app/goals/_components/dates";

// "Fri Oct 2", "Oct 7" and "Sep 28 – Oct 4": the same labels as Habits on /goals.
export { monthDay, shortDay, weekRange } from "@/app/goals/_components/dates";

const DAY_MS = 86_400_000;
const MINUS = "−";

const pad = (n: number) => String(n).padStart(2, "0");
/** Local YYYY-MM-DD. */
export const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromIso = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (s: string, n: number) => {
  const d = fromIso(s);
  d.setDate(d.getDate() + n);
  return iso(d);
};
export const daysBetween = (a: string, b: string) => Math.round((fromIso(b).getTime() - fromIso(a).getTime()) / DAY_MS);

/** Working hours until /api/profile answers: the profile's defaults (09:00–22:00, rollover 04:00). */
const DEFAULT_HOURS: WorkingHours = { workday_start: "09:00", workday_end: "22:00" };

/**
 * The day Fitness calls today and dates a new log by: the habit day (lib/day dayKey). Until the day
 * rolls over (04:00 by default) the night counts for the evening before, so a 01:30 session checks
 * off the Gym habit Goals shows for that evening, as a check-in or the assistant's log_workout does.
 */
export const fitnessDay = (now: Date, hours?: WorkingHours | null) => dayKey(now, hours ?? DEFAULT_HOURS);

/** A `?date=` a link carries (a habit toast's Log workout): a YYYY-MM-DD up to today, else none. */
export const linkedDay = (value: string | null, today: string): string | undefined =>
  value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(fromIso(value).getTime()) && value <= today ? value : undefined;
/** Monday of the week holding `day`. */
export const mondayOf = (day: string) => addDays(day, -((fromIso(day).getDay() + 6) % 7));

/** A signed number with the true minus: "−0.9", "+0.4". */
export const signed = (n: number, digits = 1) => `${n < 0 ? MINUS : n > 0 ? "+" : ""}${Math.abs(n).toFixed(digits)}`;

export const KIND_LABEL: Record<string, string> = { strength: "Strength", cardio: "Cardio", sport: "Sport", mobility: "Mobility", other: "Other" };
export const INTENSITY_LABEL: Record<string, string> = { easy: "Easy", moderate: "Moderate", hard: "Hard" };
export const kindLabel = (k: string) => KIND_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1);
export const sessionName = (w: Workout) => w.title?.trim() || kindLabel(w.kind);

/** Exercises split on commas and line breaks, for one line that only breaks between them. */
export const exerciseItems = (text: string | null) =>
  (text ?? "")
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

// ---------- Consistency ----------

export type WeekStats = { sessions: number; minutes: number };

export function weekStats(workouts: readonly Workout[], monday: string): WeekStats {
  const end = addDays(monday, 6);
  const inWeek = workouts.filter((w) => w.date >= monday && w.date <= end);
  return { sessions: inWeek.length, minutes: inWeek.reduce((a, w) => a + (w.duration_min ?? 0), 0) };
}

/**
 * A duration as stat figures, each a number and its quiet unit: 87 is "1 h" "27 min", 55 is
 * "55 min". Split from fmtDuration's sentence form, so the Training column always reads exactly as
 * the Sessions week header does (§2.5: never decimal hours).
 */
export function durationFigures(min: number): { value: string; unit: string }[] {
  const words = fmtDuration(min, "sentence").split(/\s+/);
  return Array.from({ length: Math.floor(words.length / 2) }, (_, i) => ({ value: words[2 * i], unit: words[2 * i + 1] }));
}

/** Days without a session before the status sentence offers "Find a slot" (the fitness nudge's threshold). */
export const GAP_DAYS = 5;

/** "6 days since your last session (Upper body, Fri Oct 2)." */
export function statusSentence(last: Workout | null, today: string): { text: string; gap: number | null } {
  if (!last) return { text: "No sessions logged yet.", gap: null };
  const gap = daysBetween(last.date, today);
  const what = `${sessionName(last)}, ${shortDay(last.date)}`;
  if (gap <= 0) return { text: `You trained today (${sessionName(last)}).`, gap: 0 };
  return { text: `${pluralize(gap, "day")} since your last session (${what}).`, gap };
}

/**
 * Heat level from a day's minutes on the neutral ramp. Every logged day starts at level 2: level 1
 * is fainter than the empty-day outline, so a short session would read as weaker than a missed day.
 */
export const heatLevel = (min: number, sessions: number): 0 | 2 | 3 | 4 =>
  !sessions ? 0 : min >= 60 ? 4 : min >= 40 ? 3 : 2;

// ---------- Body ----------

/** Least-squares slope of the weigh-ins in the last `days`, in kg a week. Null under two readings or a week of span. */
export function weeklyTrend(weights: readonly { date: string; value: number }[], today: string, days = 28): number | null {
  const from = addDays(today, -days);
  const pts = weights.filter((w) => w.date >= from && w.date <= today).map((w) => ({ x: daysBetween(from, w.date), y: w.value }));
  if (pts.length < 2 || pts[pts.length - 1].x - pts[0].x < 7) return null;
  const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
  const my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  const sxx = pts.reduce((a, p) => a + (p.x - mx) ** 2, 0);
  const sxy = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0);
  return sxx ? (sxy / sxx) * 7 : null;
}

/** Latest weight minus the first weigh-in of the last 30 days. */
export function change30(weights: readonly { date: string; value: number }[], today: string): number | null {
  const recent = weights.filter((w) => w.date >= addDays(today, -30));
  if (recent.length < 2) return null;
  return Math.round((recent[recent.length - 1].value - recent[0].value) * 10) / 10;
}

// ---------- Nutrition ----------

export type DayFood = { date: string; calories: number | null; protein: number | null; water: number | null; logs: NutritionLog[] };

const sum = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null && x !== undefined);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
};

export function foodByDay(logs: readonly NutritionLog[], days: readonly string[]): DayFood[] {
  return days.map((date) => {
    const mine = logs.filter((l) => l.date === date);
    return {
      date,
      logs: mine,
      calories: sum(mine.map((l) => l.calories)),
      protein: sum(mine.map((l) => l.protein)),
      water: sum(mine.map((l) => l.water_l)),
    };
  });
}

// ---------- Forms ----------

export const WORKOUT_FIELDS: Field[] = [
  { name: "title", label: "Session", placeholder: "Upper body" },
  {
    name: "kind",
    label: "Type",
    type: "select",
    required: true,
    half: true,
    options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })),
  },
  { name: "date", label: "Date", type: "date", required: true, half: true },
  { name: "duration_min", label: "Minutes", type: "number", half: true },
  {
    name: "intensity",
    label: "Intensity",
    type: "select",
    half: true,
    options: Object.entries(INTENSITY_LABEL).map(([value, label]) => ({ value, label })),
  },
  { name: "exercises", label: "Exercises", type: "textarea", placeholder: "Bench 3×8 @ 60kg, Rows 3×10, Pull-ups 3×6" },
  { name: "notes", label: "Notes", type: "textarea" },
];

export const BODY_FIELDS: Field[] = [
  { name: "weight", label: "Weight (kg)", type: "number", half: true, min: 20, max: 400 },
  { name: "date", label: "Date", type: "date", required: true, half: true },
  { name: "body_fat", label: "Body fat (%)", type: "number", half: true, min: 0, max: 100 },
  { name: "waist", label: "Waist (cm)", type: "number", half: true, min: 0 },
  { name: "chest", label: "Chest (cm)", type: "number", half: true, min: 0 },
  { name: "arms", label: "Arms (cm)", type: "number", half: true, min: 0 },
  { name: "notes", label: "Notes", type: "textarea" },
];

export const FOOD_FIELDS: Field[] = [
  { name: "calories", label: "Calories (kcal)", type: "number", half: true, min: 0 },
  { name: "protein", label: "Protein (g)", type: "number", half: true, min: 0 },
  { name: "date", label: "Date", type: "date", required: true, half: true },
  { name: "water_l", label: "Water (L)", type: "number", half: true, min: 0 },
  { name: "notes", label: "Notes", type: "textarea" },
];

// ---------- Assistant prompts ----------

export const PLAN_WEEK = {
  label: "Plan my training week",
  message:
    "Plan my training for the next 7 days around my calendar, deadlines and energy. Be realistic for my workload this week. Create the workouts as tasks scheduled on specific days.",
  mode: "chat",
};

/**
 * The workout gap's prompt for the Ask menu: the one copy signalActions' workout_gap and the
 * palette share (§4.19), which the status sentence uses directly. The palette names it
 * "Find a 45-min workout slot" (§3.5), where no page says what the slot is for.
 */
export { FIND_WORKOUT_SLOT as FIND_SLOT } from "@/components/assistant/prompts";

