"use client";

import { useMemo, useRef, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { CalendarDays, Clock, Flag } from "lucide-react";
import { AreaDot, Icon } from "@/components/ui/glyphs";
import { cx, useMergedRef } from "@/components/ui/utils";
import { areaOf } from "@/lib/area";
import { useNow } from "@/lib/client";
import { parseCapture, type ParsedToken, type ParseResult } from "@/lib/parse";
import type { TaskLookups } from "./options";

/*
 * Capture with the one parser (docs/DESIGN.md §3.5): recognized tokens are highlighted inline
 * (text color unchanged), clicking a token un-parses it, and a readout lists what parsed. The
 * highlight is a backdrop behind a transparent field, so typing stays native.
 */

/**
 * The token fill, --token (§3.5): --selected's value in light, and in dark --line-strong's, since
 * --selected on --raised (the palette and the composer) is 1.1:1 and the highlight would vanish.
 */
const TOKEN_FILL = "bg-token";

/** Text, the tokens the user un-parsed, and the parse of both. */
export function useCapture(lookups: TaskLookups, initial = "") {
  const [text, setText] = useState(initial);
  const [ignore, setIgnore] = useState<string[]>([]);
  // Dates parse against today, which is unknown while prerendering: the text is all title until then.
  const now = useNow(60_000);
  const result = useMemo<ParseResult>(
    () =>
      now
        ? parseCapture(text, { now, projects: lookups.projects, courses: lookups.courses, ignore })
        : { title: text.trim(), tokens: [], fields: {} },
    [now, text, ignore, lookups.projects, lookups.courses],
  );
  return {
    text,
    setText,
    result,
    /** Leaves this token's words in the title. */
    unparse: (token: ParsedToken) => setIgnore((list) => [...list, text.slice(token.start, token.end)]),
    reset: () => {
      setText("");
      setIgnore([]);
    },
  };
}

/** The token under a collapsed caret, if any (a click inside one un-parses it). */
function tokenAt(tokens: ParsedToken[], caret: number | null): ParsedToken | undefined {
  return caret === null ? undefined : tokens.find((t) => caret > t.start && caret < t.end);
}

/** The input text split into plain runs and highlighted tokens, for the backdrop. */
function Highlights({ text, tokens }: { text: string; tokens: ParsedToken[] }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const t of [...tokens].sort((a, b) => a.start - b.start)) {
    if (t.start > at) parts.push(text.slice(at, t.start));
    parts.push(
      <mark key={t.start} className={cx("-mx-px rounded-sm px-px text-transparent", TOKEN_FILL)}>
        {text.slice(t.start, t.end)}
      </mark>,
    );
    at = t.end;
  }
  parts.push(text.slice(at), "​");
  return <>{parts}</>;
}

type CommonProps = {
  value: string;
  onValueChange: (text: string) => void;
  tokens: ParsedToken[];
  onUnparse: (token: ParsedToken) => void;
  /** Type and box classes shared by the field and its backdrop (font size, padding). */
  textClassName: string;
  className?: string;
};

/** A one-line capture field (Add task rows). */
export function CaptureInput({
  value,
  onValueChange,
  tokens,
  onUnparse,
  textClassName,
  className,
  ref,
  onClick,
  onScroll,
  ...rest
}: CommonProps & Omit<ComponentPropsWithRef<"input">, "value" | "onChange" | "className">) {
  const own = useRef<HTMLInputElement>(null);
  const merged = useMergedRef(own, ref);
  const backdrop = useRef<HTMLSpanElement>(null);
  const sync = () => {
    if (backdrop.current && own.current) backdrop.current.style.translate = `${-own.current.scrollLeft}px 0`;
  };
  return (
    <span className={cx("relative flex min-w-0", className)}>
      <span
        aria-hidden
        className={cx("pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre text-transparent", textClassName)}
      >
        <span ref={backdrop} className="inline-block">
          <Highlights text={value} tokens={tokens} />
        </span>
      </span>
      <input
        {...rest}
        ref={merged}
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          onValueChange(e.target.value);
          requestAnimationFrame(sync);
        }}
        onScroll={(e) => {
          onScroll?.(e);
          sync();
        }}
        onKeyUp={sync}
        onClick={(e) => {
          onClick?.(e);
          const el = e.currentTarget;
          const token = el.selectionStart === el.selectionEnd ? tokenAt(tokens, el.selectionStart) : undefined;
          if (token) onUnparse(token);
        }}
        className={cx("relative w-full min-w-0 bg-transparent outline-none placeholder:text-fg-3", textClassName)}
      />
    </span>
  );
}

