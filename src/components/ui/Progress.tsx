import { ArrowRight } from "lucide-react";
import { Icon, wedgePath } from "./glyphs";
import { cx } from "./utils";

const percent = (value: number, max: number) => Math.max(0, Math.min(100, (value / max) * 100));

type BarProps = {
  value: number;
  max?: number;
  /** Optional goal, drawn as a --fg tick. */
  target?: number;
  /** Names the bar ("Graduate successfully progress"). */
  label: string;
  /** Spoken value ("60%, target 80%"). Defaults to the percentage. */
  valueText?: string;
  className?: string;
};

/** 4px neutral bar (2px inside rows) with an optional 2×10 target tick (§4.15). Never accent. */
export function ProgressBar({
  value,
  max = 100,
  target,
  label,
  valueText,
  size = "md",
  className,
}: BarProps & { size?: "md" | "row" }) {
  const pct = percent(value, max);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText ?? `${Math.round(pct)}%`}
      // Drawn only with fills, which forced colors repaint to Canvas: the bar keeps its own colors.
      className={cx("relative w-full rounded-xs bg-line-strong forced-color-adjust-none", size === "row" ? "h-0.5" : "h-1", className)}
    >
      <div className="h-full rounded-xs bg-fg-2" style={{ width: `${pct}%` }} />
      {target !== undefined && (
        <div
          aria-hidden
          className="absolute top-1/2 h-2.5 w-0.5 -translate-1/2 rounded-xs bg-fg"
          style={{ left: `${percent(target, max)}%` }}
        />
      )}
    </div>
  );
}

/** Actual against target (§4.15): 6px track, --chart-ink fill, 2×12 --fg target tick. */
export function BulletBar({ value, max = 100, target, label, valueText, className }: BarProps) {
  const pct = percent(value, max);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      className={cx("relative h-1.5 w-full rounded-xs bg-line-strong forced-color-adjust-none", className)}
    >
      <div className="h-full rounded-xs bg-chart-ink" style={{ width: `${pct}%` }} />
      {target !== undefined && (
        <div
          aria-hidden
          // A 1px surface halo keeps the tick visible where it sits on the fill.
          className="absolute top-1/2 h-3 w-0.5 -translate-1/2 rounded-xs bg-fg shadow-[0_0_0_1px_var(--surface)]"
          style={{ left: `${percent(target, max)}%` }}
        />
      )}
    </div>
  );
}

/** 14px progress glyph for goals, projects and courses: a --fg-3 ring with a --fg-2 wedge. */
export function ProgressPie({
  value,
  max = 100,
  label,
  className,
}: {
  value: number;
  max?: number;
  label?: string;
  className?: string;
}) {
  // A clear gap inside the ring, and a sliver never thinner than 12%, so it never reads as a clock hand.
  const fraction = percent(value, max) / 100;
  const wedge = wedgePath(fraction > 0 ? Math.max(0.12, fraction) : 0, 4.25);
  return (
    <svg
      viewBox="0 0 16 16"
      className={cx("size-3.5 shrink-0 forced-color-adjust-none", className)}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <circle cx="8" cy="8" r="6.75" fill="none" strokeWidth="1.5" className="stroke-fg-3" />
      {wedge && <path d={wedge} className="fill-fg-2" />}
    </svg>
  );
}

export type LevelPipsProps = {
  /** 0 to `max`. */
  level: number;
  target?: number;
  max?: number;
  /** Adds "1 → 4" after the pips, the arrow drawn as an icon. */
  showText?: boolean;
  className?: string;
};

/** Skill level in five 16×4 pips: filled to the level, outlined to the target, quiet beyond (§4.15). */
export function LevelPips({ level, target, max = 5, showText = false, className }: LevelPipsProps) {
  const name = `Level ${level} of ${max}${target !== undefined ? `, target ${target}` : ""}`;
  return (
    <span role="img" aria-label={name} className={cx("inline-flex shrink-0 items-center gap-2", className)}>
      <span className="flex gap-0.5 forced-color-adjust-none">
        {Array.from({ length: max }, (_, i) => (
          <span
            key={i}
            className={cx(
              "h-1 w-4 rounded-xs",
              i < level
                ? "bg-fg-2"
                : target !== undefined && i < target
                  ? "inset-ring-1 inset-ring-fg-3"
                  : "bg-line-strong",
            )}
          />
        ))}
      </span>
      {showText && (
        <span aria-hidden className="flex items-center gap-0.5 text-meta text-fg-3 tabular">
          {level}
          {target !== undefined && target !== level && (
            <>
              <Icon icon={ArrowRight} size={12} />
              {target}
            </>
          )}
        </span>
      )}
    </span>
  );
}
