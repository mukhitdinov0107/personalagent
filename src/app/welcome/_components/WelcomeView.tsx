"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Circle, CircleCheck, ListChecks, Sun } from "lucide-react";
import { AssistantComposer, useComposerHeight } from "@/components/assistant/Composer";
import { OFFLINE_REASON, useAssistantOffline, useAssistantStore, useAssistantThread } from "@/components/assistant/store";
import { Thread } from "@/components/assistant/Thread";
import { usePageCommands } from "@/components/shell/CommandPalette";
import { Button, buttonClass } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { AreaDot, Icon } from "@/components/ui/glyphs";
import { HeaderBar, Readout } from "@/components/ui/PageHeader";
import { ErrorRow, Skeleton } from "@/components/ui/States";
import { cx, focusRing } from "@/components/ui/utils";
import { areaOf } from "@/lib/area";
import { mutate, useData } from "@/lib/client";
import { courseTitle } from "@/lib/course-name";
import { isPhoneLayout } from "@/lib/usePhone";
import type { IntakeState } from "@/lib/onboarding";
import type { Profile } from "@/lib/profile";
import type { Course, Goal, Memory, Project } from "@/lib/types";
import { secondPerson } from "@/lib/voice";

/*
 * /welcome (docs/DESIGN.md §5.15): the setup interview. Before it starts, one screen says what it
 * is; once it runs, the shared thread (in the interview's mode) sits beside "What it knows", which
 * fills in as the assistant files goals, projects, courses and memories. When the assistant wraps
 * up, the page offers Today.
 */

const URL = "/api/onboarding";
const MEMORIES_SHOWN = 8;

type Topic = { key: string; label: string; hint: string };
type Intake = {
  intake: IntakeState;
  topics: Topic[];
  profile: Profile;
  /** The profile's defaults (lib/profile), sent by the server: lib/profile is server code. */
  defaults?: Profile;
  goals: Goal[];
  projects: Project[];
  courses: Course[];
  memories: Memory[];
};

