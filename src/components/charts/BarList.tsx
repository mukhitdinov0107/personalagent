import Link from "next/link";
import { cx, focusRing, hoverFill } from "@/components/ui/utils";
import { areaBar, type Area } from "@/lib/area";
import { formatNumber } from "./scale";

export type BarListItem = {
  /** Stable key; defaults to the label. */
  id?: string | number;
  label: string;
  value: number;
  /** Colors the bar by life area. Without it the bar is --chart-ink. */
  area?: Area;
  /** Makes the row a link. */
  href?: string;
};

export type BarListProps = {
  items: BarListItem[];
  /** Names the list for assistive tech, e.g. "Time by project". */
  label: string;
  format?: (v: number) => string;
  /** Printed after each value in --fg-3, e.g. "h". */
  unit?: string;
  className?: string;
};

/**
 * Horizontal bars in rows: label, a 6px bar scaled to the largest value, and a value column. Columns
 * line up across rows through a subgrid, so every bar shares one baseline and one scale.
 */
export function BarList({ items, label, format = formatNumber, unit, className }: BarListProps) {
  const max = Math.max(0, ...items.map((i) => i.value));
  return (
    <ul aria-label={label} className={cx("-mx-2 grid grid-cols-[fit-content(50%)_minmax(0,1fr)_auto] gap-x-3 gap-y-0.5", className)}>
      {items.map((item) => {
        const row = (
          <>
            <span className="truncate text-ui text-fg" title={item.label}>
              {item.label}
            </span>
            <span aria-hidden className="flex h-1.5 items-center">
              <span
                className={cx("h-full min-w-0.5 rounded-r-xs", item.area ? areaBar(item.area) : "bg-chart-ink")}
                style={{ width: max > 0 ? `${(Math.max(0, item.value) / max) * 100}%` : 0 }}
              />
            </span>
            <span className="text-right text-ui text-fg-2 tabular">
              {format(item.value)}
              {unit && <span className="text-fg-3">{` ${unit}`}</span>}
            </span>
          </>
        );
        // 32px rows; 44px touch targets on phones.
        const rowClass = "col-span-3 grid h-8 grid-cols-subgrid items-center rounded-md px-2 max-md:h-11";
        return (
          <li key={item.id ?? item.label} className="col-span-3 grid grid-cols-subgrid">
            {item.href ? (
              <Link href={item.href} className={cx(rowClass, focusRing, hoverFill, "transition-colors duration-150 hover:duration-0")}>
                {row}
              </Link>
            ) : (
              <div className={rowClass}>{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
