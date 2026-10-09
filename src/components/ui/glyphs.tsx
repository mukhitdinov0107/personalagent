import { forwardRef, useId } from "react";
import { LoaderCircle, Square, type LucideIcon, type LucideProps } from "lucide-react";
import { areaDot, type Area } from "@/lib/area";
import type { ContentItem } from "@/lib/types";
import { cx, quoted } from "./utils";

/*
 * Icons and in-house glyphs (docs/DESIGN.md §2.10, §4.6). Glyphs sit on a 16-unit grid with a
 * 1.5 stroke in currentColor or a token, and are hidden from assistive tech unless labelled.
 */

/** A lucide icon at the house stroke: 1.5px at any size (1.25 for 32px empty-state icons), aria-hidden. */
export function Icon({
  icon: Glyph,
  size = 16,
  strokeWidth = 1.5,
  className,
}: {
  icon: LucideIcon;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <Glyph aria-hidden size={size} strokeWidth={strokeWidth} nonScalingStroke className={cx("shrink-0", className)} />
  );
}

/** Busy indicator for buttons and toasts. Static under reduced motion. */
export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return <Icon icon={LoaderCircle} size={size} className={cx("motion-safe:animate-spin", className)} />;
}

/**
 * Stop (§2.10 `Square`), filled as media players draw it: an outlined square reads as an empty
 * checkbox. It is lucide's Square in a padded viewBox, so at any icon size it draws 9/16 of the box
 * plus the 1.5px house stroke (10.5px in a 16px slot, 12.75px at 20px) with no transform. The one
 * Stop glyph: pass it as `icon` to Button, IconButton, MenuItem or a palette command.
 */
export const StopFilled: LucideIcon = forwardRef<SVGSVGElement, Omit<LucideProps, "ref">>(function StopFilled(props, ref) {
  return <Square ref={ref} {...props} viewBox="-4 -4 32 32" fill="currentColor" />;
});

/** SVG ids from useId, safe inside url(#…). */
function useSvgId() {
  return `g${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/** Path for a pie wedge clockwise from 12 o'clock, `fraction` in 0..1, on the 16-unit grid. */
export function wedgePath(fraction: number, r = 4.5, c = 8): string | null {
  if (fraction <= 0) return null;
  if (fraction >= 1) return `M${c} ${c - r}A${r} ${r} 0 1 1 ${c} ${c + r}A${r} ${r} 0 1 1 ${c} ${c - r}Z`;
  const a = fraction * 2 * Math.PI;
  const x = +(c + r * Math.sin(a)).toFixed(3);
  const y = +(c - r * Math.cos(a)).toFixed(3);
  return `M${c} ${c}L${c} ${c - r}A${r} ${r} 0 ${fraction > 0.5 ? 1 : 0} 1 ${x} ${y}Z`;
}

const CHECK = "M5.25 8.25 7.25 10.25 10.75 6.25";

/** A filled disc with a check knocked out of it (shows whatever is behind it). */
function CheckDisc({ className, drawn = true }: { className?: string; drawn?: boolean }) {
  const id = useSvgId();
  return (
    <>
      <mask id={id}>
        <rect width="16" height="16" fill="white" />
        <path
          d={CHECK}
          fill="none"
          stroke="black"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={drawn ? 0 : 1}
          className="transition-[stroke-dashoffset] delay-160 duration-200 ease-out"
        />
      </mask>
      <circle cx="8" cy="8" r="7.5" mask={`url(#${id})`} className={className} />
    </>
  );
}

// ---------- StatusCircle ----------

export type TaskStatus = "todo" | "in_progress" | "done" | "cancelled";

