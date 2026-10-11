/**
 * Minimal iCalendar (RFC 5545) reader and writer for calendar subscription feeds and downloaded
 * .ics files (Google, Outlook, Apple, university timetables). Handles line folding, TZID / UTC /
 * floating / all-day times, DTEND or DURATION, RRULE (DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL,
 * COUNT, UNTIL, BYMONTH, BYMONTHDAY, BYDAY with ordinals such as 2TU or -1FR, BYSETPOS and WKST),
 * EXDATE and RECURRENCE-ID overrides. A series repeats on the wall clock of its own zone (a weekly
 * 20:00 Tashkent call stays at 20:00 Tashkent when Toronto leaves DST), and each occurrence is then
 * converted on its own. Output times are local wall-clock strings "YYYY-MM-DDTHH:MM" (or
 * "YYYY-MM-DD" for all-day events).
 */
import { isoDateTime, pad } from "./time";

export type IcsEvent = {
  uid: string;
  title: string;
  start: string; // local "YYYY-MM-DDTHH:MM" or "YYYY-MM-DD"
  end: string | null;
  location: string | null;
  description: string | null;
  allDay: boolean;
};

type RawProp = { name: string; params: Record<string, string>; value: string };
type RawEvent = Record<string, RawProp[]>;

// Common Windows zone names Outlook emits → IANA
const WINDOWS_TZ: Record<string, string> = {
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "GMT Standard Time": "Europe/London",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest",
  "Russian Standard Time": "Europe/Moscow",
  "West Asia Standard Time": "Asia/Tashkent",
  "India Standard Time": "Asia/Kolkata",
  "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "UTC": "UTC",
};

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n").filter(Boolean);
}

function parseLine(line: string): RawProp | null {
  const colon = findValueColon(line);
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const [name, ...paramParts] = head.split(";");
  const params: Record<string, string> = {};
  for (const p of paramParts) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value };
}

/** First colon that isn't inside a quoted parameter value. */
function findValueColon(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) return i;
  }
  return -1;
}

function unescapeText(s: string) {
  return s.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Offset (ms) of a time zone from UTC at a given instant. */
function tzOffset(timeZone: string, at: number): number {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatters.set(timeZone, format);
  }
  const parts = format.formatToParts(new Date(at));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - at;
}

function validZone(tz: string | undefined): string | null {
  if (!tz) return null;
  const z = WINDOWS_TZ[tz] ?? tz;
  if (formatters.has(z)) return z;
  try {
    tzOffset(z, 0); // throws for a zone Intl doesn't know, and keeps the formatter of one it does
    return z;
  } catch {
    return null;
  }
}

// ---------- Values: a wall clock and the clock it is read on ----------

/** A wall-clock date and time (month 1–12). */
type Wall = { y: number; m: number; d: number; h: number; mi: number; s: number };

/**
 * The clock a value is read on: a named zone (TZID), UTC (a value ending in Z), the server's own
 * zone (floating: no TZID), or a bare date (all day, also read locally).
 */
type Clock = { zone: string } | "utc" | "local" | "date";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** An ICS DATE or DATE-TIME value as its wall clock and the clock it is read on; null if unreadable. */
function readValue(value: string, tzid?: string): { wall: Wall; clock: Clock } | null {
  const m = value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined) return { wall: { y: +y, m: +mo, d: +d, h: 0, mi: 0, s: 0 }, clock: "date" };
  const wall = { y: +y, m: +mo, d: +d, h: +h, mi: +mi, s: +(s ?? 0) };
  if (z) return { wall, clock: "utc" };
  const zone = validZone(tzid);
  return { wall, clock: zone ? { zone } : "local" };
}

/**
 * The instant (ms) a wall clock names on its clock. A time skipped by a DST change is read with
 * the offset from before the gap, and an hour that repeats as its first pass (RFC 5545 3.3.5),
 * as the server's own clock does for floating times.
 */
