"use client";

import { useId, type ReactNode } from "react";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { ChartSizeContext } from "./parts";
import { CHART_HEIGHT, type ChartSize } from "./scale";

export type ChartFrameProps = {
  title?: string;
  /**
   * The window the chart covers, e.g. "Last 8 weeks": right-aligned in --fg-3 like a SectionHeader's
   * action, so every section's window sits on the same edge.
   */
  window?: string;
  /** Right side of the title row, e.g. a range Segmented control. */
  actions?: ReactNode;
  /** A line under the chart in text-meta --fg-3, e.g. a "Show table" toggle. */
  footnote?: ReactNode;
  /** 160px (compact, three ticks) or 240px (featured, five ticks). Charts inside inherit it. */
  size?: ChartSize;
  /** Cache miss: a skeleton block at the chart's exact height. */
  loading?: boolean;
  /** Replaces the chart with an ErrorRow, e.g. "Couldn't load weigh-ins." */
  error?: string | null;
  onRetry?: () => void;
  /** Replaces the chart with one sentence and one action, with no axes drawn. */
  empty?: { message: string; action?: ReactNode } | false | null;
  /** Revalidating with old data on screen: the chart dims to 60% instead of flashing a skeleton. */
  stale?: boolean;
  className?: string;
  children?: ReactNode;
};

/**
 * The title row, fixed-height body and footnote around a chart. Loading, empty and error render at
 * exactly the chart's height, so nothing below moves when the data arrives.
 */
export function ChartFrame({
  title,
  window: windowLabel,
  actions,
  footnote,
  size = "compact",
  loading,
  error,
  onRetry,
  empty,
  stale,
  className,
  children,
}: ChartFrameProps) {
  const titleId = useId();
  const Wrapper = title ? "section" : "div";

  let body: ReactNode;
  if (error) {
    body = (
      <div className="flex h-full items-center">
        <ErrorRow message={error} onRetry={onRetry} />
      </div>
    );
  } else if (loading) {
    body = <Skeleton className="h-full w-full" />;
  } else if (empty) {
    body = (
      <div className="flex h-full items-center">
        <EmptyState size="section" title={empty.message} action={empty.action} />
      </div>
    );
  } else {
    body = <ChartSizeContext value={size}>{children}</ChartSizeContext>;
  }

  return (
    <Wrapper aria-labelledby={title ? titleId : undefined} className={className}>
      {(title || actions || windowLabel) && (
        <div className="mb-3 flex min-h-6 items-center gap-3">
          {title && (
            <h2 id={titleId} className="min-w-0 truncate text-heading text-fg">
              {title}
            </h2>
          )}
          {(windowLabel || actions) && (
            <div className="ml-auto flex shrink-0 items-center gap-3">
              {windowLabel && <span className="text-ui text-fg-3">{windowLabel}</span>}
              {actions && <div className="flex items-center gap-2">{actions}</div>}
            </div>
          )}
        </div>
      )}
      <div
        aria-busy={loading || undefined}
        className={cx("transition-opacity duration-150", stale && "opacity-60")}
        style={{ height: CHART_HEIGHT[size] }}
      >
        {body}
      </div>
      {footnote && <div className="mt-2 text-meta text-fg-3">{footnote}</div>}
    </Wrapper>
  );
}
