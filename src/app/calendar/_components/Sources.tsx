"use client";

import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronRight, Copy, FileText, Flag, Plus, RefreshCw, Trash, Upload } from "lucide-react";
import { syncedAgo } from "@/components/calendar/EventPopover";
import { Badge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, useFieldControl } from "@/components/ui/Field";
import { Icon } from "@/components/ui/glyphs";
import { Segmented } from "@/components/ui/Segmented";
import { toast } from "@/components/ui/Toast";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx, focusRing, quoted } from "@/components/ui/utils";
import { api, deferCommit, mutate, refreshAll, useData, type CacheDraft } from "@/lib/client";
import { parseUtc, pluralize, relTime } from "@/lib/format";
import type { CalendarEvent, CalendarSource } from "@/lib/types";
import { addCalendar } from "./actions";
import { ADDRESS, fileOf, hostOf } from "./address";
import type { CalData, Filters } from "./model";

/*
 * Connected calendars (docs/DESIGN.md §5.3): the rail's toggles double as the legend; each
 * source shows when it last synced or a Sync failed badge; Add calendar syncs at once and reports
 * what it imported (the server stores nothing until that first sync works), from an address or
 * from a downloaded .ics file (a timetable export), which a newer file replaces; Subscribe in
 * Apple Calendar hands out the feed; Remove defers with Undo.
 */

/** The largest calendar file Add calendar takes, as for a feed (lib/calendar MAX_FILE_BYTES). */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Why a chosen file can't be imported, or null. The server reads it again either way. */
export function calendarFileProblem(f: Pick<File, "name" | "size" | "type">): string | null {
  if (f.size === 0) return `${f.name} is empty. Download the calendar again.`;
  if (f.size > MAX_FILE_BYTES) return `${f.name} is over 5 MB. Export a smaller calendar.`;
  if (!/\.(ics|ical|icalendar)$/i.test(f.name) && f.type !== "text/calendar") return `${f.name} isn't an .ics calendar file. Choose the file your calendar or timetable exported.`;
  return null;
}

type SyncResult = { id: number; events: number; error?: string };
const isCalendar = (url: string) => url.startsWith("/api/calendar?");

/**
 * What a failed sync means and how to fix it (§6.7), from the raw error the sync stored
 * ("HTTP 404", "fetch failed"). A message that is already a sentence passes through.
 */
export function syncProblem(raw: string | null | undefined, address?: string | null): string {
  const text = (raw ?? "").trim();
  const status = /\bHTTP (\d{3})\b/.exec(text)?.[1];
  if (status === "404" || status === "410") return "The calendar address wasn't found. Copy the current secret link from your calendar app.";
  if (status === "401" || status === "403") return "The calendar app refused access. Copy a fresh secret link.";
  if (status) return "The calendar app returned an error. Sync again later.";
  if (/not an icalendar feed/i.test(text)) return "That address isn't a calendar feed. Copy the iCal (ICS) link.";
  if (/fetch failed|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|time(d)? ?out|abort|network|getaddrinfo|socket|parse URL|invalid URL/i.test(text)) {
    const host = hostOf(address);
    return host ? `Couldn't reach ${host}. Check the address and your connection.` : "Couldn't reach the calendar address. Check the link and your connection.";
  }
  if (/^[A-Z].*\.$/.test(text)) return text;
  return "The calendar app returned an error. Sync again later.";
}

const dropSource = (id: number) => (draft: CacheDraft) =>
  draft.update<CalData>(isCalendar, (d) =>
    d && Array.isArray(d.sources)
      ? { ...d, sources: d.sources.filter((s) => s.id !== id), events: d.events.filter((e) => e.source_id !== id) }
      : d,
  );

