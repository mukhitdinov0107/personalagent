// Page body widths (§2.11), shared by server page wrappers and client views; no "use client", so a
// server component reads the real strings.

/** List template: max 1280px, centered, inside the page gutters, 24px under the header. */
export const LIST_BODY = "mx-auto w-full max-w-320 px-8 pt-6 pb-16 max-lg:px-6 max-md:px-4 max-md:pt-4";

/** Canvas template: full bleed inside the pane gutters. */
export const CANVAS_BODY = "w-full px-8 pt-6 pb-16 max-lg:px-6 max-md:px-4 max-md:pt-4";

/**
 * A dense row's ⋯ (readings, decisions, published pieces): shown on hover, on focus within the row
 * and while its menu is open, so a table isn't a column of identical dots; always shown on phones.
 * The row carries `group/row`.
 */
export const ROW_ACTIONS =
  "inline-flex transition-opacity duration-150 md:opacity-0 md:group-hover/row:opacity-100 md:group-focus-within/row:opacity-100 md:has-[[aria-expanded=true]]:opacity-100";
