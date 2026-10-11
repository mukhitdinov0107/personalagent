"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Dumbbell, MessageSquare, Scale, Utensils } from "lucide-react";
import { askAssistant, useAssistantOffline } from "@/components/assistant/store";
import { EntityForm, type Field } from "@/components/EntityForm";
import { usePageCommands } from "@/components/shell/CommandPalette";
import { Button, SplitButton } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { HeaderBar } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import type { WorkingHours } from "@/lib/day";
import { useShortcut } from "@/lib/keys";
import type { FitnessSummary } from "@/lib/fitness";
import type { BodyMetric, NutritionLog, Workout } from "@/lib/types";
import { AskMenu } from "@/components/assistant/AskMenu";
import { NewParam } from "@/components/shell/NewParam";
import { Measurements, WeightChart } from "./Body";
import { GridReadout, StatColumns, StatusLine, TrainingGrid, type Stat } from "./Consistency";
import {
  BODY_FIELDS,
  FIND_SLOT,
  FOOD_FIELDS,
  PLAN_WEEK,
  WORKOUT_FIELDS,
  addDays,
  change30,
  durationFigures,
  fitnessDay,
  foodByDay,
  linkedDay,
  mondayOf,
  signed,
  weekStats,
  weeklyTrend,
} from "./fitness";
import { Nutrition } from "./Nutrition";
import { Sessions } from "./Sessions";

/*
 * /fitness (docs/DESIGN.md §5.10). Board template: the status sentence, then the 12-week grid with
 * the three stat columns beside it (one band; stacked under it in a narrow pane), then Sessions
 * beside Weight, Measurements and Nutrition. Phones fold the header into the top bar and get one
 * full-width Log button under the status sentence, a 6-week grid, stacked stats and a Segmented
 * control for Sessions, Body and Nutrition. With nothing logged at all, the page is one empty state.
 * The band and the Sessions split both open at a 920px content width.
 */

type Form = { table: "workouts" | "body_metrics" | "nutrition_logs"; title: string; fields: Field[]; initial: Record<string, unknown> } | null;
type Tab = "sessions" | "body" | "nutrition";

