/** All "day" logic uses the server's local timezone (single-user local app). */

export function pad(n: number) {
  return String(n).padStart(2, "0");
}

export function isoDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isoDateTime(d: Date = new Date()): string {
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function addDays(d: Date, days: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + days);
  return r;
}

/** Parse a stored date ("YYYY-MM-DD", "YYYY-MM-DDTHH:MM" or SQLite "YYYY-MM-DD HH:MM:SS" UTC). */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    // date-only deadlines mean "end of that day"
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d, 23, 59);
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return new Date(s.replace(" ", "T") + "Z");
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

/** Days from now until the date (fractional, negative if past). */
export function daysUntil(s: string | null | undefined, now = new Date()): number | null {
  const d = parseDate(s);
  if (!d) return null;
  return (d.getTime() - now.getTime()) / 86_400_000;
}

/** Whole calendar days between today and the date (0 = today, 1 = tomorrow, -1 = yesterday). */
export function calendarDaysUntil(s: string | null | undefined, now = new Date()): number | null {
  const d = parseDate(s);
  if (!d) return null;
  return Math.round(
    (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      86_400_000,
  );
}

export function humanDue(s: string | null | undefined, now = new Date()): string {
  const days = daysUntil(s, now);
  if (days === null) return "";
  const d = parseDate(s)!;
  const dayDiff = calendarDaysUntil(s, now)!;
  if (days < 0 && dayDiff < 0) return `${-dayDiff}d overdue`;
  if (dayDiff === 0) return days < 0 ? "overdue" : "today";
  if (dayDiff === 1) return "tomorrow";
  if (dayDiff < 7) return d.toLocaleDateString(undefined, { weekday: "short" }) + ` (${dayDiff}d)`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ` (${dayDiff}d)`;
}
