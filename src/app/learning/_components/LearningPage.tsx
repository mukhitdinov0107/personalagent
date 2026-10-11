"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, ChevronDown, FolderKanban, GraduationCap, MessageSquare } from "lucide-react";
import { AskButton } from "@/components/assistant/AskButton";
import { askAssistant, useAssistantOffline } from "@/components/assistant/store";
import { EntityForm } from "@/components/EntityForm";
import { usePageCommands } from "@/components/shell/CommandPalette";
import { Button, SplitButton } from "@/components/ui/Button";
import { AreaDot, Icon } from "@/components/ui/glyphs";
import { MenuItem } from "@/components/ui/Menu";
import { HeaderBar, Readout } from "@/components/ui/PageHeader";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx, focusRing } from "@/components/ui/utils";
import { useData } from "@/lib/client";
import { useShortcut } from "@/lib/keys";
import type { Goal, Project, Resource, ScoredTask, Skill, Task } from "@/lib/types";
import { AskMenu } from "@/components/assistant/AskMenu";
import { NewParam } from "@/components/shell/NewParam";
import { Balance } from "./Balance";
import { BuildBlock } from "./BuildBlock";
import { Library } from "./Library";
import {
  LEARNING_URL,
  TURN_INTO_BUILD,
  learningProjectFields,
  resourceFields,
  skillFields,
  type LearningData,
} from "./learning";
import { Skills } from "./Skills";

/*
 * /learning (docs/DESIGN.md §5.8). Board template: building against logged time, one build block
 * per active learning project, then Skills (5/12) and Library (7/12), top-aligned.
 */

type Form =
  | { kind: "skill"; initial: Partial<Skill> }
  | { kind: "resource"; initial: Partial<Resource> }
  | { kind: "project" }
  | null;

