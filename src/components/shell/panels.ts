"use client";

import { createElement, type ComponentType } from "react";
import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/States";
import type { PanelKind } from "./Inspector";

/*
 * What each Inspector kind renders (§3.4). Panel modules default-export
 * `function XPanel({ id }: { id: number | null })` and render InspectorHeader plus InspectorBody
 * (and an optional InspectorFooter). Each loads on first open.
 */

export type PanelProps = { id: number | null };

/** The header row and three body lines at their final size while a panel's code loads. */
function PanelLoading() {
  return createElement(
    "div",
    { "aria-hidden": true, className: "flex flex-col" },
    createElement("div", { className: "flex h-12 items-center px-5" }, createElement(Skeleton, { className: "h-4 w-32" })),
    createElement(
      "div",
      { className: "flex flex-col gap-3 px-5 py-4" },
      createElement(Skeleton, { className: "h-6 w-3/4" }),
      createElement(Skeleton, { className: "h-4 w-1/2" }),
      createElement(Skeleton, { className: "h-4 w-2/3" }),
    ),
  );
}

const loading = () => createElement(PanelLoading);

export const PANELS: Record<PanelKind, ComponentType<PanelProps>> = {
  task: dynamic(() => import("@/components/task/TaskInspector"), { loading }),
  inbox: dynamic(() => import("./InboxPanel"), { loading }),
  assistant: dynamic(() => import("@/components/assistant/AssistantPanel"), { loading }),
  goal: dynamic(() => import("@/app/goals/_components/GoalPanel"), { loading }),
  course: dynamic(() => import("@/app/university/_components/CoursePanel"), { loading }),
  import: dynamic(() => import("@/app/university/_components/ImportPanel"), { loading }),
  memory: dynamic(() => import("@/app/memory/_components/MemoryPanel"), { loading }),
  content: dynamic(() => import("@/app/content/_components/ContentPanel"), { loading }),
  review: dynamic(() => import("@/app/analytics/_components/ReviewPanel"), { loading }),
};

