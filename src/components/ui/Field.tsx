"use client";

import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentPropsWithRef,
  type ReactNode,
} from "react";
import { ChevronDown, CircleAlert } from "lucide-react";
import { Icon } from "./glyphs";
import { cx, focusRing, useMergedRef } from "./utils";

type FieldContextValue = { id: string; describedBy?: string; invalid: boolean };
const FieldContext = createContext<FieldContextValue | null>(null);

type ControlProps = {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling";
};

/** Merges the enclosing Field's id, description and invalid state into a control's props. */
export function useFieldControl<P extends ControlProps>(props: P): P {
  const field = useContext(FieldContext);
  if (!field) return props;
  const describedBy = [field.describedBy, props["aria-describedby"]].filter(Boolean).join(" ") || undefined;
  return {
    ...props,
    id: props.id ?? field.id,
    "aria-describedby": describedBy,
    "aria-invalid": props["aria-invalid"] ?? (field.invalid || undefined),
  };
}

/** An inline error line under a control: 14px CircleAlert and the message in --bad. */
export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1 flex items-start gap-1 text-meta text-bad">
      <Icon icon={CircleAlert} size={14} className="mt-px" />
      {children}
    </p>
  );
}

export type FieldProps = {
  label: string;
  hint?: ReactNode;
  /** Shown beside the field that caused it, replacing the hint. */
  error?: ReactNode;
  /** Id for the control; generated when omitted. */
  id?: string;
  children: ReactNode;
  className?: string;
};

/** Label, control, then a hint or an error, wired with htmlFor, id and aria-describedby (§4.2). */
export function Field({ label, hint, error, id, children, className }: FieldProps) {
  const auto = useId();
  const controlId = id ?? auto;
  const noteId = `${controlId}-note`;
  const note = error ?? hint;
  return (
    <div className={cx("flex min-w-0 flex-col", className)}>
      <label htmlFor={controlId} className="mb-1.5 text-meta font-medium text-fg-2">
        {label}
      </label>
      <FieldContext.Provider value={{ id: controlId, describedBy: note ? noteId : undefined, invalid: Boolean(error) }}>
        {children}
      </FieldContext.Provider>
      {error ? (
        <FieldError id={noteId}>{error}</FieldError>
      ) : (
        hint && (
          <p id={noteId} className="mt-1 text-meta text-fg-3">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

// An invalid control (aria-invalid, set by Field's error or by the page) keeps a --bad edge, so
// the field itself shows the error and not only the message under it. The edge is an inset ring (a
// box-shadow), which forced colors drop: there a 1px outline draws it instead.
const CONTROL = cx(
  "w-full min-w-0 rounded-md bg-field px-2.5 text-body text-fg inset-ring-1 inset-ring-edge",
  "forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-solid",
  "placeholder:text-fg-3 hover:inset-ring-fg-3 disabled:pointer-events-none disabled:opacity-45 max-md:text-input-touch",
  "aria-[invalid=true]:inset-ring-bad aria-[invalid=true]:hover:inset-ring-bad",
  focusRing,
);

/** Input classes, for controls that wrap their own <input> (DateInput). */
export const inputClass = cx(CONTROL, "h-8 max-md:h-11");

export type InputProps = ComponentPropsWithRef<"input"> & {
  /** A glyph inside the field's left padding (a 16px Search icon), in --fg-3. Decorative. */
  leading?: ReactNode;
  /** A control inside the field's right edge (a clear IconButton). */
  trailing?: ReactNode;
  /** Classes for the wrapper when leading or trailing is set (its width, margins). */
  wrapperClassName?: string;
};

/**
 * A text field (§4.2). With `leading` or `trailing` it renders in a relative wrapper: the glyph sits
 * at 10px inside the left edge (text starts at 32px) and the control inside the right edge.
 */
export function Input({ className, leading, trailing, wrapperClassName, ...props }: InputProps) {
  const control = useFieldControl(props);
  if (!leading && !trailing) return <input {...control} className={cx(inputClass, className)} />;
  return (
    <span className={cx("relative flex min-w-0 items-center", wrapperClassName)}>
      {leading && (
        <span aria-hidden className="pointer-events-none absolute left-2.5 flex items-center text-fg-3">
          {leading}
        </span>
      )}
      <input {...control} className={cx(inputClass, Boolean(leading) && "pl-8", Boolean(trailing) && "pr-8 max-md:pr-11", className)} />
      {trailing && <span className="absolute right-0.5 flex items-center max-md:right-0">{trailing}</span>}
    </span>
  );
}

const fieldSizing = () => typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

export type TextareaProps = ComponentPropsWithRef<"textarea"> & {
  /** "reading" sets long-form text in text-reading (16px on phones too), for notes and memories. */
  size?: "body" | "reading";
};

/** Grows with its content from 3 to 12 lines (field-sizing, with a script fallback). */
export function Textarea({ className, ref, onInput, size = "body", ...props }: TextareaProps) {
  const own = useRef<HTMLTextAreaElement>(null);
  const merged = useMergedRef(own, ref);
  const grow = () => {
    const el = own.current;
    if (!el || fieldSizing()) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(grow, [props.value]);
  return (
    <textarea
      {...useFieldControl(props)}
      ref={merged}
      onInput={(e) => {
        onInput?.(e);
        grow();
      }}
      className={cx(
        CONTROL,
        "block resize-none py-2 field-sizing-content min-h-[calc(3lh+16px)] max-h-[calc(12lh+16px)]",
        size === "reading" && "text-reading",
        className,
      )}
    />
  );
}

/**
 * A native select, styled as an input. Only inside Dialog and EntityForm (§4.2), with human
 * labels for every option ("In progress", never in_progress).
 */
export function NativeSelect({ className, children, ...props }: ComponentPropsWithRef<"select">) {
  return (
    <span className={cx("relative flex min-w-0", className)}>
      <select {...useFieldControl(props)} className={cx(inputClass, "appearance-none pr-7")}>
        {children}
      </select>
      <Icon
        icon={ChevronDown}
        size={14}
        className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-fg-3"
      />
    </span>
  );
}
