import type { CSSProperties, ReactNode } from "react";
import { CircleAlert, type LucideIcon } from "lucide-react";
import { Button } from "./Button";
import { Icon } from "./glyphs";
import { cx } from "./utils";

/**
 * A static block at the exact size of what will load (§4.14): no shimmer, no text. It fades in
 * after 150ms so fast loads never flash; the data layer holds it for at least 300ms.
 */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div
      aria-hidden
      style={style}
      className={cx("rounded-sm bg-sunk transition-opacity delay-150 duration-0 starting:opacity-0", className)}
    />
  );
}

export type EmptyStateProps = {
  /** 32px, --fg-4. Page empty states only. */
  icon?: LucideIcon;
  /** Page: the heading. Section: the one line ("Nothing due today."). */
  title: string;
  /** One sentence, max 360px. Page empty states only. */
  body?: string;
  /** Page: one secondary Button with a kbd. Section: one inline ghost sm Button. */
  action?: ReactNode;
  /** "page" sits 64px below the header; "section" is one line at the section's content edge. */
  size?: "page" | "section";
  /** Heading level of a page empty state: h1 when it is the page itself (error.tsx), else h2. */
  as?: "h1" | "h2";
  className?: string;
};

/** What to do when there is nothing here (§4.14). Left-aligned, no illustration. */
export function EmptyState({ icon, title, body, action, size = "page", as: Heading = "h2", className }: EmptyStateProps) {
  if (size === "section") {
    return (
      <div className={cx("flex min-h-9 items-center gap-3", className)}>
        <p className="text-ui text-fg-3">{title}</p>
        {action}
      </div>
    );
  }
  return (
    <div className={cx("pt-16", className)}>
      {icon && <Icon icon={icon} size={32} strokeWidth={1.25} className="mb-4 text-fg-4" />}
      <Heading className="text-heading text-fg">{title}</Heading>
      {body && <p className="mt-1 max-w-90 text-ui text-pretty text-fg-3">{body}</p>}
      {action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

/** A load failure in place of the content (§4.14): the header above stays usable. */
export function ErrorRow({
  message,
  detail,
  onRetry,
  className,
}: {
  /** What failed: "Couldn't load tasks." */
  message: string;
  /** The reason, in --fg-3 after the message. */
  detail?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div role="alert" className={cx("flex min-h-9 items-center gap-2", className)}>
      <p className="flex min-w-0 items-start gap-2 text-ui text-fg">
        <Icon icon={CircleAlert} className="mt-px shrink-0 text-bad" />
        <span>
          {message}
          {detail && <span className="text-fg-3"> {detail}</span>}
        </span>
      </p>
      {onRetry && (
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