function instantOf(w: Wall, clock: Clock): number {
  if (clock === "utc") return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
  if (clock === "local" || clock === "date") return new Date(w.y, w.m - 1, w.d, w.h, w.mi, w.s).getTime();
  const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
  // The zone's offsets a day either side: the same unless a change falls near this wall time.
  const before = tzOffset(clock.zone, asUtc - DAY_MS);
  const after = tzOffset(clock.zone, asUtc + DAY_MS);
  if (before === after) return asUtc - before;
  // Each offset names an instant; it is this wall time if the zone keeps that offset there. Both
  // do in a repeated hour (the earlier instant is its first pass), neither does in a gap (read
  // with the offset from before it), whichever side of UTC the zone is.
  const fits = [before, after].map((o) => asUtc - o).filter((at) => tzOffset(clock.zone, at) === asUtc - at);
  return fits.length ? Math.min(...fits) : asUtc - before;
}

/** Parse an ICS date/date-time value into a JS Date (instant) + all-day flag. */
export function parseIcsDate(value: string, tzid?: string): { date: Date; allDay: boolean } | null {
  const v = readValue(value, tzid);
  return v ? { date: new Date(instantOf(v.wall, v.clock)), allDay: v.clock === "date" } : null;
}

// ---------- Calendar days, free of any zone ----------

