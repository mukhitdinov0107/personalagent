"use client";

import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Icon } from "@/components/ui/glyphs";
import { Kbd } from "@/components/ui/Kbd";
import { cx } from "@/components/ui/utils";
import type { Task } from "@/lib/types";
import { taskActions } from "./actions";
import { usePanel } from "./bridge";
import { CaptureInput, ParseReadout, useCapture } from "./CaptureInput";
import { useTaskLookups } from "./options";
import { openTaskComposer } from "./TaskComposer";

export type AddTaskRowProps = {
  /** Context the new task gets (project_id, goal_id, course_id, category), as the old TaskEditor took it. */
  defaults?: Partial<Task>;
  placeholder?: string;
  /** Match the rows below it. Defaults to compact. */
  density?: "compact" | "comfortable";
  className?: string;
  /** Text already in the field (dev specimens). */
  initialText?: string;
  /** Receives the parsed task instead of creating it (dev specimens). */
  onCreate?: (task: Partial<Task> & { title: string }) => void;
};

/**
 * The inline "Add task" row (§3.5, §5.2): the capture parser inline, ↵ creates (optimistic, toast
 * with Open and Undo), ⇧↵ opens the full composer with the text and context, Esc clears.
 */
export function AddTaskRow({
  defaults,
  placeholder = "Add task",
  density = "compact",
  className,
  initialText = "",
  onCreate,
}: AddTaskRowProps) {
  const lookups = useTaskLookups();
  const panel = usePanel();
  const capture = useCapture(lookups, initialText);
  const { text, result } = capture;
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const create = () => {
    const title = result.title.trim();
    if (!title) return;
    const task = { ...defaults, ...result.fields, title };
    if (onCreate) onCreate(task);
    else void taskActions.create(task, { onOpen: (id) => panel.open("task", id), lookups });
    capture.reset();
  };

  return (
    <div className={className}>
      <label
        className={cx(
          "grid h-9 cursor-text grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-md",
          density === "compact" ? "-mx-3 px-3" : "-mx-2 px-2",
          "hover:bg-[var(--plane-hover,var(--hover))] max-md:-mx-3 max-md:h-13 max-md:px-3",
          // The field inside is bare, so the row wears the inset ring while it has keyboard focus.
          "has-[input:focus-visible]:outline-solid has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-accent",
        )}
      >
        <span className="flex justify-center text-fg-3">
          <Icon icon={Plus} />
        </span>
        <CaptureInput
          ref={inputRef}
          aria-label="Add task"
          value={text}
          onValueChange={capture.setText}
          tokens={result.tokens}
          onUnparse={capture.unparse}
          placeholder={focused ? "e.g. “Email TA tomorrow #CSC263 15m p2”" : placeholder}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (e.shiftKey) {
                openTaskComposer({ text, defaults });
                capture.reset();
              } else create();
            } else if (e.key === "Escape" && text) {
              e.preventDefault();
              e.stopPropagation();
              capture.reset();
            }
          }}
          textClassName="h-9 text-body text-fg max-md:h-13 max-md:text-input-touch"
        />
        <span className={cx("flex items-center gap-1.5 text-caption text-fg-3 max-md:hidden", !text.trim() && "invisible")} aria-hidden>
          <Kbd combo="enter" />
        </span>
      </label>
      <ParseReadout tokens={result.tokens} lookups={lookups} className="pl-8" />
    </div>
  );
}
