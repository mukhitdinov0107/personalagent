"use client";

import { useState } from "react";
import { ArrowRight, Check, Ellipsis, ExternalLink, PenLine, Play, Plus, Trash, Undo2, X } from "lucide-react";
import { Button, IconButton, buttonClass } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import type { Project, Resource, Skill } from "@/lib/types";
import { deleteRecord, moveResource } from "./actions";
import { RESOURCE_STATUS, RESOURCE_STATUS_LABEL, domainOf, kindLabel, type ResourceStatus } from "./learning";

/*
 * Library (§5.8): Segmented status tabs, then rows with the kind as a word, the title, and the
 * domain, skill and project as separate quiet items. One verb per status is visible (Start, Done,
 * Back to queue) beside Open; ⋯ holds the rest, Edit and Delete. Notes open on expand.
 */

const VERB: Record<ResourceStatus, { to: ResourceStatus; label: string; icon: typeof Play }> = {
  queued: { to: "active", label: "Start", icon: Play },
  active: { to: "done", label: "Done", icon: Check },
  done: { to: "queued", label: "Back to queue", icon: Undo2 },
  dropped: { to: "queued", label: "Back to queue", icon: Undo2 },
};

export function Library({
  resources,
  skills,
  projects,
  onEdit,
  onNew,
  className,
}: {
  resources: Resource[];
  skills: Skill[];
  projects: Project[];
  onEdit: (r: Resource) => void;
  onNew: () => void;
  className?: string;
}) {
  const count = (s: ResourceStatus) => resources.filter((r) => r.status === s).length;
  const [tab, setTab] = useState<ResourceStatus>(() => (count("active") || !count("queued") ? "active" : "queued"));
  const shown = resources.filter((r) => r.status === tab);
  const skillName = new Map(skills.map((s) => [s.id, s.name]));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));

  return (
    <section aria-labelledby="library-title" className={cx("min-w-0", className)}>
      <div className="mb-3 flex min-h-6 flex-wrap items-center gap-x-4 gap-y-3 md:h-6">
        <h2 id="library-title" className="text-heading text-fg">
          Library
        </h2>
        {resources.length > 0 && (
          <Segmented
            label="Library status"
            size="sm"
            value={tab}
            onChange={setTab}
            options={RESOURCE_STATUS.map((s) => ({ value: s, label: RESOURCE_STATUS_LABEL[s], count: count(s) }))}
            className="-my-0.5 ml-auto max-md:my-0 max-md:ml-0"
          />
        )}
      </div>
      {resources.length === 0 ? (
        <EmptyState
          size="section"
          title="No resources yet. Add the docs, books and courses you're working through."
          action={
            <Button variant="ghost" size="sm" onClick={onNew}>
              Add resource
            </Button>
          }
        />
      ) : (
        <>
          {shown.length === 0 ? (
            <EmptyState
              size="section"
              title={
                tab === "active"
                  ? "Nothing in progress. Start something from the queue."
                  : tab === "queued"
                    ? "The queue is empty."
                    : tab === "done"
                      ? "Nothing finished yet."
                      : "Nothing dropped."
              }
            />
          ) : (
            <ul aria-label={`${RESOURCE_STATUS_LABEL[tab]} resources`}>
              {shown.map((r) => (
                <ResourceRow
                  key={r.id}
                  resource={r}
                  skill={r.skill_id ? skillName.get(r.skill_id) : undefined}
                  project={r.project_id ? projectName.get(r.project_id) : undefined}
                  onEdit={() => onEdit(r)}
                />
              ))}
            </ul>
          )}
          <Button variant="ghost" size="sm" icon={Plus} onClick={onNew} className="mt-1 -ml-2.5">
            Add resource
          </Button>
        </>
      )}
    </section>
  );
}

function ResourceRow({ resource: r, skill, project, onEdit }: { resource: Resource; skill?: string; project?: string; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  const status = r.status as ResourceStatus;
  const verb = VERB[status] ?? VERB.queued;
  const domain = domainOf(r.url);
  const facts = [domain, skill, project].filter(Boolean) as string[];

  return (
    <li className="-mx-3 grid grid-cols-[48px_minmax(0,1fr)_auto] items-start gap-x-3 px-3 py-2 max-md:grid-cols-[minmax(0,1fr)_auto]">
      <span className="pt-0.5 text-meta text-fg-3 max-md:hidden">{kindLabel(r.kind)}</span>
      <div className="min-w-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="block max-w-full truncate rounded-sm text-left text-body font-medium text-fg focus-ring max-md:whitespace-normal max-md:text-touch"
        >
          {r.title}
        </button>
        <p className={cx("mt-0.5 flex min-w-0 flex-wrap gap-x-3 text-meta text-fg-3", !facts.length && "md:hidden")}>
          <span className="md:hidden">{kindLabel(r.kind)}</span>
          {facts.map((f) => (
            <span key={f} className="min-w-0 truncate">
              {f}
            </span>
          ))}
        </p>
        {open && (
          <div className="mt-2">
            {r.notes ? (
              <p className="max-w-[68ch] whitespace-pre-wrap text-reading text-fg-2">{r.notes}</p>
            ) : (
              <p className="text-ui text-fg-3">No notes or takeaways yet.</p>
            )}
            <Button variant="ghost" size="sm" icon={PenLine} onClick={onEdit} className="mt-1 -ml-2.5">
              {r.notes ? "Edit notes" : "Add notes"}
            </Button>
          </div>
        )}
      </div>
      {/* Actions centered on the title line: 28px on the 20px line, 44px on the 22px phone line. */}
      <div className="-my-1 flex shrink-0 items-center gap-1 max-md:-my-2.75">
        {r.url && (
          <a
            href={r.url}
            target="_blank"
            rel="noreferrer"
            data-touch=""
            className={buttonClass({ variant: "ghost", size: "sm", className: "max-md:hidden" })}
          >
            <Icon icon={ExternalLink} size={14} />
            Open
          </a>
        )}
        <Button variant="ghost" size="sm" onClick={() => moveResource(r, verb.to)} className="max-md:hidden">
          {verb.label}
        </Button>
        <Menu
          label={`${r.title} actions`}
          placement="bottom-end"
          trigger={<IconButton icon={Ellipsis} label="Resource actions" />}
        >
          {r.url && (
            <MenuItem icon={ExternalLink} onSelect={() => window.open(r.url!, "_blank", "noopener")}>
              Open link
            </MenuItem>
          )}
          <MenuItem icon={verb.icon} onSelect={() => moveResource(r, verb.to)}>
            {verb.label}
          </MenuItem>
          {status === "active" && (
            <MenuItem icon={ArrowRight} onSelect={() => moveResource(r, "queued")}>
              Back to queue
            </MenuItem>
          )}
          {status !== "dropped" && (
            <MenuItem icon={X} onSelect={() => moveResource(r, "dropped")}>
              Drop
            </MenuItem>
          )}
          <MenuItem icon={PenLine} onSelect={onEdit}>
            Edit
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={Trash} destructive onSelect={() => deleteRecord("resources", r, r.title)}>
            Delete
          </MenuItem>
        </Menu>
      </div>
    </li>
  );
}