/** Days since 1970-01-01 of a calendar date. */
const dayNumber = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
const dateOf = (n: number) => {
  const t = new Date(n * DAY_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
/** 0 = Sunday … 6 = Saturday. */
const weekdayOf = (n: number) => (((n + 4) % 7) + 7) % 7;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dayKey = (w: Pick<Wall, "y" | "m" | "d">) => `${w.y}-${pad(w.m)}-${pad(w.d)}`;

// ---------- Durations ----------

/** How long each occurrence runs: whole days on the wall clock (nominal), then exact milliseconds. */
type Span = { days: number; ms: number };

/** An ICS DURATION ("PT2H", "P1DT2H30M", "P2W") as a Span; null when unreadable or negative. */
export function parseDuration(value: string): Span | null {
  const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(value.trim());
  if (!m || m.slice(1).every((x) => x === undefined)) return null;
  const n = (x: string | undefined) => Number(x ?? 0);
  return { days: n(m[1]) * 7 + n(m[2]), ms: (n(m[3]) * 3600 + n(m[4]) * 60 + n(m[5])) * 1000 };
}

// ---------- Recurrence rules ----------

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

type Rule = {
  freq: Freq;
  interval: number;
  /** Infinity for an open series. */
  count: number;
  /** The last moment (a date-time UNTIL) or the last day (a date UNTIL, inclusive). */
  until: { at: number } | { day: number } | null;
  byMonth: number[] | null;
  /** 1–31, or -1 for the last day of the month and so on. */
  byMonthDay: number[] | null;
  /** Weekday 0 (SU) – 6 (SA); `n` is the ordinal (2 for 2TU, -1 for -1FR), 0 for every one. */
  byDay: { wd: number; n: number }[] | null;
  bySetPos: number[] | null;
  /** The weekday weeks start on (WKST, default Monday). */
  wkst: number;
};

const intList = (v: string | undefined, ok: (n: number) => boolean) => {
  const out = (v ?? "").split(",").filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && ok(n));
  return out.length ? out : null;
};

/** An RRULE for a series that starts at `start`; null when it can't be read (or is HOURLY and finer). */
function readRule(rrule: string, start: { wall: Wall; clock: Clock }): Rule | null {
  const p: Record<string, string> = {};
  for (const part of rrule.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) p[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim().toUpperCase();
  }
  const freq = p.FREQ as Freq;
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return null;
  let until: Rule["until"] = null;
  if (p.UNTIL) {
    // A floating UNTIL is read on the series' own clock; a date UNTIL keeps all of its last day.
    const u = readValue(p.UNTIL, typeof start.clock === "object" ? start.clock.zone : undefined);
    if (u) until = u.clock === "date" ? { day: dayNumber(u.wall.y, u.wall.m, u.wall.d) } : { at: instantOf(u.wall, u.clock) };
  }
  let byDay: Rule["byDay"] = null;
  if (p.BYDAY) {
    byDay = p.BYDAY.split(",").flatMap((s) => {
      const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(s.trim());
      return m ? [{ wd: DAY_CODES.indexOf(m[2]), n: m[1] ? Number(m[1]) : 0 }] : [];
    });
    if (!byDay.length) byDay = null;
  }
  let byMonth = intList(p.BYMONTH, (n) => n >= 1 && n <= 12);
  let byMonthDay = intList(p.BYMONTHDAY, (n) => n !== 0 && n >= -31 && n <= 31);
  const startDay = dayNumber(start.wall.y, start.wall.m, start.wall.d);
  // What the rule leaves open comes from DTSTART: a monthly series falls on its day of the month,
  // a yearly one on its date, a weekly one on its weekday.
  if (!byMonthDay && !byDay) {
    if (freq === "YEARLY") {
      byMonth ??= [start.wall.m];
      byMonthDay = [start.wall.d];
    } else if (freq === "MONTHLY") byMonthDay = [start.wall.d];
    else if (freq === "WEEKLY") byDay = [{ wd: weekdayOf(startDay), n: 0 }];
  }
  const wkst = DAY_CODES.indexOf(p.WKST ?? "MO");
  const count = Number(p.COUNT);
  return {
    freq,
    interval: Math.max(1, Math.floor(Number(p.INTERVAL ?? 1)) || 1),
    count: Number.isInteger(count) && count > 0 ? count : Infinity,
    until,
    byMonth,
    byMonthDay,
    byDay,
    bySetPos: intList(p.BYSETPOS, (n) => n !== 0 && n >= -366 && n <= 366),
    wkst: wkst < 0 ? 1 : wkst,
  };
}

/** Whether calendar day `n` passes the rule's BYMONTH, BYMONTHDAY and BYDAY. */
function matches(rule: Rule, n: number): boolean {
  const { y, m, d } = dateOf(n);
  if (rule.byMonth && !rule.byMonth.includes(m)) return false;
  const dim = daysInMonth(y, m);
  if (rule.byMonthDay && !rule.byMonthDay.some((md) => md === d || (md < 0 && dim + md + 1 === d))) return false;
  if (!rule.byDay) return true;
  const wd = weekdayOf(n);
  // An ordinal counts within the month (MONTHLY, or YEARLY with BYMONTH), else within the year;
  // DAILY and WEEKLY rules have no ordinals.
  const scope = rule.freq === "MONTHLY" || (rule.freq === "YEARLY" && rule.byMonth) ? "month" : rule.freq === "YEARLY" ? "year" : null;
  return rule.byDay.some(({ wd: want, n: nth }) => {
    if (want !== wd) return false;
    if (!nth || !scope) return true;
    const [index, size] = scope === "month" ? [d, dim] : [n - dayNumber(y, 1, 1) + 1, dayNumber(y + 1, 1, 1) - dayNumber(y, 1, 1)];
    return nth > 0 ? Math.ceil(index / 7) === nth : Math.ceil((size - index + 1) / 7) === -nth;
  });
}

/** The calendar days of period `k` (every `interval` days, weeks, months or years from DTSTART's). */
function periodDays(rule: Rule, k: number, origin: { day: number; week: number; month: number; year: number }): number[] {
  const step = k * rule.interval;
  if (rule.freq === "DAILY") return [origin.day + step];
  if (rule.freq === "WEEKLY") return Array.from({ length: 7 }, (_, i) => origin.week + step * 7 + i);
  const months =
    rule.freq === "MONTHLY"
      ? [origin.month + step]
      : (rule.byMonth ? [...rule.byMonth].sort((a, b) => a - b) : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).map((m) => (origin.year + step) * 12 + m - 1);
  return months.flatMap((index) => {
    const y = Math.floor(index / 12);
    const m = (index % 12) + 1;
    const first = dayNumber(y, m, 1);
    return Array.from({ length: daysInMonth(y, m) }, (_, i) => first + i);
  });
}

type Occurrence = { wall: Wall; day: number; at: number };

/** Most periods a rule walks (a COUNT series from long ago, or a rule that never matches). */
const MAX_PERIODS = 50_000;
/** Most occurrences one series puts in the window. */
const MAX_OCCURRENCES = 3_000;

/**
 * A series' occurrences that start in [lo, hi] (ms), in order. Each one is DTSTART's wall time on
 * its own day, read on DTSTART's clock, so a series in another zone (or in UTC) keeps its time
 * there across DST changes. DTSTART always counts as the first occurrence (RFC 5545 3.8.5.3); a
 * day the month doesn't have (the 31st, Feb 29) is skipped, never rolled into the next month.
 */
function occurrences(start: { wall: Wall; clock: Clock }, rule: Rule, lo: number, hi: number): Occurrence[] {
  const { wall, clock } = start;
  const startDay = dayNumber(wall.y, wall.m, wall.d);
  const startAt = instantOf(wall, clock);
  const out: Occurrence[] = [];
  let produced = 1;
  if (startAt >= lo && startAt <= hi) out.push({ wall, day: startDay, at: startAt });
  const origin = {
    day: startDay,
    week: startDay - ((weekdayOf(startDay) - rule.wkst + 7) % 7),
    month: wall.y * 12 + wall.m - 1,
    year: wall.y,
  };
  const ended = (o: Occurrence) => (rule.until ? ("day" in rule.until ? o.day > rule.until.day : o.at > rule.until.at) : false);

  // An open series starts near the window rather than walking every period since DTSTART, so a
  // daily series from years ago still reaches today. A COUNT series has to count from the start.
  let k = 0;
  if (rule.count === Infinity) {
    const loDay = Math.floor(lo / DAY_MS) - 2;
    const at = dateOf(loDay);
    const behind =
      rule.freq === "DAILY" ? loDay - origin.day
      : rule.freq === "WEEKLY" ? Math.floor((loDay - origin.week) / 7)
      : rule.freq === "MONTHLY" ? at.y * 12 + at.m - 1 - origin.month
      : at.y - origin.year;
    k = Math.max(0, Math.floor(behind / rule.interval) - 1);
  }
  const hiDay = Math.floor(hi / DAY_MS) + 2;

  for (let steps = 0; steps < MAX_PERIODS && produced < rule.count; k++, steps++) {
    const days = periodDays(rule, k, origin);
    if (days[0] > hiDay) break;
    // BYSETPOS counts in the whole period's set, so the days before DTSTART are dropped only after
    // it ("the 3rd of Tue, Wed, Thu" in DTSTART's month is still the 3rd of that month's set).
    let picked = days.filter((n) => matches(rule, n));
    if (rule.bySetPos && picked.length) {
      const all = picked;
      picked = [...new Set(rule.bySetPos.map((pos) => all[pos > 0 ? pos - 1 : all.length + pos]).filter((n) => n !== undefined))].sort((a, b) => a - b);
    }
    picked = picked.filter((n) => n >= startDay);
    for (const n of picked) {
      const { y, m, d } = dateOf(n);
      const w = { ...wall, y, m, d };
      const o = { wall: w, day: n, at: instantOf(w, clock) };
      if (o.at <= startAt) continue;
      if (ended(o) || o.at > hi) return out;
      produced++;
      if (o.at >= lo) out.push(o);
      if (produced >= rule.count || out.length >= MAX_OCCURRENCES) return out;
    }
  }
  return out;
}

/** An occurrence's id within its series: its day for all-day events, else its UTC start. */
function occurrenceId(o: Pick<Occurrence, "wall" | "at">, allDay: boolean): string {
  if (allDay) return dayKey(o.wall).replace(/-/g, "");
  return utcStamp(o.at);
}

const utcStamp = (at: number) => new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export function parseIcs(text: string, windowStart: Date, windowEnd: Date): IcsEvent[] {
  const lines = unfold(text);
  const raw: RawEvent[] = [];
  let cur: RawEvent | null = null;
  let depth = 0; // ignore nested VALARM etc.
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { cur = {}; depth = 0; continue; }
    if (line === "END:VEVENT") { if (cur) raw.push(cur); cur = null; continue; }
    if (!cur) continue;
    if (line.startsWith("BEGIN:")) { depth++; continue; }
    if (line.startsWith("END:")) { depth--; continue; }
    if (depth > 0) continue;
    const p = parseLine(line);
    if (p) (cur[p.name] ??= []).push(p);
  }

  const first = (e: RawEvent, k: string) => e[k]?.[0];
  const uidOf = (e: RawEvent) => first(e, "UID")?.value ?? `${first(e, "DTSTART")?.value}-${first(e, "SUMMARY")?.value}`;
  // RECURRENCE-ID overrides replace individual instances of a series (cancelled ones too).
  const overridden = new Map<string, Set<number>>();
  for (const e of raw) {
    const rid = first(e, "RECURRENCE-ID");
    const v = rid ? readValue(rid.value, rid.params.TZID) : null;
    if (!v) continue;
    const uid = uidOf(e);
    (overridden.get(uid) ?? overridden.set(uid, new Set()).get(uid)!).add(instantOf(v.wall, v.clock));
  }

  const lo = windowStart.getTime();
  const hi = windowEnd.getTime();
  const events: IcsEvent[] = [];
  const taken = new Set<string>();
  // Ids stay unique within the feed, so a feed that reuses a UID still keeps both events.
  const add = (e: IcsEvent) => {
    let uid = e.uid;
    for (let i = 2; taken.has(uid); i++) uid = `${e.uid}~${i}`;
    taken.add(uid);
    events.push({ ...e, uid });
  };

  for (const e of raw) {
    const ds = first(e, "DTSTART");
    if (!ds) continue;
    if (first(e, "STATUS")?.value === "CANCELLED") continue;
    const start = readValue(ds.value, ds.params.TZID);
    if (!start) continue;
    const allDay = start.clock === "date";
    const span = spanOf(e, start);
    const uid = uidOf(e);
    const base = {
      title: unescapeText(first(e, "SUMMARY")?.value ?? "(no title)"),
      location: first(e, "LOCATION") ? unescapeText(first(e, "LOCATION")!.value) || null : null,
      description: first(e, "DESCRIPTION") ? unescapeText(first(e, "DESCRIPTION")!.value).slice(0, 500) : null,
      allDay,
    };
    const startText = (o: Occurrence) => (allDay ? dayKey(o.wall) : isoDateTime(new Date(o.at)));
    // Whole days are added on the wall clock (a two-day event ends at the same time of day across
    // a DST change), then the exact part.
    const endOf = (o: Occurrence): { at: number; text: string } => {
      const days = allDay ? Math.max(1, span.days) : span.days;
      const date = dateOf(o.day + days);
      const at = days ? instantOf({ ...o.wall, ...date }, start.clock) + span.ms : o.at + span.ms;
      return { at, text: allDay ? dayKey(date) : isoDateTime(new Date(at)) };
    };

    const rid = first(e, "RECURRENCE-ID");
    const rrule = first(e, "RRULE")?.value;
    const rule = rrule && !rid ? readRule(rrule, start) : null;
    if (rule) {
      const ex = new Set<number>(overridden.get(uid) ?? []);
      // A date-only EXDATE on a timed series takes out that day's occurrence.
      const exDays = new Set<number>();
      for (const exd of e["EXDATE"] ?? [])
        for (const v of exd.value.split(",")) {
          const x = readValue(v, exd.params.TZID);
          if (!x) continue;
          if (x.clock === "date" && !allDay) exDays.add(dayNumber(x.wall.y, x.wall.m, x.wall.d));
          else ex.add(instantOf(x.wall, x.clock));
        }
      // Reach back far enough to catch an occurrence that started before the window and runs into it.
      const reach = (span.days + 1) * DAY_MS + span.ms;
      for (const o of occurrences(start, rule, lo - reach, hi)) {
        if (ex.has(o.at) || exDays.has(o.day)) continue;
        const end = endOf(o);
        if (end.at < lo) continue;
        add({ ...base, uid: `${uid}#${occurrenceId(o, allDay)}`, start: startText(o), end: end.text });
      }
    } else {
      const o = { wall: start.wall, day: dayNumber(start.wall.y, start.wall.m, start.wall.d), at: instantOf(start.wall, start.clock) };
      const end = endOf(o);
      if (end.at < lo || o.at > hi) continue;
      // A moved or edited instance keeps the id of the slot it replaces, so it stays one row.
      const original = rid ? readValue(rid.value, rid.params.TZID) : null;
      const id = original ? `${uid}#${occurrenceId({ wall: original.wall, at: instantOf(original.wall, original.clock) }, original.clock === "date")}` : uid;
      add({ ...base, uid: id, start: startText(o), end: end.text });
    }
  }
  return events.sort((a, b) => a.start.localeCompare(b.start));
}