export function LearningPage() {
  const { data, error, reload } = useData<LearningData>(LEARNING_URL);
  // The ranking engine's order, so each build block's next task is the one /projects and Today's
  // Up next offer. Unranked tasks (done, cancelled) keep the server's order after them.
  const ranked = useData<ScoredTask[]>("/api/tasks/ranked");
  const allProjects = useData<Project[]>("/api/data/projects").data;
  const goals = useData<Goal[]>("/api/data/goals").data;
  const offline = useAssistantOffline();
  const [form, setForm] = useState<Form>(null);
  const [pausedOpen, setPausedOpen] = useState(false);

  const newSkill = () => setForm({ kind: "skill", initial: { level: 0, target_level: 3 } });
  const newResource = () => setForm({ kind: "resource", initial: { kind: "article", status: "queued" } });
  const newProject = () => setForm({ kind: "project" });

  useShortcut("page", "n", newResource, { label: "New resource" });
  usePageCommands([
    { id: "create:skill", group: "Create", label: "New skill", icon: GraduationCap, run: newSkill },
    { id: "create:resource", group: "Create", label: "New resource", icon: BookOpen, kbd: "n", run: newResource },
    { id: "create:learning-project", group: "Create", label: "New learning project", icon: FolderKanban, run: newProject },
    {
      id: "ask:learning-build",
      group: "Ask the assistant",
      label: TURN_INTO_BUILD.label,
      icon: MessageSquare,
      disabled: offline,
      run: () => askAssistant(TURN_INTO_BUILD),
    },
  ]);

  const rank = useMemo(() => new Map((ranked.data ?? []).map((t, i) => [t.id, i])), [ranked.data]);
  const tasksOf = (projectId: number): Task[] =>
    (data?.tasks ?? [])
      .filter((t) => t.project_id === projectId)
      .sort((a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER));
  // Build blocks wait for the ranking (or its failure), so the next task and F never switch under them.
  const ready = Boolean(data && (ranked.data || ranked.error));

  const active = data?.projects.filter((p) => p.status === "active") ?? [];
  const paused = data?.projects.filter((p) => p.status === "paused") ?? [];
  const openResources = data?.resources.filter((r) => r.status === "active" || r.status === "queued").length ?? 0;

  let body;
  if (error && !data) body = <ErrorRow message="Couldn't load learning." detail={error} onRetry={() => void reload()} />;
  else if (!data || !ready) body = <LearningSkeleton />;
  else
    body = (
      <>
        <Balance balance={data.balance} />

        <div className="mt-10 flex flex-col gap-10 max-md:mt-8 max-md:gap-8">
          {active.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title="No learning project yet."
              body="Turn a course or tutorial into something you build, and its tasks show here."
              action={
                <>
                  <AskButton ask={TURN_INTO_BUILD}>Turn learning into a build</AskButton>
                  <Button onClick={newProject}>New learning project</Button>
                </>
              }
              className="pt-0"
            />
          ) : (
            active.map((p, i) => (
              <BuildBlock key={p.id} project={p} tasks={tasksOf(p.id)} shortcuts={i === 0} />
            ))
          )}
        </div>

        {paused.length > 0 && (
          <div className="mt-6">
            <button
              type="button"
              aria-expanded={pausedOpen}
              onClick={() => setPausedOpen((o) => !o)}
              className={cx("flex h-8 items-center gap-1.5 rounded-sm text-ui text-fg-2 hover:text-fg max-md:h-11", focusRing)}
            >
              Paused build projects
              <span className="text-fg-3 tabular">{paused.length}</span>
              <Icon icon={ChevronDown} size={12} className={cx("text-fg-3 transition-[rotate] duration-150", !pausedOpen && "-rotate-90")} />
            </button>
            {pausedOpen && (
              <ul className="mt-1">
                {paused.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/projects/${p.id}`}
                      className={cx("flex h-8 items-center gap-2 rounded-sm text-body text-fg-2 hover:text-fg hover:underline max-md:h-11", focusRing)}
                    >
                      <AreaDot area="violet" />
                      {p.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="mt-10 grid grid-cols-1 items-start gap-y-8 max-md:mt-8 @min-[880px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] @min-[880px]:gap-x-10">
          <Skills
            skills={data.skills}
            onEdit={(s) => setForm({ kind: "skill", initial: s })}
            onNew={newSkill}
          />
          <Library
            resources={data.resources}
            skills={data.skills}
            projects={allProjects ?? data.projects}
            onEdit={(r) => setForm({ kind: "resource", initial: r })}
            onNew={newResource}
          />
        </div>
      </>
    );

  return (
    <>
      {/* Phones reach New skill, New resource, New learning project and the Ask prompt through the top bar's ⋯ (page commands). */}
      <HeaderBar
        title="Learning"
        phoneActions={false}
        readouts={
          data && (
            <>
              <Readout value={active.length} label={active.length === 1 ? "active build" : "active builds"} />
              <Readout value={data.skills.length} label={data.skills.length === 1 ? "skill" : "skills"} />
              <Readout value={openResources} label={openResources === 1 ? "resource" : "resources"} />
            </>
          )
        }
        actions={
          <>
            <AskMenu prompts={[TURN_INTO_BUILD]} className="max-md:hidden" />
            {/* §5.8: the primary is "New resource" (N); the chevron holds the other two creates. */}
            <SplitButton
              variant="primary"
              kbd="n"
              onClick={newResource}
              menuLabel="More to create"
              menu={
                <>
                  <MenuItem icon={GraduationCap} onSelect={newSkill}>
                    New skill
                  </MenuItem>
                  <MenuItem icon={FolderKanban} onSelect={newProject}>
                    New learning project
                  </MenuItem>
                </>
              }
            >
              New resource
            </SplitButton>
          </>
        }
      />

      <div className="@container mx-auto max-w-300 px-8 pt-6 pb-16 max-lg:px-6 max-md:px-4">{body}</div>

      {form?.kind === "skill" && data && (
        <EntityForm
          table="skills"
          title={form.initial.id ? "Edit skill" : "New skill"}
          fields={skillFields(data.projects)}
          initial={form.initial}
          onClose={() => setForm(null)}
        />
      )}
      {form?.kind === "resource" && data && (
        <EntityForm
          table="resources"
          title={form.initial.id ? "Edit resource" : "New resource"}
          fields={resourceFields(data.skills, allProjects ?? data.projects)}
          initial={form.initial}
          onClose={() => setForm(null)}
        />
      )}
      {form?.kind === "project" && (
        <EntityForm
          table="projects"
          title="New learning project"
          fields={learningProjectFields(goals ?? [])}
          initial={{ kind: "learning", status: "active", priority: 2 }}
          onClose={() => setForm(null)}
        />
      )}
      <NewParam
        onNew={(kind) => {
          if (kind === "skill") newSkill();
          else if (kind === "resource") newResource();
          else if (kind === "project" || kind === "learning-project") newProject();
        }}
      />
    </>
  );
}

function LearningSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="h-6 w-32" />
      <Skeleton className="mt-3 h-5 w-full" />
      <Skeleton className="mt-10 h-6 w-48" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="mt-2 h-11 w-full" />
      ))}
      <div className="mt-10 grid grid-cols-1 gap-8 @min-[880px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] @min-[880px]:gap-x-10">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
    </div>
  );
}
