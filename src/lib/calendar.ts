import { db } from "./db";
import { parseIcs, toIcs, type IcsEvent, type IcsOut } from "./ics";
import { fetchPublicText } from "./net";
import { get, list } from "./repo";
import { addDays, isoDate } from "./time";
import type { CalendarEvent, CalendarSource, Plan, PlanBlock } from "./types";

// ---------- Classes ----------

// Capitals only, so "Team 360 review", "Bus 109" and "Flight AC 845" are not course codes.
/** A UofT section: LEC0101, TUT0102, PRA0103. */
const SECTION_RE = /\b(?:LEC|TUT|PRA|LAB|SEM)\s?\d{4}\b/;
/** A UofT course code with its credit and campus: CCT260H5, CSC263H1, CSCA08H3. */
const UOFT_CODE_RE = /\b[A-Z]{3}[A-Z\d]\d{2}[HY]\d\b/;
/** A course code as people write it: CSC 263, MAT223. */
const COURSE_CODE_RE = /\b[A-Z]{3,4} ?\d{3}[A-Z]?\b/;
/** Words that name a class on their own ("lab" and "class" don't: "Pick up lab results", "Yoga class"). */
const CLASS_WORD_RE = /\b(?:lectures?|tutorials?|seminars?|recitations?)\b/i;

/** A course as titles carry it: "CCT260H5 F" is CCT 260, found with or without the space. */
export type CourseCode = { id: number; pattern: RegExp };

/** Course codes ("CCT260H5 F", "CSC 263") as their patterns, for matching event titles (eventCourse). */
export function courseCodesOf(courses: readonly { id: number; code: string | null }[]): CourseCode[] {
  return courses.flatMap((c) => {
    const m = /^\s*([A-Za-z]{2,4})\s?(\d{2,4})/.exec(c.code ?? "");
    return m ? [{ id: c.id, pattern: new RegExp(`\\b${m[1]}\\s?${m[2]}(?!\\d)`, "i") }] : [];
  });
}

/** The courses table's codes (courseCodesOf). */
export function courseCodes(): CourseCode[] {
  return courseCodesOf(db().prepare(`SELECT id, code FROM courses WHERE code IS NOT NULL AND code != ''`).all() as { id: number; code: string }[]);
}

/** The course an event's title names by its code ("CCT260H5 PRA0103", "CCT 260 lecture"), or null. */
export function eventCourse(title: string, courses: readonly CourseCode[]): number | null {
  return courses.find((c) => c.pattern.test(title))?.id ?? null;
}

/**
 * "class" for what reads as a class (a UofT section or course code, one of your courses' codes, or
 * lecture, tutorial, seminar), else "event".
 */
export function eventKind(title: string, courses: readonly CourseCode[] = []): "class" | "event" {
  if (SECTION_RE.test(title) || UOFT_CODE_RE.test(title) || COURSE_CODE_RE.test(title) || CLASS_WORD_RE.test(title)) return "class";
  return eventCourse(title, courses) !== null ? "class" : "event";
}