/** Re-reads one source now: "Synced “UofT timetable”" with the event count, or why it failed. */
export function syncSource(source: Pick<CalendarSource, "id" | "name" | "url">) {
  const id = toast.loading(`Syncing ${quoted(source.name)}`);
  mutate<SyncResult[]>("/api/calendar/sync", "POST", { source_id: source.id }).then(
    ([r]) =>
      r?.error
        ? toast.update(id, { message: `Couldn't sync ${quoted(source.name)}.`, tone: "error", detail: syncProblem(r.error, source.url) })
        : toast.update(id, { message: `Synced ${quoted(source.name)}`, tone: "done", detail: pluralize(r?.events ?? 0, "event") }),
    (e: unknown) => toast.update(id, { message: `Couldn't sync ${quoted(source.name)}.`, tone: "error", detail: (e as Error).message }),
  );
}

/** Sync all, from the button beside the rail's Calendars heading and the palette. */
export function syncAll(count: number) {
  if (!count) return;
  const id = toast.loading(`Syncing ${pluralize(count, "calendar")}`);
  mutate<SyncResult[]>("/api/calendar/sync", "POST", {}).then(
    (rs) => {
      const failed = rs.filter((r) => r.error).length;
      if (failed) toast.update(id, { message: `${pluralize(failed, "calendar")} couldn't sync.`, tone: "error", detail: "The rail shows which." });
      else toast.update(id, { message: `Synced ${pluralize(rs.length, "calendar")}`, tone: "done", detail: pluralize(rs.reduce((n, r) => n + r.events, 0), "event") });
    },
    (e: unknown) => toast.update(id, { message: "Couldn't sync your calendars.", tone: "error", detail: (e as Error).message }),
  );
}

/**
 * Disconnect: the source and its events leave at once and the DELETE goes out when the toast
 * closes, unless Undo. The toast names how many events go with it once that is counted.
 */
export function removeSource(source: CalendarSource) {
  const name = quoted(source.name);
  const pending = deferCommit(`/api/data/calendar_sources/${source.id}`, "DELETE", undefined, {
    optimistic: dropSource(source.id),
    error: `Couldn't remove ${name}.`,
  });
  const id = toast(`Removed ${name}`, {
    actions: [{ label: "Undo", onClick: () => void pending.undo() }],
    onClose: (reason) => {
      if (reason !== "action") pending.commit();
    },
  });
  api<CalendarEvent[]>("/api/data/events").then(
    (all) => {
      const n = all.filter((e) => e.source_id === source.id).length;
      if (n) toast.update(id, { message: `Removed ${name}`, detail: `and its ${pluralize(n, "event")}` });
    },
    () => undefined,
  );
}

// ---------- Dialogs ----------

/**
 * Add calendar (from an address or a downloaded .ics file), fix a failing one (name and address,
 * synced on save), or import a newer file for a calendar that came from one.
 */
export function SourceDialog({ open, source, onClose }: { open: boolean; source: CalendarSource | null; onClose: () => void }) {
  return open ? <SourceForm key={source?.id ?? "new"} source={source} onClose={onClose} /> : null;
}

type ImportResult = { ok: true; id: number; name: string; events: number };

