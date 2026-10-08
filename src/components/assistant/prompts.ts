/*
 * Assistant prompts that more than one surface sends, kept in a module with no imports: the
 * command palette builds its Ask list from them at load time, and it sits in an import cycle with
 * signalActions (through the task actions), where a constant defined there may not exist yet.
 */

/**
 * The workout gap's prompt (docs/DESIGN.md §4.19), one copy for every surface that offers it:
 * Worth a look on Today, the Fitness status line and Ask menu, the Inbox's fitness nudge and the
 * palette's "Find a 45-min workout slot". A chat run, so the slot is added as a task or a block
 * they see, never by rewriting today's plan.
 */
export const FIND_WORKOUT_SLOT = {
  label: "Find a slot",
  message: "Find a 45-minute slot for a workout in the next two days, and add it to my plan.",
  mode: "chat",
} as const;