/** The address's host ("calendar.google.com"), or null when it can't be read. */
function hostOf(address: string | null | undefined): string | null {
  if (!address) return null;
  try {
    return new URL(address.trim().replace(/^webcal:/i, "https:")).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/**
 * What a failed sync means and how to fix it, as the sentence stored in last_error and returned
 * (§6.7): never "HTTP 404" or "fetch failed". The calendar page's syncProblem() maps the same raw
 * strings for rows stored before this, and passes these sentences through.
 */
export function syncErrorSentence(raw: string, address?: string | null): string {
  const text = raw.trim();
  const status = /\bHTTP (\d{3})\b/.exec(text)?.[1];
  if (status === "404" || status === "410") return "The calendar address wasn't found. Copy the current secret link from your calendar app.";
  if (status === "401" || status === "403") return "The calendar app refused access. Copy a fresh secret link.";
  if (status) return "The calendar app returned an error. Sync again later.";
  if (/not an icalendar feed/i.test(text)) return "That address isn't a calendar feed. Copy the iCal (ICS) link.";
  // lib/net's refusals: an address inside your own network, a scheme other than http(s), a huge feed.
  if (/blocked private address/i.test(text)) return "That address is on your own network, which Personal OS doesn't read. Use the calendar's public iCal (ICS) link.";
  if (/unsupported address/i.test(text)) return "Use an https:// or webcal:// address.";
  if (/response too large/i.test(text)) return "That calendar feed is over 5 MB. Use the link to a smaller calendar.";
  if (/fetch failed|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|time(d)? ?out|abort|network|getaddrinfo|socket|parse URL|invalid URL/i.test(text)) {
    const host = hostOf(address);
    return host ? `Couldn't reach ${host}. Check the address and your connection.` : "Couldn't reach the calendar address. Check the link and your connection.";
  }
  return "The calendar app returned an error. Sync again later.";
}

/** The feed's own name (X-WR-CALNAME), unescaped, or null. */
function calendarName(ics: string): string | null {
  const m = /^X-WR-CALNAME(?:;[^:\r\n]*)?:(.*)$/im.exec(ics);
  const name = m?.[1]?.trim().replace(/\\([,;\\])/g, "$1").replace(/\\n/gi, " ");
  return name || null;
}

type Feed = { text: string; name: string | null };

/**
 * Fetches and checks an ICS address; throws with a raw reason ("HTTP 404", "Not an iCalendar
 * feed"). lib/net keeps it to public http(s) addresses (every redirect too), 5 MB and 20 seconds.
 */
async function fetchFeed(address: string): Promise<Feed> {
  const url = address.trim().replace(/^webcal:\/\//i, "https://");
  const text = await fetchPublicText(url, { accept: "text/calendar", maxBytes: 5 * 1024 * 1024, timeoutMs: 20_000 });
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error("Not an iCalendar feed");
  return { text, name: calendarName(text) };
}

/**
 * Checks an address before anything is stored (Add calendar's check, the planned
 * `/api/calendar/sync {url, dry_run: true}`): how many events it would import, the feed's own
 * name, or the sentence saying what is wrong.
 */
export async function checkFeed(address: string): Promise<{ events: number; name: string | null; error?: string }> {
  try {
    const feed = await fetchFeed(address);
    return { events: parseIcs(feed.text, ...syncWindow()).length, name: feed.name };
  } catch (e) {
    return { events: 0, name: null, error: syncErrorSentence((e as Error).message, address) };
  }
}

/** The sync window: two weeks back, four months ahead. */
const syncWindow = (now = new Date()) => [addDays(now, -14), addDays(now, 120)] as const;

/**
 * Brings a source's events in line with `events`, by uid (each occurrence of a series has its own,
 * lib/ics): an event the feed still has is updated in place and keeps its id, a new one is added,
 * and one it no longer has (in the window) is deleted. So ids hold from sync to sync, and what
 * points at an event (an approval, a link, a course) keeps working. Classes are linked to the
 * course whose code their title carries. Call inside a transaction.
 */
function writeEvents(sourceId: number, events: readonly IcsEvent[]) {
  const courses = courseCodes();
  const upsert = db().prepare(
    `INSERT INTO events (title, start_at, end_at, location, kind, notes, source_id, uid, course_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source_id, uid) WHERE source_id IS NOT NULL DO UPDATE SET
       title = excluded.title, start_at = excluded.start_at, end_at = excluded.end_at, location = excluded.location,
       kind = excluded.kind, notes = excluded.notes, course_id = excluded.course_id`,
  );
  for (const e of events) {
    const course = eventCourse(e.title, courses);
    upsert.run(e.title, e.start, e.end, e.location, course !== null ? "class" : eventKind(e.title), e.description, sourceId, e.uid, course);
  }
  const keep = new Set(events.map((e) => e.uid));
  const drop = db().prepare(`DELETE FROM events WHERE id = ?`);
  for (const row of db().prepare(`SELECT id, uid FROM events WHERE source_id = ?`).all(sourceId) as { id: number; uid: string | null }[])
    if (!row.uid || !keep.has(row.uid)) drop.run(row.id);
}

export type ImportResult = { ok: true; id: number; name: string; events: number } | { ok: false; error: string };

/**
 * Adds a calendar in one step: fetches the feed once, then inserts the calendar_sources row and
 * its events in one transaction, so a feed that fails leaves nothing behind and a feed that works
 * is never fetched twice. The name is the one typed, else the feed's own (X-WR-CALNAME), else the
 * address's host. Failure is the same sentence a sync stores (syncErrorSentence).
 */
export async function importSource(name: string | null | undefined, address: string): Promise<ImportResult> {
  const url = address.trim();
  let feed: Feed;
  let events: IcsEvent[];
  try {
    feed = await fetchFeed(url);
    events = parseIcs(feed.text, ...syncWindow());
  } catch (e) {
    return { ok: false, error: syncErrorSentence((e as Error).message, url) };
  }
  const title = (name?.trim() || feed.name || hostOf(url) || "Calendar").slice(0, 200);
  const id = db().transaction(() => {
    const info = db().prepare(`INSERT INTO calendar_sources (name, url, last_synced) VALUES (?, ?, datetime('now'))`).run(title, url);
    const sourceId = Number(info.lastInsertRowid);
    writeEvents(sourceId, events);
    return sourceId;
  })();
  return { ok: true, id, name: title, events: events.length };
}

/**
 * Fetch an ICS subscription URL and replace that source's events in the sync window. Returns the
 * count, the feed's own name (X-WR-CALNAME) so a new calendar can take it, and on failure the
 * plain sentence it also stores as last_error.
 */
export async function syncSource(sourceId: number): Promise<{ events: number; name?: string | null; error?: string }> {
  const src = get<CalendarSource>("calendar_sources", sourceId);
  if (!src) return { events: 0, error: "That calendar no longer exists." };
  try {
    const file = db().prepare(`SELECT ics FROM calendar_files WHERE source_id = ?`).get(sourceId) as { ics: string } | undefined;
    if (file) {
      // An imported file has nothing to fetch: its text is read again so the window moves on, and
      // last_synced stays the time it was imported.
      const events = parseIcs(file.ics, ...syncWindow());
      db().transaction(() => {
        writeEvents(sourceId, events);
        db().prepare(`UPDATE calendar_sources SET last_error = NULL WHERE id = ?`).run(sourceId);
      }).immediate(); // writeEvents reads, then writes: a second server on this database waits its turn
      return { events: events.length, name: calendarName(file.ics) };
    }
    const feed = await fetchFeed(src.url);
    const events = parseIcs(feed.text, ...syncWindow());
    const tx = db().transaction(() => {
      writeEvents(sourceId, events);
      db().prepare(`UPDATE calendar_sources SET last_synced = datetime('now'), last_error = NULL WHERE id = ?`).run(sourceId);
    });
    tx.immediate(); // as above
    return { events: events.length, name: feed.name };
  } catch (e) {
    const msg = syncErrorSentence((e as Error).message, src.url);
    db().prepare(`UPDATE calendar_sources SET last_error = ? WHERE id = ?`).run(msg, sourceId);
    return { events: 0, error: msg };
  }
}

export async function syncAllCalendars() {
  const sources = list<CalendarSource>("calendar_sources", "1=1", [], "id ASC");
  const results = [];
  for (const s of sources) results.push({ id: s.id, ...(await syncSource(s.id)) });
  return results;
}

// ---------- Calendars imported from a file ----------

/** A calendar imported from a downloaded .ics file has the url "file:<file name>". */
export const FILE_URL = "file:";
/** The most a calendar file may hold, as for a feed. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Imports a downloaded .ics file (a university timetable export, a calendar backup) as a new
 * calendar, or as the new contents of the file calendar `sourceId`. The file's text is kept and read
 * again at every sync, so the window moves on; a newer file replaces it, and events keep their ids
 * where it kept their UIDs. The name is the one typed, else the calendar's current one, else the
 * file's own (X-WR-CALNAME), else the file name. Failure is a sentence that says what to do.
 */
export function importFile(input: { name?: string | null; fileName: string; text: string; sourceId?: number | null }): ImportResult {
  const { text } = input;
  if (new TextEncoder().encode(text).length > MAX_FILE_BYTES) return { ok: false, error: "That calendar file is over 5 MB. Export a smaller calendar." };
  if (!text.includes("BEGIN:VCALENDAR")) return { ok: false, error: "That file isn't a calendar. Choose the .ics file your calendar or timetable exported." };
  const existing = input.sourceId != null ? get<CalendarSource>("calendar_sources", input.sourceId) : null;
  if (input.sourceId != null && !existing) return { ok: false, error: "That calendar no longer exists." };
  if (existing && !existing.url.startsWith(FILE_URL)) return { ok: false, error: "That calendar syncs from an address, so it can't take a file." };
  let events: IcsEvent[];
  try {
    events = parseIcs(text, ...syncWindow());
  } catch {
    return { ok: false, error: "That calendar file couldn't be read. Export it again and choose the new file." };
  }
  const fileName = input.fileName.trim().replace(/^.*[\\/]/, "").slice(0, 200) || "calendar.ics";
  const title = (input.name?.trim() || existing?.name || calendarName(text) || fileName.replace(/\.(ics|ical|icalendar)$/i, "") || "Calendar").slice(0, 200);
  const id = db().transaction(() => {
    let sourceId = existing?.id;
    if (sourceId != null)
      db().prepare(`UPDATE calendar_sources SET name = ?, url = ?, last_synced = datetime('now'), last_error = NULL WHERE id = ?`).run(title, FILE_URL + fileName, sourceId);
    else
      sourceId = Number(db().prepare(`INSERT INTO calendar_sources (name, url, last_synced) VALUES (?, ?, datetime('now'))`).run(title, FILE_URL + fileName).lastInsertRowid);
    db()
      .prepare(
        `INSERT INTO calendar_files (source_id, file_name, ics) VALUES (?, ?, ?)
         ON CONFLICT(source_id) DO UPDATE SET file_name = excluded.file_name, ics = excluded.ics, imported_at = datetime('now')`,
      )
      .run(sourceId, fileName, text);
    writeEvents(sourceId, events);
    return sourceId;
  })();
  return { ok: true, id, name: title, events: events.length };
}

/**
 * Why the assistant can't delete this event, or null when it can: one from a connected calendar
 * would only come back at the next sync, so it is changed in the calendar it came from.
 */
export function syncedEventRefusal(id: unknown): string | null {
  const row = db()
    .prepare(`SELECT e.title, s.name, s.url FROM events e JOIN calendar_sources s ON s.id = e.source_id WHERE e.id = ?`)
    .get(Number(id)) as { title: string; name: string; url: string } | undefined;
  if (!row) return null;
  return row.url.startsWith(FILE_URL)
    ? `"${row.title}" comes from the imported calendar ${row.name}, so it can't be deleted here. Import a new file without it instead.`
    : `"${row.title}" comes from the connected calendar ${row.name}, and a delete here would come back at its next sync. Cancel it in that calendar instead.`;
}

// ---------- The export feed ----------

/**
 * Plan blocks the calendar grid doesn't draw (its HIDDEN_PLAN_KINDS), so the feed leaves them out
 * too: classes and events already live in a real calendar, free and break are gaps.
 */
export const UNEXPORTED_PLAN_KINDS: ReadonlySet<string> = new Set(["class", "event", "free", "break"]);

/** "YYYY-MM-DD" a day after `day`. */
const nextDay = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + 1));
};

