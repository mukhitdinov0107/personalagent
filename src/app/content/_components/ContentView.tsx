"use client";

import { useMemo, useState } from "react";
import { CalendarClock, ChevronDown, Clapperboard, MessageSquare } from "lucide-react";
import { askAssistant } from "@/components/assistant/store";
import { EntityForm } from "@/components/EntityForm";
import { usePageCommands, type PaletteCommand } from "@/components/shell/CommandPalette";
import { NewParam } from "@/components/shell/NewParam";
import { useTaskLookups } from "@/components/task/options";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { HeaderBar, Readout, SubBar } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { ErrorRow } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useData } from "@/lib/client";
import { useShortcut } from "@/lib/keys";
import type { ContentItem } from "@/lib/types";
import { AskMenu } from "@/components/assistant/AskMenu";
import { CANVAS_BODY, LIST_BODY } from "@/app/projects/_components/layout";
import { usePhone } from "@/lib/usePhone";
import { useQueryParam, useQueryString } from "@/lib/queryParam";
import { BoardSkeleton, ContentBoard, filterItems } from "./ContentBoard";
import { contentFields, IDEAS_ASK, ITEMS_URL, platformLabel, PLATFORMS, WEEK_ASK } from "./content";
import { PublishedView } from "./PublishedView";
import { ScheduleView } from "./ScheduleView";

/*
 * /content (§5.9): keep the content machine moving, hit publish dates, capture ideas fast and learn
 * what performs. Board (canvas), Schedule (a month by publish date) and Published (list width).
 */

const VIEWS = ["board", "schedule", "published"] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABEL: Record<View, string> = { board: "Board", schedule: "Schedule", published: "Published" };