export function FitnessPage() {
  const workouts = useData<Workout[]>("/api/data/workouts");
  const body = useData<BodyMetric[]>("/api/data/body_metrics");
  const food = useData<NutritionLog[]>("/api/data/nutrition_logs");
  // Whether today already holds a workout, checked on the server against today's plan, calendar and tasks.
  const summary = useData<FitnessSummary>("/api/fitness");
  // The working hours set when the day rolls over (lib/day); the shell has them cached already.
  const prefs = useData<{ profile: WorkingHours }>("/api/profile");
  const hours = prefs.data?.profile ?? null;
  const now = useNow();
  const offline = useAssistantOffline();
  const [form, setForm] = useState<Form>(null);
  const [tab, setTab] = useState<Tab>("sessions");
  // Today is the habit day: until the rollover (04:00) a late session is the evening's, as on Goals.
  // Known once the hours are (or failed to load, then the default rollover).
  const today = now && (hours || prefs.error) ? fitnessDay(now, hours) : null;
  // A create form always opens dated: the given day, else today (read now if the clock hasn't ticked yet).
  const day = (date?: string) => date ?? today ?? fitnessDay(new Date(), hours);

  const logWorkout = (date?: string) =>
    setForm({ table: "workouts", title: "Log workout", fields: WORKOUT_FIELDS, initial: { kind: "strength", date: day(date) } });
  const weighIn = () => setForm({ table: "body_metrics", title: "Weigh-in", fields: BODY_FIELDS, initial: { date: day() } });
  const logMeals = (date?: string) => setForm({ table: "nutrition_logs", title: "Log meals", fields: FOOD_FIELDS, initial: { date: day(date) } });
  const editWorkout = (w: Workout) => setForm({ table: "workouts", title: "Edit workout", fields: WORKOUT_FIELDS, initial: w });
  const editBody = (m: BodyMetric) => setForm({ table: "body_metrics", title: "Edit weigh-in", fields: BODY_FIELDS, initial: m });
  const editFood = (l: NutritionLog) => setForm({ table: "nutrition_logs", title: "Edit meals", fields: FOOD_FIELDS, initial: l });

  useShortcut("page", "n", () => logWorkout(), { label: "Log workout" });
  usePageCommands([
    { id: "create:workout", group: "Create", label: "Log workout", icon: Dumbbell, kbd: "n", run: () => logWorkout() },
    { id: "create:weigh-in", group: "Create", label: "Weigh-in", icon: Scale, run: weighIn },
    { id: "create:meals", group: "Create", label: "Log meals", icon: Utensils, run: () => logMeals() },
    // The palette's own ids (§3.5), so these replace its global entries here instead of repeating them.
    { id: "ask:training", group: "Ask the assistant", label: PLAN_WEEK.label, icon: MessageSquare, disabled: offline, run: () => askAssistant(PLAN_WEEK) },
    {
      id: "ask:slot",
      group: "Ask the assistant",
      label: "Find a 45-min workout slot",
      icon: MessageSquare,
      disabled: offline,
      run: () => askAssistant({ ...FIND_SLOT, label: "Find a 45-min workout slot" }),
    },
  ]);

  const w = workouts.data;
  const sorted = useMemo(() => (w ? [...w].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id) : []), [w]);

  const error = workouts.error ?? body.error ?? food.error;
  const loaded = Boolean(w && body.data && food.data && today);
  // Unknown until the summary arrives; a summary that fails says nothing, so the gap keeps its action.
  const workoutToday = summary.data ? summary.data.workoutToday : summary.error ? false : null;

  // Phones: the one Log primary (§5.10 mobile), a designed full-width button in the page body.
  const phoneLog = (
    <Menu
      label="Log"
      trigger={
        <Button variant="primary" size="lg" className="w-full md:hidden">
          Log
          <Icon icon={ChevronDown} size={16} />
        </Button>
      }
    >
      <MenuItem icon={Dumbbell} onSelect={() => logWorkout()}>
        Workout
      </MenuItem>
      <MenuItem icon={Scale} onSelect={weighIn}>
        Weigh-in
      </MenuItem>
      <MenuItem icon={Utensils} onSelect={() => logMeals()}>
        Meals
      </MenuItem>
    </Menu>
  );

  let content;
  if (error && !loaded)
    content = (
      <ErrorRow
        message="Couldn't load fitness."
        detail={error}
        onRetry={() => void Promise.all([workouts.reload(), body.reload(), food.reload()])}
      />
    );
  else if (!loaded) content = <FitnessSkeleton />;
  else if (!sorted.length && !body.data!.length && !food.data!.length)
    // First run: one page-level empty state, like every other page; no empty sections under it.
    content = (
      <EmptyState
        icon={Dumbbell}
        title="Log your first session."
        body="Or tell the assistant “did 40 min upper body” and it files it."
        action={
          <Button kbd="n" onClick={() => logWorkout()}>
            Log workout
          </Button>
        }
        className="pt-10"
      />
    );
  else {
    const t = today!;
    const week = weekStats(sorted, mondayOf(t));
    const lastWeek = weekStats(sorted, addDays(mondayOf(t), -7));
    const weights = [...body.data!]
      .filter((m) => m.weight !== null)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((m) => ({ date: m.date, value: m.weight as number }));
    const latest = weights.at(-1) ?? null;
    const trend = weeklyTrend(weights, t);
    const delta = change30(weights, t);
    const last7 = foodByDay(
      food.data!,
      Array.from({ length: 7 }, (_, i) => addDays(t, i - 6)),
    ).filter((d) => d.logs.length);
    const avg = (xs: (number | null)[]) => {
      const v = xs.filter((x): x is number => x !== null);
      return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
    };
    const protein = avg(last7.map((d) => d.protein));
    const kcal = avg(last7.map((d) => d.calories));
    // "2 sessions  1 h 27 min": the same figures, in the same words, as the week's Sessions header.
    const volume = (s: { sessions: number; minutes: number }) => [
      { value: String(s.sessions), unit: s.sessions === 1 ? "session" : "sessions" },
      durationFigures(s.minutes),
    ];
    // An empty week says nothing the status sentence doesn't ("6 days since your last session"), so
    // the column shows last week's volume instead, labeled as such, with this week's 0 as its note.
    const showLastWeek = week.sessions === 0 && lastWeek.sessions > 0;

    const stats: Stat[] = [
      showLastWeek
        ? { label: "Training, last week", values: volume(lastWeek), notes: ["None yet this week"] }
        : { label: "Training", values: volume(week), notes: ["This week, Mon–Sun"] },
      {
        label: "Body weight",
        // One measured value; the derived trend and change sit in the quiet note line (§4.16), uncolored.
        // A narrow column breaks the line only between the two phrases, never inside "30 days".
        values: [{ value: latest ? latest.value.toFixed(1) : null, unit: "kg" }],
        notes: [
          trend !== null || delta !== null
            ? [trend !== null && `${signed(trend)} kg a week`, delta !== null && `${signed(delta)} kg in 30 days`]
                .filter((x): x is string => Boolean(x))
                .map((phrase) => phrase.replace(/ /g, "\u00a0"))
                .join(", ")
            : latest
              ? "Not enough weigh-ins for a trend"
              : "No weigh-ins yet",
        ],
      },
      {
        label: "Nutrition, last 7 days",
        values: [
          { value: protein === null ? null : String(protein), unit: "g protein a day" },
          { value: kcal === null ? null : kcal.toLocaleString("en-US"), unit: "kcal a day" },
        ],
        notes: [`${last7.length} of 7 days logged`],
      },
    ];

    content = (
      <>
        {sorted.length > 0 ? (
          <>
            <StatusLine last={sorted[0]} today={t} workoutToday={workoutToday} />
            <div className="mt-4 md:hidden">{phoneLog}</div>
            {/* One band in a wide pane: the grid, then the three stat columns beside it, each after
                a hairline that runs the band's height. Narrower, the stats sit under the grid
                between hairlines. */}
            <div className="mt-6 max-md:mt-4 @min-[920px]:grid @min-[920px]:grid-cols-[auto_minmax(0,1fr)] @min-[920px]:gap-x-6">
              <section aria-label="Consistency" className="min-w-0">
                <GridReadout workouts={sorted} today={t} weeks={12} className="mb-2 max-md:hidden" />
                <GridReadout workouts={sorted} today={t} weeks={6} className="mb-2 md:hidden" />
                <TrainingGrid workouts={sorted} today={t} weeks={12} onDay={(d, s) => (s[0] ? editWorkout(s[0]) : logWorkout(d))} className="max-md:hidden" />
                <TrainingGrid workouts={sorted} today={t} weeks={6} fill onDay={(d, s) => (s[0] ? editWorkout(s[0]) : logWorkout(d))} className="md:hidden" />
              </section>
              <StatColumns
                stats={stats}
                className="mt-8 border-y border-line py-5 max-md:mt-6 @min-[920px]:mt-0 @min-[920px]:border-y-0 @min-[920px]:border-l @min-[920px]:py-0 @min-[920px]:pl-6"
              />
            </div>
          </>
        ) : (
          <>
            {/* Weigh-ins or meals but no sessions yet: Sessions says so itself, below. */}
            <div className="md:hidden">{phoneLog}</div>
            <StatColumns stats={stats} className="border-y border-line py-5 max-md:mt-6" />
          </>
        )}

        <div className="mt-6 md:hidden">
          <Segmented
            label="Show"
            value={tab}
            onChange={setTab}
            options={[
              { value: "sessions", label: "Sessions" },
              { value: "body", label: "Body" },
              { value: "nutrition", label: "Nutrition" },
            ]}
          />
        </div>

        <div className="mt-10 grid grid-cols-1 items-start gap-x-10 gap-y-10 max-md:mt-6 @min-[920px]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <Sessions
            workouts={sorted}
            today={t}
            onEdit={editWorkout}
            onLog={() => logWorkout()}
            className={cx(tab !== "sessions" && "max-md:hidden")}
          />
          <div className="flex min-w-0 flex-col gap-10">
            <WeightChart metrics={body.data!} today={t} onWeighIn={weighIn} className={cx(tab !== "body" && "max-md:hidden")} />
            <Measurements metrics={body.data!} onEdit={editBody} onWeighIn={weighIn} className={cx(tab !== "body" && "max-md:hidden")} />
            <Nutrition logs={food.data!} today={t} onLog={logMeals} onEdit={editFood} className={cx(tab !== "nutrition" && "max-md:hidden")} />
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {/* No readouts: the Training column below says this week's sessions and minutes. Phones fold
          the bar into the top bar (its ⋯ holds Log workout, Weigh-in and Log meals) and log from
          the full-width Log button in the page. */}
      <HeaderBar
        title="Fitness"
        phoneActions={false}
        actions={
          <>
            <AskMenu prompts={[PLAN_WEEK, FIND_SLOT]} />
            <SplitButton
              variant="primary"
              kbd="n"
              onClick={() => logWorkout()}
              menuLabel="More to log"
              menu={
                <>
                  <MenuItem icon={Scale} onSelect={weighIn}>
                    Weigh-in
                  </MenuItem>
                  <MenuItem icon={Utensils} onSelect={() => logMeals()}>
                    Log meals
                  </MenuItem>
                </>
              }
            >
              Log workout
            </SplitButton>
          </>
        }
      />

      <div className="@container mx-auto max-w-300 px-8 pt-6 pb-16 max-lg:px-6 max-md:px-4">{content}</div>

      {form && (
        <EntityForm
          key={`${form.table}-${String(form.initial.id ?? "new")}`}
          table={form.table}
          title={form.title}
          fields={form.fields}
          initial={form.initial}
          onClose={() => setForm(null)}
        />
      )}
      {/* Read ?new= once today is known, so the form opens with its date filled. */}
      {today && (
        <NewParam
          onNew={(kind, params) => {
            // A habit toast's Log workout names the day the habit was ticked for.
            if (kind === "workout") logWorkout(linkedDay(params.get("date"), today));
            else if (kind === "weigh-in") weighIn();
            else if (kind === "meals") logMeals();
          }}
        />
      )}
    </>
  );
}

function FitnessSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="h-5 w-80 max-w-full" />
      <div className="mt-6 @min-[920px]:grid @min-[920px]:grid-cols-[auto_minmax(0,1fr)] @min-[920px]:gap-x-6">
        <Skeleton className="h-36 w-56 max-w-full" />
        <Skeleton className="mt-8 h-24 w-full @min-[920px]:mt-0 @min-[920px]:h-36" />
      </div>
      <div className="mt-10 grid grid-cols-1 gap-10 @min-[920px]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}