/**
 * Feed of what the OS adds to your calendar: AI daily-plan blocks (work, gym, study…) and
 * locally created events. Subscribe to it from Google/Apple/Outlook calendar. Times go out in UTC
 * (lib/ics), so every calendar app places them right.
 */
export function exportFeed(): string {
  const from = isoDate(addDays(new Date(), -7));
  const plans = db().prepare(`SELECT * FROM plans WHERE date >= ? ORDER BY date`).all(from) as (Omit<Plan, "blocks"> & { blocks: string })[];
  const items: IcsOut[] = [];
  for (const p of plans) {
    (JSON.parse(p.blocks) as PlanBlock[]).forEach((b, i) => {
      if (b.kind && UNEXPORTED_PLAN_KINDS.has(b.kind)) return;
      if (!/^\d{2}:\d{2}$/.test(b.start) || !/^\d{2}:\d{2}$/.test(b.end) || b.end === b.start) return;
      // A block that ends before it starts runs past midnight (23:00–00:30).
      const end = b.end < b.start ? `${nextDay(p.date)}T${b.end}` : `${p.date}T${b.end}`;
      items.push({ uid: `plan-${p.date}-${i}`, title: b.title, start: `${p.date}T${b.start}`, end, description: p.summary });
    });
  }
  for (const e of list<CalendarEvent>("events", "source_id IS NULL AND start_at >= ?", [from], "start_at ASC"))
    items.push({ uid: `event-${e.id}`, title: e.title, start: e.start_at, end: e.end_at, location: e.location, description: e.notes });
  return toIcs("Personal OS", items);
}
