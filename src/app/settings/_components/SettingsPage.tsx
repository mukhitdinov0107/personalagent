"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Copy, Info, RefreshCw } from "lucide-react";
import { assistantStore } from "@/components/assistant/store";
import { useShell } from "@/components/shell/useShell";
import { loadSample, removeSample } from "@/components/today/sample";
import { Button, IconButton, buttonClass } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { Input, NativeSelect, Textarea } from "@/components/ui/Field";
import { HealthDot } from "@/components/ui/glyphs";
import { HeaderBar } from "@/components/ui/PageHeader";
import { Popover } from "@/components/ui/Popover";
import { Segmented } from "@/components/ui/Segmented";
import { ErrorRow, Skeleton } from "@/components/ui/States";
import { Switch } from "@/components/ui/Switch";
import { toast } from "@/components/ui/Toast";
import { cx } from "@/components/ui/utils";
import { api, mutate, useData } from "@/lib/client";
import { modelLabel, monthDay, pluralize } from "@/lib/format";
import { setSingleKeyShortcuts, useSingleKeyShortcuts } from "@/lib/keys";
import type { IntakeState } from "@/lib/onboarding";
import { DEFAULT_ROLLOVER, rolloverTime } from "@/lib/day";
import type { Automation, Profile } from "@/lib/profile";
import type { SampleStatus } from "@/lib/seed";
import { setSystemNotifications, useSystemNotifications, type SystemNotificationState } from "@/lib/systemNotifications";
import type { ChatMessage, Memory } from "@/lib/types";
import { secondPerson } from "@/lib/voice";
import { SettingsRow, SettingsSection, useSavedFlash } from "./SettingsRow";

/*
 * /settings (docs/DESIGN.md §5.14). Document template: Profile, Your day, Assistant, Automation,
 * Notifications and Data. Every control saves on change or blur (optimistic PUT /api/profile, or
 * this device's storage for Single-key shortcuts and System notifications), flashes "Saved" and
 * shows its own error. The .env.local instructions appear here and nowhere else.
 */

type ProfileResponse = { profile: Profile; automation: Automation };
const PROFILE_URL = "/api/profile";

/** Saves part of the profile or automation; resolves true once the server has it. */
function save(patch: { profile?: Partial<Profile>; automation?: Partial<Automation> }): Promise<boolean> {
  return mutate(PROFILE_URL, "PUT", patch, {
    optimistic: (draft) =>
      draft.update<ProfileResponse>(PROFILE_URL, (d) =>
        d
          ? {
              ...d,
              profile: patch.profile ? { ...d.profile, ...patch.profile } : d.profile,
              automation: patch.automation ? { ...d.automation, ...patch.automation } : d.automation,
            }
          : d,
      ),
    toast: false,
  }).then(
    () => true,
    () => false,
  );
}

/** A row's save state: when it last saved, and why it last failed. */
function useRowSave() {
  const [savedAt, flash] = useSavedFlash();
  const [error, setError] = useState<string | null>(null);
  const run = async (patch: Parameters<typeof save>[0]) => {
    setError(null);
    if (await save(patch)) flash();
    else setError("Couldn't save. Check the connection and try again.");
  };
  return { savedAt, error, setError, run };
}

export function SettingsPage() {
  const { data, error, reload } = useData<ProfileResponse>(PROFILE_URL);
  let body;
  if (error && !data) body = <ErrorRow message="Couldn't load settings." detail={error} onRetry={() => void reload()} />;
  else if (!data)
    body = (
      <div aria-hidden className="flex flex-col gap-3">
        <Skeleton className="h-5 w-24" />
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    );
  else
    body = (
      <>
        <ProfileSection profile={data.profile} />
        <DaySection profile={data.profile} />
        <AssistantSection />
        <AutomationSection automation={data.automation} />
        <NotificationsSection automation={data.automation} />
        <DataSection />
      </>
    );
  return (
    <>
      <HeaderBar title="Settings" width="document" />
      {/* The Document template (§2.11): a 720px column inside the page gutters, under the title. */}
      <div className="px-8 pt-6 pb-16 max-lg:px-6 max-md:px-4">
        <div className="mx-auto max-w-180">{body}</div>
      </div>
    </>
  );
}

// ---------- Profile ----------