/** How long an event runs: DTEND, else DURATION, else a day (all day) or an hour. */
function spanOf(e: RawEvent, start: { wall: Wall; clock: Clock }): Span {
  const de = e["DTEND"]?.[0];
  const end = de ? readValue(de.value, de.params.TZID) : null;
  if (end) {
    if (start.clock === "date" && end.clock === "date")
      return { days: Math.max(1, dayNumber(end.wall.y, end.wall.m, end.wall.d) - dayNumber(start.wall.y, start.wall.m, start.wall.d)), ms: 0 };
    const ms = instantOf(end.wall, end.clock) - instantOf(start.wall, start.clock);
    if (ms >= 0) return { days: 0, ms };
  }
  const du = e["DURATION"]?.[0];
  const span = du ? parseDuration(du.value) : null;
  if (span) return start.clock === "date" ? { days: Math.max(1, span.days + Math.ceil(span.ms / DAY_MS)), ms: 0 } : span;
  return start.clock === "date" ? { days: 1, ms: 0 } : { days: 0, ms: HOUR_MS };
}

// ---------- Export ----------

/**
 * A stored local time as an ICS value: "20261010" for a day, else the instant in UTC
 * ("20261010T223000Z"), which every calendar app places right whatever zone it shows.
 */
function icsStamp(local: string): string {
  if (local.length === 10) return local.replace(/-/g, "");
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return local.replace(/[-:]/g, "").slice(0, 13) + "00";
  return utcStamp(new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime());
}