/** A wrapping capture field that grows with its text (the composer's title). Enter is the caller's. */
export function CaptureTextarea({
  value,
  onValueChange,
  tokens,
  onUnparse,
  textClassName,
  className,
  onClick,
  ...rest
}: CommonProps & Omit<ComponentPropsWithRef<"textarea">, "value" | "onChange" | "className">) {
  return (
    <span className={cx("relative grid min-w-0", className)}>
      {/* The backdrop also sizes the field: both share one grid cell. */}
      <span
        aria-hidden
        className={cx("pointer-events-none col-start-1 row-start-1 whitespace-pre-wrap break-words text-transparent", textClassName)}
      >
        <Highlights text={value} tokens={tokens} />
      </span>
      <textarea
        {...rest}
        rows={1}
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onValueChange(e.target.value.replace(/\n/g, " "))}
        onClick={(e) => {
          onClick?.(e);
          const el = e.currentTarget;
          const token = el.selectionStart === el.selectionEnd ? tokenAt(tokens, el.selectionStart) : undefined;
          if (token) onUnparse(token);
        }}
        className={cx(
          "col-start-1 row-start-1 min-w-0 resize-none overflow-hidden bg-transparent outline-none placeholder:text-fg-3",
          textClassName,
        )}
      />
    </span>
  );
}

const READOUT_ICON: Partial<Record<ParsedToken["kind"], typeof Flag>> = {
  date: CalendarDays,
  deadline: Flag,
  duration: Clock,
};

/** The readout's fixed order (§3.5): Do on, deadline, context, estimate, priority, energy. */
const READOUT_ORDER: Record<ParsedToken["kind"], number> = {
  date: 0,
  deadline: 1,
  project: 2,
  course: 2,
  duration: 3,
  priority: 4,
  energy: 5,
};

/**
 * What parsed, as one 32px line (§3.5): "[CalendarDays] Tomorrow  [Flag] Fri  ● CSC 263  [Clock] 15m  P1",
 * always in that order whatever order it was typed in (the inline highlights keep the text's order).
 * Renders nothing when nothing parsed.
 */
export function ParseReadout({ tokens, lookups, className }: { tokens: ParsedToken[]; lookups: TaskLookups; className?: string }) {
  if (!tokens.length) return null;
  const ordered = [...tokens].sort((a, b) => READOUT_ORDER[a.kind] - READOUT_ORDER[b.kind] || a.start - b.start);
  return (
    <p aria-live="polite" className={cx("flex h-8 min-w-0 items-center gap-4 overflow-hidden text-meta text-fg-2", className)}>
      <span className="sr-only">Parsed:</span>
      {ordered.map((t) => {
        const icon = READOUT_ICON[t.kind];
        const area =
          t.kind === "course" ? "sea" : t.kind === "project" ? areaOf(lookups.projects.find((p) => p.id === t.value)?.kind) : null;
        return (
          <span key={`${t.kind}-${t.start}`} className="flex shrink-0 items-center gap-1.5 tabular">
            {icon && <Icon icon={icon} size={14} className="text-fg-3" />}
            {area && <AreaDot area={area} />}
            {t.label}
          </span>
        );
      })}
    </p>
  );
}

