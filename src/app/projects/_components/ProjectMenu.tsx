"use client";

import { Archive, MessageSquare, PenLine, Trash, Undo2 } from "lucide-react";
import { askAssistant, useAssistantOffline } from "@/components/assistant/store";
import { MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/Menu";
import type { Project } from "@/lib/types";
import { removeProject, setProjectStatus } from "./actions";
import { STATUS_LABEL, whatMattersAsk } from "./project";

/**
 * A project's ⋯ items (§5.5): Edit, What matters this week, Change status, Archive, Delete.
 * The workspace leaves out the ask (it has its own Ask ▾) and the status list (a property there).
 */
export function ProjectMenuItems({
  project,
  onEdit,
  onDeleted,
  editLabel = "Edit…",
  ask = true,
  statuses = true,
}: {
  project: Project;
  onEdit: () => void;
  onDeleted?: () => void;
  editLabel?: string;
  ask?: boolean;
  statuses?: boolean;
}) {
  const offline = useAssistantOffline();
  const archived = project.status === "archived";
  return (
    <>
      <MenuItem icon={PenLine} onSelect={onEdit}>
        {editLabel}
      </MenuItem>
      {ask && (
        <MenuItem
          icon={MessageSquare}
          data-ask=""
          disabled={offline}
          hint={offline ? "Offline" : undefined}
          onSelect={() => askAssistant(whatMattersAsk(project))}
        >
          What matters this week
        </MenuItem>
      )}
      {statuses && (
        <>
          <MenuSeparator />
          <MenuLabel>Status</MenuLabel>
          {(["active", "paused", "done"] as const).map((s) => (
            <MenuItem key={s} checked={project.status === s} onSelect={() => setProjectStatus(project, s)}>
              {/* The icon gutter (16px icon plus its 8px gap), so every label in the menu starts at one x. */}
              <span className="pl-6">{STATUS_LABEL[s]}</span>
            </MenuItem>
          ))}
        </>
      )}
      <MenuSeparator />
      {archived ? (
        <MenuItem icon={Undo2} onSelect={() => setProjectStatus(project, "active")}>
          Restore
        </MenuItem>
      ) : (
        <MenuItem icon={Archive} onSelect={() => setProjectStatus(project, "archived")}>
          Archive
        </MenuItem>
      )}
      <MenuItem
        icon={Trash}
        destructive
        onSelect={() => {
          removeProject(project);
          onDeleted?.();
        }}
      >
        Delete
      </MenuItem>
    </>
  );
}