export function ProfileSection({ profile }: { profile: Profile }) {
  const nameId = useId();
  const aboutId = useId();
  const name = useRowSave();
  const about = useRowSave();
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [aboutDraft, setAboutDraft] = useState<string | null>(null);
  // In the second person, as Memory shows what the assistant knows (lib/voice): an About saved as
  // "User is a CS student…" before that rule reads "You are…". Only an edit the person makes is saved.
  const aboutShown = secondPerson(profile.about);
  return (
    <SettingsSection id="profile" title="Profile">
      <SettingsRow label="Name" htmlFor={nameId} description="The assistant calls you by this name." savedAt={name.savedAt} error={name.error}>
        <div className="w-60 max-md:w-full">
          <Input
            id={nameId}
            value={nameDraft ?? profile.name}
            autoComplete="name"
            placeholder="Your name"
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => {
              if (nameDraft !== null && nameDraft.trim() !== profile.name) void name.run({ profile: { name: nameDraft.trim() } });
              setNameDraft(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </div>
      </SettingsRow>
      <SettingsRow
        label="About you"
        htmlFor={aboutId}
        wide
        description="What you study, build and aim for. The assistant reads this every time."
        savedAt={about.savedAt}
        error={about.error}
      >
        <Textarea
          id={aboutId}
          value={aboutDraft ?? aboutShown}
          onChange={(e) => setAboutDraft(e.target.value)}
          onBlur={() => {
            if (aboutDraft !== null && aboutDraft !== aboutShown) void about.run({ profile: { about: aboutDraft } });
            setAboutDraft(null);
          }}
        />
      </SettingsRow>
      <SetupRow />
    </SettingsSection>
  );
}

// ---------- Your day ----------

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Reads "9", "930", "9:30", "21.30" or "0930" as "09:30"; null when it isn't a time. */
function readTime(text: string): string | null {
  const m = /^(\d{1,2})(?:[:.h]?(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  return h < 24 && min < 60 ? `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` : null;
}

/** A 24-hour time field ("09:00" everywhere, §2.5): text, so the browser's 12-hour picker never shows. */
function TimeInput({
  id,
  label,
  value,
  disabled,
  invalid,
  describedBy,
  onCommit,
  onInvalid,
  onValid,
}: {
  id: string;
  label: string;
  value: string;
  disabled?: boolean;
  /** Marks the field invalid for assistive tech; the row shows the message. */
  invalid?: boolean;
  /** The row's error id, so the message is read with the field. */
  describedBy?: string;
  /** A changed, valid time. */
  onCommit: (time: string) => void;
  /** The draft didn't parse; the field keeps it so it can be fixed. */
  onInvalid: () => void;
  /** The draft parsed, changed or not, so any earlier "Enter a time" message can go. */
  onValid: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      id={id}
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      inputMode="numeric"
      autoComplete="off"
      placeholder="00:00"
      maxLength={5}
      disabled={disabled}
      value={draft ?? value}
      className="tabular"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft === null) return;
        const time = readTime(draft);
        if (!time) {
          onInvalid();
          return;
        }
        setDraft(null);
        onValid();
        if (time !== value) onCommit(time);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}
const SESSION_PRESETS = ["25", "45", "60", "90"] as const;
type SessionChoice = (typeof SESSION_PRESETS)[number] | "custom";

function DaySection({ profile }: { profile: Profile }) {
  const startId = useId();
  const endId = useId();
  const deepId = useId();
  const sessionId = useId();
  const minutesId = useId();
  const keysId = useId();
  const rolloverId = useId();
  const hours = useRowSave();
  const rollover = useRowSave();
  const [badRollover, setBadRollover] = useState(false);
  // When one day becomes the next (lib/day): the set time, or the workday's nearer edge when it runs through it.
  const rolloverSet = profile.day_rollover ?? DEFAULT_ROLLOVER;
  const turnsAt = rolloverTime(profile);
  const deep = useRowSave();
  const session = useRowSave();
  // Single-key shortcuts (WCAG 2.1.4, §3.10): a per-device choice, the same one as the ? sheet's switch.
  const singleKeys = useSingleKeyShortcuts();
  const [keysSavedAt, flashKeys] = useSavedFlash();
  // Which working-hours fields hold a time that didn't parse. Kept apart from the save error so a
  // save of one field never hides the other's unfixed draft, and fixing a field clears its message.
  const [badStart, setBadStart] = useState(false);
  const [badEnd, setBadEnd] = useState(false);
  const hoursMessage = badStart ? "Enter a time, like 09:00." : badEnd ? "Enter a time, like 22:00." : hours.error;
  const hoursError = hoursMessage ? `${startId}-error` : undefined;
  const preset = (SESSION_PRESETS as readonly string[]).includes(String(profile.session_min));
  const [custom, setCustom] = useState(!preset);
  const [minutes, setMinutes] = useState<string | null>(null);

  const shownStart = profile.workday_start;
  const shownEnd = profile.workday_end;
  const overnight = TIME.test(shownStart) && TIME.test(shownEnd) && shownEnd < shownStart;

  const commitMinutes = () => {
    if (minutes === null) return;
    const n = Number(minutes);
    if (minutes.trim() === "" || !Number.isInteger(n) || n < 5 || n > 180) {
      session.setError("Enter whole minutes from 5 to 180.");
      return;
    }
    setMinutes(null);
    if (n !== profile.session_min) void session.run({ profile: { session_min: n } });
    else session.setError(null);
  };

  const choice: SessionChoice = custom ? "custom" : (String(profile.session_min) as SessionChoice);

  return (
    <SettingsSection id="day" title="Your day">
      <SettingsRow
        label="Working hours"
        htmlFor={startId}
        description={
          overnight
            ? `Overnight, ${shownStart} to ${shownEnd}. Inbox suggestions and the morning plan stay inside these hours.`
            : "Inbox suggestions and the morning plan stay inside these hours."
        }
        savedAt={hours.savedAt}
        error={hoursMessage}
      >
        <div className="flex items-center gap-2 text-ui text-fg-3">
          <div className="w-20 max-md:w-24">
            <TimeInput
              id={startId}
              label="Day starts"
              value={profile.workday_start}
              invalid={badStart}
              describedBy={hoursError}
              onInvalid={() => setBadStart(true)}
              onValid={() => {
                setBadStart(false);
                hours.setError(null);
              }}
              onCommit={(workday_start) => void hours.run({ profile: { workday_start } })}
            />
          </div>
          <label htmlFor={endId}>to</label>
          <div className="w-20 max-md:w-24">
            <TimeInput
              id={endId}
              label="Day ends"
              value={profile.workday_end}
              invalid={badEnd}
              describedBy={hoursError}
              onInvalid={() => setBadEnd(true)}
              onValid={() => {
                setBadEnd(false);
                hours.setError(null);
              }}
              onCommit={(workday_end) => void hours.run({ profile: { workday_end } })}
            />
          </div>
        </div>
      </SettingsRow>
      <SettingsRow
        label="New day starts"
        htmlFor={rolloverId}
        description={
          turnsAt === rolloverSet
            ? "Until then the night still counts as the day before, for habits, workouts and Today."
            : `Your working hours run through ${rolloverSet}, so the day turns over at ${turnsAt}.`
        }
        savedAt={rollover.savedAt}
        error={badRollover ? "Enter a time, like 04:00." : rollover.error}
      >
        <div className="w-20 max-md:w-24">
          <TimeInput
            id={rolloverId}
            label="New day starts"
            value={rolloverSet}
            invalid={badRollover}
            describedBy={badRollover || rollover.error ? `${rolloverId}-error` : undefined}
            onInvalid={() => setBadRollover(true)}
            onValid={() => {
              setBadRollover(false);
              rollover.setError(null);
            }}
            onCommit={(day_rollover) => void rollover.run({ profile: { day_rollover } })}
          />
        </div>
      </SettingsRow>
      <SettingsRow label="Deep work" labelId={deepId} description="When you do your hardest work" savedAt={deep.savedAt} error={deep.error}>
        <Segmented
          label="Deep work"
          value={profile.deep_work}
          onChange={(deep_work) => void deep.run({ profile: { deep_work } })}
          options={[
            { value: "morning", label: "Morning" },
            { value: "afternoon", label: "Afternoon" },
            { value: "evening", label: "Evening" },
          ]}
        />
      </SettingsRow>
      <SettingsRow
        label="Focus session"
        labelId={sessionId}
        description={custom ? "Default timer length, 5 to 180 minutes" : "Default timer length, in minutes"}
        savedAt={session.savedAt}
        error={session.error}
        errorId={`${minutesId}-error`}
      >
        <div className="flex min-w-0 items-center gap-2 max-md:w-full max-md:flex-col max-md:items-stretch">
          <Segmented
            label="Focus session"
            value={choice}
            onChange={(v) => {
              session.setError(null);
              if (v === "custom") {
                setCustom(true);
                return;
              }
              setCustom(false);
              setMinutes(null);
              if (Number(v) !== profile.session_min) void session.run({ profile: { session_min: Number(v) } });
            }}
            options={[...SESSION_PRESETS.map((p) => ({ value: p, label: p })), { value: "custom" as const, label: "Custom" }]}
          />
          {custom && (
            <span className="flex items-center gap-2">
              <span className="w-20 max-md:w-28">
                <Input
                  id={minutesId}
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={180}
                  step={5}
                  aria-label="Focus session minutes"
                  aria-invalid={Boolean(session.error) || undefined}
                  aria-describedby={session.error ? `${minutesId}-error` : undefined}
                  value={minutes ?? String(profile.session_min)}
                  className="tabular"
                  onChange={(e) => setMinutes(e.target.value)}
                  onBlur={commitMinutes}
                  onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                />
              </span>
              <label htmlFor={minutesId} className="text-ui text-fg-3">
                min
              </label>
            </span>
          )}
        </div>
      </SettingsRow>
      <SettingsRow
        label="Single-key shortcuts"
        htmlFor={keysId}
        inline
        top
        description="Letters such as C, F and X act on their own. Turn this off if you use speech input or press keys by accident. Saved on this device."
        savedAt={keysSavedAt}
      >
        <Switch
          id={keysId}
          checked={singleKeys}
          onChange={(on) => {
            setSingleKeyShortcuts(on);
            flashKeys();
          }}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

// ---------- Assistant ----------

const ENV_LINE = "ANTHROPIC_API_KEY=";

function AssistantSection() {
  const shell = useShell();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const s = await api<{ hasApiKey: boolean; model: string }>("/api/status");
      setResult(s.hasApiKey ? `The server answered. It has a key for ${modelLabel(s.model)}.` : "The server answered, but it has no API key.");
    } catch (e) {
      setResult(`Couldn't reach the server. ${e instanceof Error ? e.message : ""}`.trim());
    } finally {
      setTesting(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ENV_LINE);
      toast("Copied ANTHROPIC_API_KEY=", { detail: "Paste it into .env.local with your key." });
    } catch {
      toast("Couldn't copy", { tone: "error", detail: "Select the text and copy it instead." });
    }
  };

  return (
    <SettingsSection id="assistant" title="Assistant">
      {!shell ? (
        <Skeleton className="my-3 h-8 w-full" />
      ) : shell.hasApiKey ? (
        <SettingsRow
          label="Status"
          description={
            <span className="flex flex-col gap-0.5">
              <span className="text-fg">
                <HealthDot health="good" label={`Connected to ${modelLabel(shell.model)}`} />
              </span>
              {result && <span aria-live="polite">{result}</span>}
            </span>
          }
        >
          <Button size="sm" icon={RefreshCw} loading={testing} onClick={() => void test()}>
            Test connection
          </Button>
        </SettingsRow>
      ) : (
        <SettingsRow
          label="Status"
          description={
            <span className="flex flex-col gap-0.5">
              <span className="text-fg">
                <HealthDot health="none" label="Not connected" />
              </span>
              <span className="select-text">Add ANTHROPIC_API_KEY to .env.local, then restart.</span>
            </span>
          }
        >
          <Button size="sm" icon={Copy} onClick={() => void copy()}>
            Copy
          </Button>
        </SettingsRow>
      )}
      <SpendRow />
    </SettingsSection>
  );
}

type SpendPeriod = { requests: number; cost: number; cacheShare: number | null };

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "$0.42"; a few tenths of a cent read "under $0.01" rather than a false "$0.00". */
const usd = (n: number) => (n > 0 && n < 0.005 ? "under $0.01" : USD.format(n));

/**
 * What the assistant cost this month (GET /api/usage): every Claude call's token counts at list
 * prices, so a change that stops the cache working shows up here.
 */
function SpendRow() {
  const { data } = useData<{ today: SpendPeriod; month: SpendPeriod }>("/api/usage");
  if (!data) return null;
  const { month, today } = data;
  const cache = month.cacheShare != null ? ` ${Math.round(month.cacheShare * 100)}% of the input came from the cache.` : "";
  return (
    <SettingsRow
      label="Spend this month"
      description={
        month.requests
          ? `Estimated at list prices from ${pluralize(month.requests, "request")}.${cache} Today ${usd(today.cost)}.`
          : "Nothing yet this month."
      }
    >
      <span className="text-body text-fg tabular">{usd(month.cost)}</span>
    </SettingsRow>
  );
}

// ---------- Automation ----------

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function AutomationSection({ automation: a }: { automation: Automation }) {
  const shell = useShell();
  const offline = shell?.hasApiKey === false;
  const planId = useId();
  const reviewId = useId();
  const dayId = useId();
  const timeId = useId();
  const plan = useRowSave();
  const review = useRowSave();
  // The review time holds a draft that didn't parse; shown until it's fixed, whatever else saves.
  const [badTime, setBadTime] = useState(false);
  const reviewMessage = badTime ? "Enter a time, like 18:00." : review.error;
  const needs = offline ? " Needs the assistant." : "";

  return (
    <SettingsSection id="automation" title="Automation" description="Runs in the background, even with no tab open.">
      <SettingsRow
        label="Morning plan"
        htmlFor={planId}
        inline
        top
        description={`Drafts today’s plan when your day starts, if you haven’t. Skipped after two days without opening the app.${needs}`}
        savedAt={plan.savedAt}
        error={plan.error}
      >
        <Switch id={planId} checked={a.auto_plan} disabled={offline} onChange={(auto_plan) => void plan.run({ automation: { auto_plan } })} />
      </SettingsRow>
      <SettingsRow
        label="Weekly review"
        htmlFor={reviewId}
        inline
        top
        description={`Reviews your week and saves it to Review.${needs}`}
        footer={
          a.weekly_review && (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ui text-fg-3">
              <label htmlFor={dayId}>Every</label>
              {/* A field like the time beside it, so both read as editable. */}
              <NativeSelect
                id={dayId}
                value={a.weekly_review_day}
                disabled={offline}
                onChange={(e) => void review.run({ automation: { weekly_review_day: Number(e.target.value) } })}
                className="w-32"
              >
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </NativeSelect>
              <label htmlFor={timeId}>at</label>
              <span className="w-20 max-md:w-24">
                <TimeInput
                  id={timeId}
                  label="Weekly review time"
                  disabled={offline}
                  value={a.weekly_review_time}
                  invalid={badTime}
                  describedBy={reviewMessage ? `${reviewId}-error` : undefined}
                  onInvalid={() => setBadTime(true)}
                  onValid={() => {
                    setBadTime(false);
                    review.setError(null);
                  }}
                  onCommit={(weekly_review_time) => void review.run({ automation: { weekly_review_time } })}
                />
              </span>
            </span>
          )
        }
        savedAt={review.savedAt}
        error={reviewMessage}
      >
        <Switch
          id={reviewId}
          checked={a.weekly_review}
          disabled={offline}
          onChange={(weekly_review) => {
            // Turning the review off removes the time field and its unsaved draft with it.
            if (!weekly_review) setBadTime(false);
            void review.run({ automation: { weekly_review } });
          }}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

// ---------- Notifications ----------

const PERMISSION_TEXT: Record<SystemNotificationState, string> = {
  default: "Your browser asks for permission the first time.",
  granted: "Allowed in this browser.",
  denied: "Blocked in this browser.",
  unsupported: "Not supported in this browser.",
};

function NotificationsSection({ automation: a }: { automation: Automation }) {
  const suggestionsId = useId();
  const systemId = useId();
  const suggestions = useRowSave();
  const [systemSavedAt, flashSystem] = useSavedFlash();
  const [systemError, setSystemError] = useState<string | null>(null);
  // This device's choice (lib/systemNotifications, §3.6): a Mac that shows them says nothing about
  // a phone. Until a device chooses, the old profile-wide setting carries over on a computer.
  const device = useSystemNotifications(a.browser_notifications);
  const state = device?.state ?? null;
  // On means they will show: chosen here and allowed by the browser. Blocked, the switch reads off,
  // so "turn this on again" after allowing them is literally what to do.
  const showing = device?.on === true && state === "granted";

  const toggleSystem = async (on: boolean) => {
    setSystemError(null);
    const result = await setSystemNotifications(on);
    if (result === "denied") setSystemError("The browser blocked notifications, so this stays off.");
    else if (result === "unsupported") setSystemError("This browser can't show system notifications.");
    else flashSystem();
  };

  return (
    <SettingsSection id="notifications" title="Notifications">
      <SettingsRow
        label="Inbox suggestions"
        htmlFor={suggestionsId}
        inline
        top
        description="Graded work with nothing started, free windows, deferred tasks. At most 8 a day, inside working hours."
        savedAt={suggestions.savedAt}
        error={suggestions.error}
      >
        <Switch
          id={suggestionsId}
          checked={a.notifications}
          onChange={(notifications) => void suggestions.run({ automation: { notifications } })}
        />
      </SettingsRow>
      <SettingsRow
        label="System notifications"
        htmlFor={systemId}
        inline
        top
        description={
          <span className="flex flex-wrap items-center gap-x-1">
            <span>Shows new Inbox items as system notifications while Personal OS is open in a tab. Saved on this device.</span>
            {state && (
              <span className={cx(state === "denied" && "text-fg-2")}>
                {PERMISSION_TEXT[state]}
              </span>
            )}
            {state === "denied" && (
              <Popover
                label="Allow notifications"
                width={280}
                trigger={<IconButton icon={Info} size="sm" label="How to allow notifications" className="-my-1.5" />}
              >
                <p className="text-ui text-fg-2">
                  Open the site settings from the address bar, set Notifications to Allow, then turn this on again.
                </p>
              </Popover>
            )}
          </span>
        }
        savedAt={systemSavedAt}
        error={systemError}
      >
        <Switch
          id={systemId}
          checked={showing}
          disabled={!device || state === "unsupported"}
          onChange={(on) => void toggleSystem(on)}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

// ---------- Setup interview ----------

/** Start, continue or re-run the setup interview (§5.15), with where it stands. */
function SetupRow() {
  const { data } = useData<{ intake: IntakeState; topics: unknown[] }>("/api/onboarding");
  const intake = data?.intake;
  const description = !intake
    ? "—"
    : intake.status === "done"
      ? `Done ${intake.finished_at ? monthDay(intake.finished_at) : ""}`.trim() + ". Run it again when your priorities change."
      : intake.status === "active"
        ? `In progress, ${intake.covered.length} of ${data.topics.length} topics covered.`
        : "The assistant asks about your priorities, your week and how you work.";
  const label = intake?.status === "active" ? "Continue setup" : intake?.status === "done" ? "Run setup again" : "Start setup";
  return (
    <SettingsRow label="Setup interview" description={description}>
      <Link href="/welcome" data-touch="" className={buttonClass({ variant: "secondary", size: "sm" })}>
        {label}
      </Link>
    </SettingsRow>
  );
}

// ---------- Data ----------

function DataSection() {
  const chat = useData<ChatMessage[]>("/api/chat");
  const memories = useData<Memory[]>("/api/data/memories").data;
  // The server's own test (lib/seed): a truly empty database can load it, loaded sample data can go.
  const sample = useData<SampleStatus>("/api/seed").data;
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [loading, setLoading] = useState(false);

  const count = chat.data?.length ?? null;
  const messages = count === null ? "—" : count === 0 ? "No messages" : count >= 100 ? "100 or more messages" : pluralize(count, "message");

  const load = async () => {
    setLoading(true);
    try {
      await loadSample();
    } finally {
      setLoading(false);
    }
  };

  return (
    <SettingsSection id="data" title="Data">
      <SettingsRow label="Conversation history" description={messages}>
        <Button size="sm" disabled={!count} onClick={() => setConfirm(true)}>
          Clear history…
        </Button>
      </SettingsRow>
      <SettingsRow label="Memory" description={memories ? pluralize(memories.length, "memory", "memories") : "—"}>
        <Link href="/memory" data-touch="" className={buttonClass({ variant: "secondary", size: "sm" })}>
          Open Memory
        </Link>
      </SettingsRow>
      {/* Sample data only loads into a truly empty database, so Load shows only there (no dead control). */}
      {sample?.empty && (
        <SettingsRow label="Sample data" description="Fake data for exploring">
          <Button size="sm" loading={loading} onClick={() => void load()}>
            Load sample data
          </Button>
        </SettingsRow>
      )}
      {sample?.loaded && (
        <SettingsRow label="Sample data" description="Loaded for exploring. Removing it keeps anything you added.">
          <Button size="sm" onClick={() => setRemoving(true)}>
            Remove sample data…
          </Button>
        </SettingsRow>
      )}
      <ConfirmDialog
        open={removing}
        onClose={() => setRemoving(false)}
        title="Remove the sample data?"
        body="Anything you added yourself stays."
        confirmLabel="Remove sample data"
        onConfirm={removeSample}
      />
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={count && count < 100 ? `Clear ${pluralize(count, "message")}?` : "Clear the conversation history?"}
        body="Memories are kept."
        confirmLabel="Clear history"
        onConfirm={async () => {
          await assistantStore.clear();
          await chat.reload();
          toast("Cleared the conversation history");
        }}
      />
    </SettingsSection>
  );
}