export type StatusCircleProps = {
  status: TaskStatus | (string & {});
  /** Task title, for the accessible name. */
  title: string;
  /** 1 draws the ring in --bad, 2 draws it heavier. 3 to 5 render nothing. */
  priority?: number | null;
  /** Waiting on another task: a dashed ring. */
  blocked?: boolean;
  /** A focus session is running on this task: the half pie turns accent. */
  focusing?: boolean;
  /** Completes or reopens. Without it the circle is a static glyph. */
  onToggle?: () => void;
  /** md: 16px (20px on touch) with a 32px (44px) hit area. sm: 12px for calendar blocks. */
  size?: "md" | "sm";
  disabled?: boolean;
  className?: string;
};

/** The priorities the ring shows (red P1, heavy P2), spoken in the toggle's name, as the task's Priority field words them. */
const PRIORITY_SPOKEN: Record<number, string> = { 1: "critical priority", 2: "high priority" };

/** Status and priority in one ring (§4.6). A button with a 32px hit area, 44px on touch. */
export function StatusCircle({
  status,
  title,
  priority,
  blocked = false,
  focusing = false,
  onToggle,
  size = "md",
  disabled,
  className,
}: StatusCircleProps) {
  const done = status === "done";
  const cancelled = status === "cancelled";
  const open = !done && !cancelled;
  // Blocked and cancelled rings use --edge: the circle stays a button, so its ring is its boundary
  // and needs 3:1 (--fg-4 is decoration only, §2.1).
  const ring =
    blocked || cancelled
      ? "stroke-edge"
      : priority === 1
        ? "stroke-bad"
        : priority === 2
          ? "stroke-fg-2"
          : "stroke-fg-3";
  const heavy = open && !blocked && priority === 2;

  const svg = (
    <svg
      viewBox="0 0 16 16"
      aria-hidden
      className={cx(
        "overflow-visible transition-[scale] duration-100 ease-out",
        size === "sm" ? "size-3" : "size-4 max-md:size-5",
        onToggle && "motion-safe:group-active/status:scale-90",
      )}
    >
      <g className={cx("transition-opacity duration-160", done && "opacity-0")}>
        <circle
          cx="8"
          cy="8"
          r={heavy ? 6.5 : 6.75}
          fill="none"
          strokeWidth={heavy ? 2 : 1.5}
          strokeDasharray={blocked && open ? "2 2" : undefined}
          className={cx(ring, onToggle && open && !blocked && !priority && "group-hover/status:stroke-fg-2")}
        />
        {status === "in_progress" && !blocked && (
          <path d={wedgePath(0.5)!} className={focusing ? "fill-accent" : "fill-fg-2"} />
        )}
        {cancelled && (
          <path d="M6 6l4 4m0-4-4 4" fill="none" strokeWidth="1.5" strokeLinecap="round" className="stroke-fg-4" />
        )}
      </g>
      <g
        className={cx(
          "origin-center transition-[opacity,scale] duration-160 ease-out [transform-box:fill-box]",
          done ? "opacity-100" : "opacity-0 motion-safe:scale-75",
        )}
      >
        <CheckDisc drawn={done} className="fill-fg-3" />
      </g>
    </svg>
  );

  if (!onToggle) return <span className={cx("inline-grid shrink-0 place-items-center", className)}>{svg}</span>;

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-label={`${done ? "Reopen" : "Complete"} ${quoted(title)}${open && PRIORITY_SPOKEN[priority ?? 0] ? `, ${PRIORITY_SPOKEN[priority!]}` : ""}`}
      className={cx(
        "group/status relative inline-grid shrink-0 place-items-center rounded-full focus-ring disabled:opacity-45",
        "before:absolute",
        size === "sm" ? "before:-inset-1.5" : "before:-inset-2 max-md:before:-inset-3",
        className,
      )}
    >
      {svg}
    </button>
  );
}

// ---------- StagePie ----------

export type ContentStage = ContentItem["status"];

/** Stage names as the UI writes them. */
export const stageLabel: Record<ContentStage, string> = {
  idea: "Idea",
  scripting: "Script",
  filming: "Film",
  editing: "Edit",
  scheduled: "Scheduled",
  published: "Published",
};
const STAGE_FILL: Partial<Record<ContentStage, number>> = { scripting: 0.25, filming: 0.5, editing: 0.75 };