function escapeText(s: string) {
  return s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

/** UTF-8 octets of one code point. */
const octets = (cp: number) => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4);

/**
 * A content line folded at 75 octets (RFC 5545 3.1): each continuation starts with a space, and a
 * break never falls inside a character.
 */
export function foldLine(line: string): string {
  let out = "";
  let size = 0;
  for (const ch of line) {
    const n = octets(ch.codePointAt(0)!);
    if (size + n > 75) {
      out += "\r\n ";
      size = 1;
    }
    out += ch;
    size += n;
  }
  return out;
}

export type IcsOut = { uid: string; title: string; start: string; end: string | null; description?: string | null; location?: string | null };

export function toIcs(name: string, events: IcsOut[]): string {
  const now = utcStamp(Date.now());
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Personal OS//EN", `X-WR-CALNAME:${escapeText(name)}`, "CALSCALE:GREGORIAN", ...(zone ? [`X-WR-TIMEZONE:${zone}`] : [])];
  for (const e of events) {
    const allDay = e.start.length === 10;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}@personal-os`,
      `DTSTAMP:${now}`,
      allDay ? `DTSTART;VALUE=DATE:${icsStamp(e.start)}` : `DTSTART:${icsStamp(e.start)}`,
      ...(e.end ? [allDay ? `DTEND;VALUE=DATE:${icsStamp(e.end)}` : `DTEND:${icsStamp(e.end)}`] : []),
      `SUMMARY:${escapeText(e.title)}`,
      ...(e.location ? [`LOCATION:${escapeText(e.location)}`] : []),
      ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

// ---------- Series for events made here ----------

/**
 * The occurrences of a repeating local series that start before `to` and end after `from`:
 * `start` and `end` are the first occurrence's local times ("YYYY-MM-DDTHH:MM", or days for all
 * day), `rrule` an RFC 5545 rule ("FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261208") and `except` the local
 * starts to leave out. For events the app makes itself (a syllabus's weekly lectures): each comes
 * back with its id within the series (its UTC start, or its day), so writing them again under
 * `${series}#${id}` replaces the same rows. A rule that can't be read gives the first one alone.
 */
export function expandSeries(
  series: { start: string; end: string | null; rrule: string; except?: readonly string[] },
  from: Date,
  to: Date,
): { id: string; start: string; end: string | null }[] {
  const toValue = (local: string) => local.replace(/[-:]/g, "").slice(0, local.length === 10 ? 8 : 13) + (local.length === 10 ? "" : "00");
  const lines = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:series", `DTSTART${series.start.length === 10 ? ";VALUE=DATE" : ""}:${toValue(series.start)}`];
  if (series.end) lines.push(`DTEND${series.end.length === 10 ? ";VALUE=DATE" : ""}:${toValue(series.end)}`);
  lines.push(`RRULE:${series.rrule}`);
  for (const x of series.except ?? []) lines.push(`EXDATE${x.length === 10 ? ";VALUE=DATE" : ""}:${toValue(x)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return parseIcs(lines.join("\r\n"), from, new Date(to.getTime() - 1)).map((e) => ({ id: e.uid.replace(/^series#/, ""), start: e.start, end: e.end }));
}