export function WelcomeView() {
  const router = useRouter();
  const thread = useAssistantThread();
  const store = useAssistantStore();
  const offline = useAssistantOffline();
  const { data, error, reload } = useData<Intake>(URL);
  const [starting, setStarting] = useState(false);
  const [knowsOpen, setKnowsOpen] = useState(false);
  // The interview finished while this page was open: keep the conversation on screen and offer Today.
  const [finishedHere, setFinishedHere] = useState(false);
  const lastStatus = useRef<IntakeState["status"] | null>(null);

  const status = data?.intake.status ?? null;
  useEffect(() => {
    if (lastStatus.current === "active" && status === "done") setFinishedHere(true);
    lastStatus.current = status;
  }, [status]);

  const interviewing = status === "active" || finishedHere;

  // Arriving mid-interview on a desktop, the composer takes focus (as on /ai).
  useEffect(() => {
    if (status === "active" && !isPhoneLayout()) store.focusComposer();
  }, [status, store]);

  const start = async () => {
    setStarting(true);
    try {
      await mutate(URL, "POST", { action: "start" }, { toast: "Couldn't start setup." });
      thread.send("Start the setup interview.", "onboarding", { origin: "ask", label: "Setup interview", context: null });
    } catch {
      // The data layer showed the error toast.
    } finally {
      setStarting(false);
    }
  };

  const skip = async () => {
    try {
      await mutate(URL, "POST", { action: "skip" }, { toast: "Couldn't skip setup." });
      router.push("/");
    } catch {
      // The data layer showed the error toast.
    }
  };

  // Also in ⌘K and, on a phone (where the header scrolls away), the top bar's ⋯.
  usePageCommands(
    interviewing
      ? [
          { id: "setup:knows", group: "Suggested", label: "What it knows", icon: ListChecks, run: () => setKnowsOpen(true) },
          { id: "setup:today", group: "Suggested", label: status === "done" ? "Go to Today" : "Finish later", icon: Sun, run: () => router.push("/") },
        ]
      : [],
  );

  const covered = data ? data.intake.covered.length : 0;
  const total = data?.topics.length ?? 7;

  return (
    <div className="flex flex-1 flex-col">
      <HeaderBar
        title="Setup"
        readouts={interviewing && data ? <Readout value={`${covered} of ${total}`} label="topics" /> : undefined}
        actions={
          interviewing ? (
            <span className="flex items-center gap-2">
              <Button variant="ghost" size="sm" className="lg:hidden" onClick={() => setKnowsOpen(true)}>
                What it knows
              </Button>
              {status === "done" ? (
                <Link href="/" data-touch="" data-variant="primary" className={buttonClass({ variant: "primary", size: "sm" })}>
                  Go to Today
                </Link>
              ) : (
                <Link href="/" data-touch="" className={buttonClass({ variant: "ghost", size: "sm" })}>
                  Finish later
                </Link>
              )}
            </span>
          ) : undefined
        }
      />

      {error && !data ? (
        <div className="px-8 pt-6 max-lg:px-6 max-md:px-4">
          <ErrorRow message="Couldn't load setup." detail={error} onRetry={() => void reload()} />
        </div>
      ) : !data ? (
        <div aria-hidden className="flex max-w-180 flex-col gap-3 px-8 pt-6 max-lg:px-6 max-md:px-4">
          <Skeleton className="h-6 w-80" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : !interviewing ? (
        <Intro data={data} offline={offline} starting={starting} onStart={() => void start()} onSkip={() => void skip()} />
      ) : (
        <div className="flex flex-1 gap-10 px-8 max-lg:px-6 max-md:px-4">
          <div className="flex min-w-0 max-w-180 flex-1 flex-col">
            <div className="flex-1 pt-6 pb-6 max-md:pt-4">
              <Thread variant="page" />
            </div>
            <ComposerDock>
              {status === "done" && (
                <p className="mb-3 text-ui text-fg-2">
                  Setup is done. Keep talking here, or correct anything on the{" "}
                  <Link href="/memory" className={cx("rounded-sm text-fg underline underline-offset-2", focusRing)}>
                    Memory
                  </Link>{" "}
                  page.
                </p>
              )}
              <AssistantComposer
                modes={[]}
                mode={status === "active" ? "onboarding" : "chat"}
                placeholder={status === "active" ? "Answer in your own words" : undefined}
              />
            </ComposerDock>
          </div>
          <aside aria-labelledby="knows-heading" className="w-70 shrink-0 max-lg:hidden">
            {/* Pinned under the 48px header with its own scroll, so the topics stay in view however long the thread gets. */}
            <div className="scroll-region sticky top-12 max-h-[calc(100dvh-64px)] overflow-y-auto pt-6 pb-6">
              <h2 id="knows-heading" className="text-heading text-fg">
                What it knows
              </h2>
              <Knowledge data={data} className="mt-4" />
            </div>
          </aside>
        </div>
      )}

      {data && (
        <Dialog open={knowsOpen} onClose={() => setKnowsOpen(false)} title="What it knows" width="form" cancelLabel="Close">
          <Knowledge data={data} />
        </Dialog>
      )}
    </div>
  );
}

/**
 * The composer docked under the conversation, as on /ai: it mounts with the interview, and while
 * it is on screen its height lifts the toasts clear of Send (useComposerHeight, §4.12).
 */
function ComposerDock({ children }: { children: ReactNode }) {
  const dock = useRef<HTMLDivElement>(null);
  useComposerHeight(dock);
  return (
    <div ref={dock} className="sticky bottom-0 z-5 bg-surface pt-2 pb-4 max-md:pb-3">
      {children}
    </div>
  );
}

// ---------- Before it starts ----------

function Intro({
  data,
  offline,
  starting,
  onStart,
  onSkip,
}: {
  data: Intake;
  offline: boolean;
  starting: boolean;
  onStart: () => void;
  onSkip: () => void;
}) {
  const again = data.intake.status === "done";
  return (
    <div className="max-w-180 px-8 pt-10 pb-16 max-lg:px-6 max-md:px-4 max-md:pt-6">
      <h2 className="text-title text-fg">{again ? "Run setup again" : "Let the assistant get to know you"}</h2>
      <p className="mt-2 max-w-140 text-body text-fg-2">
        {again
          ? "It asks again about what matters to you, your week and how you work, and updates your goals, projects and memory from your answers. What it already knows stays unless you change it."
          : "About ten minutes. It asks about what matters to you, your week and how you work, and sets up your goals, projects and memory as you answer. Stop whenever you like and pick it up later."}
      </p>
      <ol className="mt-6 flex flex-col">
        {data.topics.map((t, i) => (
          <li key={t.key} className="flex items-baseline gap-3 py-1.5">
            <span className="w-4 shrink-0 text-right text-ui text-fg-3 tabular">{i + 1}</span>
            <span className="min-w-0">
              <span className="text-ui font-medium text-fg">{t.label}</span>
              <span className="ml-2 text-ui text-fg-3">{t.hint}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-8 flex flex-wrap items-center gap-2">
        <Button variant="primary" loading={starting} disabled={offline} title={offline ? OFFLINE_REASON : undefined} onClick={onStart} className="max-md:w-full">
          {again ? "Run setup again" : "Start setup"}
        </Button>
        {data.intake.status === "new" && (
          <Button variant="ghost" onClick={onSkip}>
            Skip for now
          </Button>
        )}
      </div>
      {offline && (
        <p className="mt-3 text-ui text-fg-3">
          The assistant isn’t connected.{" "}
          {/* Inside a sentence the link is told apart by its underline, not a shade (§2.2). */}
          <Link href="/settings#assistant" className={cx("rounded-sm text-fg underline underline-offset-2", focusRing)}>
            Add your API key in Settings.
          </Link>
        </p>
      )}
    </div>
  );
}

// ---------- What it knows ----------

function Group({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="mt-6 first:mt-0">
      <h3 className="flex items-baseline gap-1.5 text-ui font-semibold text-fg">
        {title}
        {count != null && <span className="font-normal text-fg-3 tabular">{count}</span>}
      </h3>
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

/**
 * Hours and focus as known facts only once they are: the interview covered the topic that asks
 * (Your week, Focus and energy) or the values differ from the defaults. Until then they read as
 * what they are, the defaults it ranks by, in fg-3.
 */
export function ProfileHours({ profile, defaults, covered }: { profile: Profile; defaults?: Profile; covered: readonly string[] }) {
  // Without the defaults to compare with, everything on file reads as known.
  const d = defaults ?? profile;
  const hoursKnown = covered.includes("week") || profile.workday_start !== d.workday_start || profile.workday_end !== d.workday_end;
  const focusKnown = covered.includes("energy") || profile.deep_work !== d.deep_work || profile.session_min !== d.session_min;
  const hours = `${profile.workday_start}–${profile.workday_end}`;
  const focus = `deep work in the ${profile.deep_work}, ${profile.session_min} min sessions`;
  const known = [hoursKnown && `Works ${hours}.`, focusKnown && `${focus.charAt(0).toUpperCase()}${focus.slice(1)}.`].filter(Boolean).join(" ");
  const assumed = [!hoursKnown && `works ${hours}`, !focusKnown && focus].filter(Boolean).join(", ");
  return (
    <>
      {known && <p className="mt-1 text-ui text-fg-2">{known}</p>}
      {assumed && <p className="mt-1 text-ui text-fg-3">Defaults until it asks: {assumed}.</p>}
    </>
  );
}

/** Topics covered, then everything the interview has filed so far. Sections appear as they fill. */
function Knowledge({ data, className }: { data: Intake; className?: string }) {
  const { intake, topics, profile, defaults, goals, projects, courses, memories } = data;
  const [allMemories, setAllMemories] = useState(false);
  const shown = allMemories ? memories : memories.slice(0, MEMORIES_SHOWN);
  return (
    <div className={className}>
      <Group title="Topics" count={intake.covered.length}>
        <ul className="flex flex-col">
          {topics.map((t) => {
            const done = intake.covered.includes(t.key as IntakeState["covered"][number]);
            return (
              <li key={t.key} className="flex h-7 items-center gap-2">
                <Icon icon={done ? CircleCheck : Circle} size={14} className={done ? "text-fg-2" : "text-fg-4"} />
                <span className={cx("truncate text-ui", done ? "text-fg" : "text-fg-3")}>{t.label}</span>
                <span className="sr-only">{done ? "covered" : "not yet"}</span>
              </li>
            );
          })}
        </ul>
      </Group>

      <Group title="Profile">
        {profile.name && <p className="text-ui font-medium text-fg">{profile.name}</p>}
        {profile.about && <p className="mt-0.5 text-ui text-fg-2">{secondPerson(profile.about)}</p>}
        <ProfileHours profile={profile} defaults={defaults} covered={intake.covered} />
      </Group>

      {goals.length > 0 && (
        <Group title="Goals" count={goals.length}>
          <ul className="flex flex-col">
            {goals.map((g) => (
              <li key={g.id} className="flex min-h-7 items-center gap-2 py-0.5">
                <AreaDot area={areaOf(g.area)} />
                <span className="min-w-0 text-ui text-fg">{g.title}</span>
              </li>
            ))}
          </ul>
        </Group>
      )}

      {projects.length > 0 && (
        <Group title="Projects" count={projects.length}>
          <ul className="flex flex-col">
            {projects.map((p) => (
              <li key={p.id} className="flex min-h-7 items-center py-0.5 text-ui text-fg">
                {p.name}
              </li>
            ))}
          </ul>
        </Group>
      )}

      {courses.length > 0 && (
        <Group title="Courses" count={courses.length}>
          <ul className="flex flex-col">
            {courses.map((c) => (
              <li key={c.id} className="flex min-h-7 items-center py-0.5 text-ui text-fg">
                <span className="truncate">{courseTitle(c)}</span>
              </li>
            ))}
          </ul>
        </Group>
      )}

      {memories.length > 0 && (
        <Group title="Remembered" count={memories.length}>
          <ul className="flex flex-col gap-1.5">
            {shown.map((m) => (
              <li key={m.id} className="line-clamp-3 text-ui text-fg-2">
                {secondPerson(m.content)}
              </li>
            ))}
          </ul>
          <div className="mt-1 flex items-center gap-1">
            {memories.length > MEMORIES_SHOWN && (
              <Button variant="ghost" size="sm" flush="start" onClick={() => setAllMemories((v) => !v)}>
                {allMemories ? "Show fewer" : `Show all ${memories.length}`}
              </Button>
            )}
            <Link href="/memory" data-touch="" className={buttonClass({ variant: "ghost", size: "sm", flush: memories.length > MEMORIES_SHOWN ? undefined : "start" })}>
              Open Memory
            </Link>
          </div>
        </Group>
      )}
    </div>
  );
}