export function ContentView() {
  const { data, error, reload } = useData<ContentItem[]>(ITEMS_URL);
  const lookups = useTaskLookups();
  const phone = usePhone();
  const [view, setView] = useQueryParam<View>("view", VIEWS, "board");
  const [platform, setPlatform] = useQueryString("platform");
  const [projectParam, setProject] = useQueryString("project");
  const projectId = projectParam && Number.isFinite(Number(projectParam)) ? Number(projectParam) : null;
  // The New idea form while open (null when closed), with the title it opens with: the palette's
  // second echo row lands here as ?new=idea&title=…, so the typed text is never typed twice.
  const [draft, setDraft] = useState<{ title: string } | null>(null);
  const newIdea = () => setDraft({ title: "" });

  useShortcut("page", "n", newIdea, { label: "New idea" });
  const commands = useMemo<PaletteCommand[]>(
    () => [
      { id: "create:idea", group: "Create", label: "New idea", icon: Clapperboard, kbd: "n", run: () => setDraft({ title: "" }) },
      {
        id: "content-ask-ideas",
        group: "Ask the assistant",
        label: IDEAS_ASK.label,
        icon: MessageSquare,
        ask: true,
        run: () => askAssistant(IDEAS_ASK),
      },
      {
        id: "content-ask-week",
        group: "Ask the assistant",
        label: WEEK_ASK.label,
        icon: CalendarClock,
        ask: true,
        run: () => askAssistant(WEEK_ASK),
      },
      // The views as checked items in ⌘K and the phone's ⋯ (beside the in-page Board ▾ menu).
      ...VIEWS.map((v) => ({ id: `content-view-${v}`, group: "View" as const, label: VIEW_LABEL[v], checked: v === view, run: () => setView(v) })),
    ],
    [view, setView],
  );
  usePageCommands(commands);

  const items = data ? filterItems(data, { platform, projectId }) : null;
  const published = items?.filter((i) => i.status === "published") ?? [];
  const views = published.reduce((sum, i) => sum + (i.views ?? 0), 0);

  // Filters offer what the pipeline holds: its platforms, and projects that have pieces (or are content projects).
  const platforms = PLATFORMS.filter((p) => data?.some((i) => i.platform === p) || p === platform);
  const projects = lookups.projects.filter(
    (p) => p.kind === "content" || data?.some((i) => i.project_id === p.id) || p.id === projectId,
  );

  // The Published view's KPIs say the same two facts, right below (law 5).
  const readouts = items && view !== "published" ? (
    <>
      <Readout value={published.length} label="published" />
      <Readout value={views.toLocaleString("en-US")} label={views === 1 ? "view" : "views"} />
    </>
  ) : undefined;

  return (
    <>
      <HeaderBar
        title="Content"
        readouts={readouts}
        // On phones the top bar's ⋯ has New idea and the asks (page commands); the bar folds away.
        phoneActions={false}
        actions={
          <>
            <AskMenu
              prompts={[
                { ...IDEAS_ASK, icon: MessageSquare },
                { ...WEEK_ASK, icon: CalendarClock },
              ]}
            />
            <Button variant="primary" kbd="n" onClick={newIdea}>
              New idea
            </Button>
          </>
        }
      />
      {/* Phones skip the bar: the view joins the filters in one row, so the stage switcher is the
          page's only segmented track. */}
      <SubBar
        className="max-md:hidden"
        end={
          phone ? undefined : (
            <Filters
              platforms={platforms}
              projects={projects}
              platform={platform}
              projectId={projectId}
              onPlatform={setPlatform}
              onProject={setProject}
            />
          )
        }
      >
        <Segmented
          label="View"
          value={view}
          onChange={setView}
          options={VIEWS.map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
        />
      </SubBar>

      <div className={view === "published" ? LIST_BODY : CANVAS_BODY}>
        <Filters
          className="mb-4 -ml-2.5 md:hidden"
          view={view}
          onView={setView}
          platforms={platforms}
          projects={projects}
          platform={platform}
          projectId={projectId}
          onPlatform={setPlatform}
          onProject={setProject}
        />
        {error && !data ? (
          <ErrorRow message="Couldn't load content." detail={error} onRetry={() => void reload()} />
        ) : view === "board" ? (
          <ContentBoard
            platform={platform}
            projectId={projectId}
            onAllPublished={() => setView("published")}
            onAllPlatforms={() => setPlatform(null)}
          />
        ) : !items ? (
          <BoardSkeleton />
        ) : view === "schedule" ? (
          <ScheduleView items={items} />
        ) : (
          <PublishedView items={items} />
        )}
      </div>

      {draft && (
        <EntityForm
          table="content_items"
          title="New idea"
          fields={contentFields(lookups.projects)}
          initial={{
            status: "idea",
            ...(projectId ? { project_id: projectId } : {}),
            ...(platform ? { platform } : {}),
          }}
          draft={draft.title ? { title: draft.title } : undefined}
          onClose={() => setDraft(null)}
        />
      )}
      {/* Opens the form from ?new=idea (the palette's Create items), then drops new and title. */}
      <NewParam
        onNew={(kind, params) => {
          if (kind === "idea") setDraft({ title: params.get("title")?.trim() ?? "" });
        }}
      />
    </>
  );
}

/**
 * Platform ▾ and Project ▾ (§5.9): quiet menus whose label is the current choice. An active filter
 * names its property ("Platform X"), so a one-letter value never reads as a close button. On
 * phones the view (Board ▾) leads the row.
 */
function Filters({
  view,
  onView,
  platforms,
  projects,
  platform,
  projectId,
  onPlatform,
  onProject,
  className,
}: {
  view?: View;
  onView?: (v: View) => void;
  platforms: string[];
  projects: readonly { id: number; name: string }[];
  platform: string | null;
  projectId: number | null;
  onPlatform: (p: string | null) => void;
  onProject: (id: string | null) => void;
  className?: string;
}) {
  const projectName = projectId ? projects.find((p) => p.id === projectId)?.name : null;
  const trigger = (label: string, value: string | null, all: string) => (
    <Button variant="ghost" size="sm" aria-label={`${label}: ${value ?? all}`}>
      <span className="max-w-40 truncate">
        {value ? (
          <>
            <span className="text-fg-3">{label}</span> {value}
          </>
        ) : (
          all
        )}
      </span>
      <Icon icon={ChevronDown} size={12} className="-mr-0.5 text-fg-3" />
    </Button>
  );
  return (
    <div className={cx("flex flex-wrap items-center gap-x-1 max-md:gap-x-4", className)}>
      {view && onView && (
        <Menu
          label="View"
          trigger={
            <Button variant="ghost" size="sm" aria-label={`View: ${VIEW_LABEL[view]}`}>
              {VIEW_LABEL[view]}
              <Icon icon={ChevronDown} size={12} className="-mr-0.5 text-fg-3" />
            </Button>
          }
        >
          {VIEWS.map((v) => (
            <MenuItem key={v} checked={view === v} onSelect={() => onView(v)}>
              {VIEW_LABEL[v]}
            </MenuItem>
          ))}
        </Menu>
      )}
      <Menu label="Platform" placement="bottom-end" trigger={trigger("Platform", platformLabel(platform), "All platforms")}>
        <MenuItem checked={!platform} onSelect={() => onPlatform(null)}>
          All platforms
        </MenuItem>
        {platforms.map((p) => (
          <MenuItem key={p} checked={platform === p} onSelect={() => onPlatform(p)}>
            {platformLabel(p)}
          </MenuItem>
        ))}
      </Menu>
      <Menu label="Project" placement="bottom-end" trigger={trigger("Project", projectName ?? null, "All projects")}>
        <MenuItem checked={!projectId} onSelect={() => onProject(null)}>
          All projects
        </MenuItem>
        {projects.map((p) => (
          <MenuItem key={p.id} checked={projectId === p.id} onSelect={() => onProject(String(p.id))}>
            {p.name}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}