function SourceForm({ source, onClose }: { source: CalendarSource | null; onClose: () => void }) {
  const fromFile = source ? fileOf(source.url) !== null : false;
  const [mode, setMode] = useState<"address" | "file">(fromFile ? "file" : "address");
  const [name, setName] = useState(source?.name ?? "");
  const [url, setUrl] = useState(source && !fromFile ? source.url : "");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(source?.last_error ? `Last sync failed. ${syncProblem(source.last_error, source.url)}` : null);
  // That first message is the calendar's state, not a fault in what is typed, so it doesn't hold
  // Save and sync: trying the same address again is a fix when the calendar app was down.
  const [stored, setStored] = useState(Boolean(source?.last_error));
  const [help, setHelp] = useState(false);
  const dirty = name !== (source?.name ?? "") || file !== null || url !== (source && !fromFile ? source.url : "");

  /** Reads the chosen file and imports it: a new calendar, or this file calendar's newer file. */
  const importChosen = async () => {
    if (!file) {
      // A file calendar can be renamed without a newer file.
      if (source && name.trim() && name.trim() !== source.name) {
        await api<CalendarSource>(`/api/data/calendar_sources/${source.id}`, "PATCH", { name: name.trim() });
        void refreshAll();
        onClose();
        return;
      }
      setFileError("Choose an .ics file to import.");
      return;
    }
    const problem = calendarFileProblem(file);
    if (problem) {
      setFileError(problem);
      return;
    }
    let added: ImportResult;
    try {
      added = await api<ImportResult>("/api/calendar/import", "POST", {
        name: name.trim() || null,
        file_name: file.name,
        text: await file.text(),
        source_id: source?.id ?? null,
      });
    } catch (e) {
      setFileError((e as Error).message);
      return;
    }
    void refreshAll();
    toast(`Imported ${pluralize(added.events, "event")}.`, { detail: `From ${quoted(added.name)}` });
    onClose();
  };

  const submit = async () => {
    if (mode === "file") return importChosen();
    const address = url.trim();
    setStored(false);
    if (!ADDRESS.test(address)) {
      setUrlError("Use an https:// or webcal:// address.");
      return;
    }
    setUrlError(null);
    if (!source) {
      // A new calendar is checked and imported on the server, which keeps it only when that works,
      // so a failed add leaves nothing behind however the dialog is left.
      const added = await addCalendar({ name: name.trim(), url: address });
      if (!added.ok) {
        setUrlError(syncProblem(added.error, address));
        return;
      }
      void refreshAll();
      toast(`Imported ${pluralize(added.events, "event")}.`, { detail: `From ${quoted(added.name)}` });
      onClose();
      return;
    }
    // A fix saves the new name and address on the calendar that is already there, then syncs it.
    // No name: the address's host ("calendar.google.com") tells two calendars apart.
    const body = { name: name.trim() || hostOf(address) || "Calendar", url: address };
    await api<CalendarSource>(`/api/data/calendar_sources/${source.id}`, "PATCH", body);
    const [r] = await api<SyncResult[]>("/api/calendar/sync", "POST", { source_id: source.id });
    void refreshAll();
    if (r?.error) {
      setUrlError(syncProblem(r.error, address));
      return;
    }
    toast(`Imported ${pluralize(r?.events ?? 0, "event")}.`, { detail: `From ${quoted(body.name)}` });
    onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={!source ? "Add calendar" : fromFile ? `Update ${source.name}` : `Fix ${source.name}`}
      submitLabel={!source ? (mode === "file" ? "Import calendar" : "Add calendar") : fromFile ? "Import file" : "Save and sync"}
      onSubmit={submit}
      dirty={dirty}
    >
      <div className="flex flex-col gap-4">
        {!source && (
          <Segmented
            label="Add from"
            options={[
              { value: "address", label: "Address" },
              { value: "file", label: ".ics file" },
            ]}
            value={mode}
            onChange={(m) => setMode(m)}
          />
        )}
        <Field label="Name" hint="Shown in the calendar list.">
          <Input value={name} placeholder="University timetable" onChange={(e) => setName(e.target.value)} />
        </Field>
        {mode === "file" ? (
          <Field
            label="Calendar file"
            error={fileError ?? undefined}
            hint={
              fromFile
                ? `Now from ${fileOf(source?.url)}. A newer file replaces its events.`
                : "An .ics file you downloaded, such as a university timetable. When it changes, import the newer file here."
            }
          >
            <FilePick
              file={file}
              onPick={(f) => {
                setFile(f);
                setFileError(f ? calendarFileProblem(f) : null);
              }}
            />
          </Field>
        ) : (
          <>
            <Field label="Calendar address" error={urlError ?? undefined} hint="The secret iCal (ICS) link. It syncs every 30 minutes.">
              <Input
                data-autofocus=""
                value={url}
                inputMode="url"
                spellCheck={false}
                autoComplete="off"
                placeholder="https:// or webcal://"
                aria-invalid={stored ? false : undefined}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setStored(false);
                  if (urlError) setUrlError(null);
                }}
              />
            </Field>
            <Disclosure open={help} onToggle={() => setHelp((h) => !h)} label="Where to find the address">
              <ul className="flex flex-col gap-1.5 text-ui text-fg-2">
                <li>Google Calendar: Settings, then your calendar, then Secret address in iCal format.</li>
                <li>Outlook: Settings, then Shared calendars, then Publish a calendar and copy the ICS link.</li>
                <li>iCloud: share the calendar as a public calendar and copy its link.</li>
                <li>A university timetable that downloads as a file instead of giving a link: choose .ics file above.</li>
              </ul>
            </Disclosure>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** The .ics file to import: Choose file…, then the chosen file's name. */
function FilePick({ file, onPick }: { file: File | null; onPick: (file: File | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  // The Field's label, hint and error belong to the button that opens the picker.
  const control = useFieldControl<{ id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }>({});
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Button {...control} data-autofocus="" icon={Upload} onClick={() => input.current?.click()}>
        {file ? "Choose another…" : "Choose file…"}
      </Button>
      {file && (
        <span className="flex min-w-0 items-center gap-1.5 text-ui text-fg-2">
          <Icon icon={FileText} size={14} className="shrink-0 text-fg-3" />
          <span className="min-w-0 truncate">{file.name}</span>
        </span>
      )}
      <input
        ref={input}
        type="file"
        accept=".ics,.ical,.icalendar,text/calendar"
        tabIndex={-1}
        aria-hidden
        className="sr-only"
        onChange={(e) => {
          onPick(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
    </div>
  );
}

const SUBSCRIPTION = "/api/calendar/subscription";

/**
 * A new private feed address: the old one stops working at once, so its toast offers Undo, which
 * brings the old one back (lib/feed-token).
 */
function newFeedAddress() {
  void mutate(SUBSCRIPTION, "POST", {}, { toast: "Couldn't make a new address." }).then(
    () =>
      toast("Made a new feed address", {
        detail: "The old one stopped working. Subscribe again with this one.",
        actions: [{ label: "Undo", onClick: () => void mutate(SUBSCRIPTION, "POST", { undo: true }, { toast: "Couldn't bring back the old address." }).catch(() => undefined) }],
      }),
    () => undefined,
  );
}

/**
 * Subscribe in Apple Calendar: the feed's private address to copy (it works from any device that
 * reaches this computer, the phone in LAN mode included), a new address when one has been shared
 * too widely, and what it needs to work.
 */
export function SubscribeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [caveats, setCaveats] = useState(false);
  const { data } = useData<{ path: string }>(open ? SUBSCRIPTION : null);
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
  const feed = data && origin ? `${origin}${data.path}` : "";
  const copy = () =>
    navigator.clipboard.writeText(feed).then(
      () => toast("Copied the feed address"),
      () => toast.error("Couldn't copy the address.", { detail: "Select it and copy it by hand." }),
    );
  return (
    <Dialog open={open} onClose={onClose} title="Subscribe in Apple Calendar">
      <div className="flex flex-col gap-4">
        <p className="text-ui text-fg-2">
          Add this address in Apple Calendar with File, New calendar subscription. It shows the assistant’s plan blocks and the events you
          create here.
        </p>
        <div className="flex flex-col gap-1">
          <div className="flex items-end gap-2">
            <Field label="Feed address" className="flex-1">
              <Input readOnly value={feed} className="tabular" onFocus={(e) => e.currentTarget.select()} />
            </Field>
            <Button icon={Copy} onClick={copy} disabled={!feed}>
              Copy
            </Button>
          </div>
          <p className="flex flex-wrap items-center gap-x-1 text-ui text-fg-3">
            Anyone with this address can read the feed.
            <Button variant="ghost" size="sm" disabled={!feed} onClick={newFeedAddress}>
              New address
            </Button>
          </p>
        </div>
        <Disclosure open={caveats} onToggle={() => setCaveats((c) => !c)} label="Before you subscribe">
          <ul className="flex flex-col gap-1.5 text-ui text-fg-2">
            <li>The feed only works while this app is reachable from the calendar app. Apple Calendar on this Mac reads it directly.</li>
            <li>In LAN mode a phone’s calendar app can subscribe too, without the passcode: open this dialog at this computer’s network address and copy it from there.</li>
            <li>Google and Outlook fetch feeds from their own servers, so they need the app hosted or reached through a tunnel.</li>
            <li>Calendar apps refresh subscriptions on their own schedule, from every few minutes to a few hours.</li>
          </ul>
        </Disclosure>
      </div>
    </Dialog>
  );
}

function Disclosure({ open, onToggle, label, children }: { open: boolean; onToggle: () => void; label: string; children: ReactNode }) {
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        data-touch=""
        className={cx("flex h-7 items-center gap-1 rounded-sm text-ui text-fg-2 hover:text-fg max-md:h-11", focusRing)}
      >
        <Icon icon={ChevronRight} size={14} className={cx("text-fg-3 transition-[rotate] duration-150", open && "rotate-90")} />
        {label}
      </button>
      {open && <div className="mt-1 pl-5">{children}</div>}
    </div>
  );
}

// ---------- The Calendars list ----------

/*
 * Each calendar's swatch is its checkbox, so the toggles double as the legend (§5.3). Shown is a
 * filled mark that names the kind as the grid draws it (the area color, the plan's dashed edge,
 * the Due lane's flag) and the name in --fg-2; hidden is the same empty square for every toggle
 * and the name in --fg-3. On and off differ by fill, never by a shade of grey (WCAG 1.4.11). The
 * swatches are fills and an inset ring, which forced colors would repaint to Canvas or drop, so they
 * keep their own colors there (§4.15); the flag is an icon and follows the text.
 */
const SWATCH: Record<keyof Filters, { on: ReactNode; off: ReactNode }> = {
  classes: { on: <span className="size-2 rounded-xs bg-area-sea-bar forced-color-adjust-none" />, off: <EmptySwatch /> },
  events: { on: <span className="size-2 rounded-xs bg-area-slate-bar forced-color-adjust-none" />, off: <EmptySwatch /> },
  plan: {
    on: <span className="size-2 rounded-xs bg-fg-3 outline-1 outline-offset-1 outline-fg-3 outline-dashed forced-color-adjust-none" />,
    off: <EmptySwatch />,
  },
  deadlines: { on: <Icon icon={Flag} size={12} className="fill-current text-fg-2" />, off: <EmptySwatch /> },
};
function EmptySwatch() {
  return <span className="size-2 rounded-xs ring-1 ring-edge ring-inset forced-color-adjust-none" />;
}
const TOGGLES: { key: keyof Filters; label: string }[] = [
  { key: "classes", label: "Classes" },
  { key: "events", label: "Events" },
  { key: "plan", label: "Plan" },
  { key: "deadlines", label: "Deadlines" },
];

/** One rail row: a 12px glyph column, then the label; 6px of hover fill past the rail's edge. */
const ROW = cx(
  "-mx-1.5 grid h-7 w-[calc(100%+12px)] grid-cols-[12px_minmax(0,1fr)] items-center gap-2.5 rounded-md px-1.5 text-left text-ui",
  "transition-colors duration-150 hover:bg-hover hover:duration-0 max-md:h-11",
  focusRing,
);

export type CalendarsListProps = {
  sources: CalendarSource[] | null;
  filters: Filters;
  onFilter: (key: keyof Filters, on: boolean) => void;
  onAdd: () => void;
  onFix: (s: CalendarSource) => void;
  onSubscribe: () => void;
  now: Date | null;
  className?: string;
};

/** Toggles (the legend), connected sources, Add calendar and Subscribe. */
export function CalendarsList({ sources, filters, onFilter, onAdd, onFix, onSubscribe, now, className }: CalendarsListProps) {
  return (
    <section aria-labelledby="calendars-heading" className={className}>
      <div className="flex h-7 items-center justify-between">
        <h2 id="calendars-heading" className="text-meta font-medium text-fg-3">
          Calendars
        </h2>
        <IconButton
          icon={RefreshCw}
          label="Sync all calendars"
          size="sm"
          disabled={!sources?.length}
          onClick={() => syncAll(sources?.length ?? 0)}
        />
      </div>
      <ul className="flex flex-col">
        {TOGGLES.map((t) => {
          const on = filters[t.key];
          return (
            <li key={t.key}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-label={`Show ${t.label.toLowerCase()}`}
                onClick={() => onFilter(t.key, !on)}
                className={ROW}
              >
                <span aria-hidden className="grid place-items-center">
                  {on ? SWATCH[t.key].on : SWATCH[t.key].off}
                </span>
                <span className={cx("truncate", on ? "text-fg-2" : "text-fg-3")}>{t.label}</span>
              </button>
            </li>
          );
        })}
      </ul>

      {sources && sources.length > 0 && (
        <ul className="mt-2 flex flex-col">
          {sources.map((s) => (
            <SourceRow key={s.id} source={s} now={now} onFix={onFix} />
          ))}
        </ul>
      )}
      {sources && sources.length === 0 && (
        <p className="mt-3 text-ui text-fg-3">Connect your timetable and classes appear automatically.</p>
      )}

      <div className="mt-2 flex flex-col">
        <button type="button" onClick={onAdd} className={cx(ROW, "text-fg-2 hover:text-fg")}>
          <Icon icon={Plus} size={12} className="text-fg-3" />
          Add calendar
        </button>
        <button type="button" onClick={onSubscribe} className={cx(ROW, "text-fg-2 hover:text-fg")}>
          <span />
          Subscribe in Apple Calendar…
        </button>
      </div>
    </section>
  );
}

/**
 * A connected calendar: its name, then "5m" since the last sync (since the import, for a calendar
 * from a file) or the Sync failed badge (hover the name for the error). On hover and focus the
 * trailing slot shows Sync now (Fix for a failing one, Import a new file for a file calendar) and
 * Remove, over a solid fill, so nothing shifts under the pointer; on touch they always show.
 */
function SourceRow({ source: s, now, onFix }: { source: CalendarSource; now: Date | null; onFix: (s: CalendarSource) => void }) {
  const synced = s.last_synced && now ? relTime(parseUtc(s.last_synced), now) : null;
  const ago = s.last_synced && now ? syncedAgo(s.last_synced, now) : null;
  const file = fileOf(s.url);
  const name = (
    <span className="min-w-0 flex-1 truncate" title={s.last_error ? undefined : s.name}>
      {s.name}
    </span>
  );
  return (
    <li className="group/source relative -mx-1.5 flex h-7 items-center gap-2.5 rounded-md px-1.5 text-ui text-fg-2 hover:bg-hover max-md:h-11">
      <span aria-hidden className="grid w-3 shrink-0 place-items-center">
        <span className="size-2 rounded-xs bg-area-slate-bar forced-color-adjust-none" />
      </span>
      {s.last_error ? <Tooltip label={syncProblem(s.last_error, s.url)}>{name}</Tooltip> : name}
      {s.last_error ? (
        <Badge variant="failed" />
      ) : (
        <span
          className="shrink-0 text-meta text-fg-3 tabular"
          title={file ? `Imported from ${file}${ago ? ` ${ago}` : ""}` : ago ? `Synced ${ago}` : "Not synced yet"}
        >
          {synced ?? "Not synced"}
        </span>
      )}
      <span
        className={cx(
          "pointer-events-none absolute inset-y-0 right-0 flex items-center gap-0.5 rounded-r-md bg-hover pl-1 opacity-0",
          "group-focus-within/source:pointer-events-auto group-focus-within/source:opacity-100 group-hover/source:pointer-events-auto group-hover/source:opacity-100",
          "[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:static [@media(hover:none)]:bg-transparent [@media(hover:none)]:opacity-100",
        )}
      >
        {file ? (
          <IconButton icon={Upload} label={`Import a new file for ${s.name}`} size="sm" onClick={() => onFix(s)} />
        ) : s.last_error ? (
          <Button variant="ghost" size="sm" onClick={() => onFix(s)} aria-label={`Fix ${s.name}`}>
            Fix…
          </Button>
        ) : (
          <IconButton icon={RefreshCw} label={`Sync ${s.name} now`} size="sm" onClick={() => syncSource(s)} />
        )}
        <IconButton icon={Trash} label={`Remove ${s.name}`} size="sm" onClick={() => removeSource(s)} />
      </span>
    </li>
  );
}