/** Content stage as a filling ring: dashed Idea, quarter steps, dot for Scheduled, check for Published. */
export function StagePie({
  stage,
  labelled = false,
  className,
}: {
  stage: ContentStage;
  labelled?: boolean;
  className?: string;
}) {
  const fill = STAGE_FILL[stage];
  return (
    <svg
      viewBox="0 0 16 16"
      className={cx("size-3.5 shrink-0", className)}
      {...(labelled ? { role: "img", "aria-label": stageLabel[stage] } : { "aria-hidden": true })}
    >
      {stage === "published" ? (
        <CheckDisc className="fill-good" />
      ) : (
        <>
          <circle
            cx="8"
            cy="8"
            r="6.75"
            fill="none"
            strokeWidth="1.5"
            strokeDasharray={stage === "idea" ? "2 2" : undefined}
            className="stroke-fg-3"
          />
          {fill !== undefined && <path d={wedgePath(fill)!} className="fill-fg-2" />}
          {stage === "scheduled" && <circle cx="8" cy="8" r="2.25" className="fill-fg-2" />}
        </>
      )}
    </svg>
  );
}

// ---------- KindGlyph ----------

export type AssessmentKind = "exam" | "quiz" | "assignment" | "project" | "presentation";

/**
 * Assessment kind at 10px: exam filled square, quiz outline square, assignment dot, project diamond.
 * Drawn in currentColor, --fg-2 unless the caller passes a text tone (settled items: text-fg-3).
 */
export function KindGlyph({ kind, className }: { kind: AssessmentKind | (string & {}); className?: string }) {
  const toned = /(?:^|\s)text-/.test(className ?? "");
  return (
    <svg viewBox="0 0 10 10" aria-hidden className={cx("size-2.5 shrink-0", !toned && "text-fg-2", className)}>
      {kind === "exam" ? (
        <rect x="1" y="1" width="8" height="8" rx="1" className="fill-current" />
      ) : kind === "quiz" ? (
        <rect
          x="1.75"
          y="1.75"
          width="6.5"
          height="6.5"
          rx="0.75"
          fill="none"
          strokeWidth="1.5"
          className="stroke-current"
        />
      ) : kind === "project" || kind === "presentation" ? (
        <path
          d="M5 1.25 8.75 5 5 8.75 1.25 5Z"
          fill="none"
          strokeWidth="1.5"
          strokeLinejoin="round"
          className="stroke-current"
        />
      ) : (
        <circle cx="5" cy="5" r="2.5" className="fill-current" />
      )}
    </svg>
  );
}

// ---------- HealthDot ----------

export type Health = "good" | "warn" | "bad" | "none";

const HEALTH_DOT: Record<Health, string> = {
  good: "bg-good",
  warn: "bg-warn",
  bad: "bg-bad",
  none: "ring-1 ring-inset ring-fg-3",
};

/** A 6px health dot, always followed by its word ("On track", "Stalled", "No data"). */
export function HealthDot({ health, label, className }: { health: Health; label: string; className?: string }) {
  return (
    <span className={cx("inline-flex min-w-0 items-center gap-1.5", className)}>
      <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", HEALTH_DOT[health])} />
      <span className="truncate">{label}</span>
    </span>
  );
}

// ---------- AreaDot ----------

/** Life-area identity: 8px next to a project or course name, 6px inline in context lines. */
export function AreaDot({ area, size = 6, className }: { area: Area; size?: 6 | 8; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx("inline-block shrink-0 rounded-full", size === 8 ? "size-2" : "size-1.5", areaDot(area), className)}
    />
  );
}

// ---------- Mark ----------

/** The brand: a ring cut by the Now line, in greyscale for chrome. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={cx("size-4 shrink-0", className)}>
      <circle cx="8" cy="8" r="6.75" fill="none" strokeWidth="1.5" className="stroke-fg-2" />
      <path d="M0 8h16" strokeWidth="2" className="stroke-fg" />
    </svg>
  );
}
