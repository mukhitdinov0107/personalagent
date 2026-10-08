"use client";

import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Clapperboard, Ellipsis, MessageSquare, Plus } from "lucide-react";
import { AskButton } from "@/components/assistant/AskButton";
import { usePanel } from "@/components/shell/Inspector";
import { Button, IconButton } from "@/components/ui/Button";
import { Icon, StagePie } from "@/components/ui/glyphs";
import { Menu } from "@/components/ui/Menu";
import { fadeClass, useScrollFade } from "@/components/ui/scrollFade";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx, focusRing } from "@/components/ui/utils";
import { EntityForm } from "@/components/EntityForm";
import { useTaskLookups } from "@/components/task/options";
import { useData, useNow } from "@/lib/client";
import { formatDay } from "@/lib/format";
import { useShortcut } from "@/lib/keys";
import type { ContentItem } from "@/lib/types";
import {
  BOARD_STAGES,
  contentFields,
  createItem,
  IDEAS_ASK,
  ITEMS_URL,
  moveItem,
  nextToPublish,
  platformLabel,
  riskOf,
  shortDate,
  stageIndex,
  stageLabel,
  STAGES,
  type Stage,
} from "./content";
import { ContentMenuItems } from "./ContentMenu";

/*
 * The content board (§5.9): five working columns from Idea to Scheduled, a Recently published rail,
 * and the Next to publish line above. Cards are the page's allowed raised objects. They move by drag
 * and drop, by [ and ] (announced), and by Move to in their ⋯. Phones get a stage switcher.
 * The project workspace's Content tab renders the same board filtered to its project.
 */

export type BoardFilter = { platform?: string | null; projectId?: number | null };

const RISK_TEXT = { bad: "text-bad", warn: "text-warn" } as const;
const CARD_RAISED = "[--plane-hover:var(--menu-selected)] [--ring-gap:var(--raised)]";

/** Pieces in a column: dated first (soonest first), then the most recently touched. */
function byPublish(a: ContentItem, b: ContentItem) {
  if (a.publish_date && b.publish_date) return a.publish_date.localeCompare(b.publish_date);
  if (a.publish_date || b.publish_date) return a.publish_date ? -1 : 1;
  return b.updated_at.localeCompare(a.updated_at) || b.id - a.id;
}

export function filterItems(items: readonly ContentItem[], f: BoardFilter) {
  return items.filter((i) => (!f.platform || i.platform === f.platform) && (!f.projectId || i.project_id === f.projectId));
}

export function ContentBoard({
  projectId,
  platform,
  onAllPublished,
  onAllPlatforms,
}: {
  projectId?: number | null;
  platform?: string | null;
  /** "All published": the Published view on /content, or a link there from a workspace. */
  onAllPublished?: () => void;
  /** Clears the Platform filter, from the filtered board's empty line. */
  onAllPlatforms?: () => void;
}) {
  const { data, error, reload } = useData<ContentItem[]>(ITEMS_URL);
  const now = useNow(60_000);
  const items = useMemo(() => (data ? filterItems(data, { platform, projectId }) : null), [data, platform, projectId]);
  const [live, setLive] = useState("");
  const [creating, setCreating] = useState(false);
  // A card is being dragged: the rail shows its "Drop to publish" target and brings it into view.
  const [dragging, setDragging] = useState(false);
  const refocus = useRef<number | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const projects = useTaskLookups().projects;

  // A card that moved columns remounts; give it focus back so [ and ] can keep going.
  useEffect(() => {
    const id = refocus.current;
    if (id === null) return;
    const target = boardRef.current?.querySelector<HTMLElement>(`[data-content-card="${id}"] [data-card-open]`);
    if (!target) return;
    refocus.current = null;
    target.focus();
  }, [items]);

  const move = (item: ContentItem, stage: Stage, keep = false) => {
    moveItem(item, stage, now);
    setLive(`Moved ${item.title} to ${stageLabel[stage]}.`);
    if (keep) refocus.current = item.id;
  };

  const step = (dir: 1 | -1, e: KeyboardEvent) => {
    const card = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-content-card]");
    const item = card && items?.find((i) => i.id === Number(card.dataset.contentCard));
    if (!item) return false;
    const next = STAGES[stageIndex(item.status) + dir];
    if (!next) return true;
    e.preventDefault();
    move(item, next, true);
  };
  useShortcut("page", "]", (e) => step(1, e), { label: "Move the card to the next stage" });
  useShortcut("page", "[", (e) => step(-1, e), { label: "Move the card back a stage" });

  if (error && !data) return <ErrorRow message="Couldn't load content." detail={error} onRetry={() => void reload()} />;
  if (!items) return <BoardSkeleton />;
  if (data!.length === 0 || (projectId && items.length === 0))
    return (
      <EmptyState
        icon={Clapperboard}
        title="Capture ideas as they come."
        body="Move them to Script when you're ready to commit."
        className="pt-10"
        action={
          <>
            <Button kbd={projectId ? undefined : "n"} onClick={() => setCreating(true)}>
              New idea
            </Button>
            <AskButton icon={MessageSquare} ask={IDEAS_ASK}>
              Suggest ideas
            </AskButton>
            {creating && (
              <EntityForm
                table="content_items"
                title="New idea"
                fields={contentFields(projects)}
                initial={{ status: "idea", project_id: projectId ?? null }}
                onClose={() => setCreating(false)}
              />
            )}
          </>
        }
      />
    );

  const next = nextToPublish(items, now);
  const published = items
    .filter((i) => i.status === "published")
    .sort((a, b) => (b.publish_date ?? b.updated_at).localeCompare(a.publish_date ?? a.updated_at));
  // Filtered to a platform with nothing in the working stages: say so above the (empty) columns.
  const platformName = platformLabel(platform);
  const filteredEmpty = platformName && !items.some((i) => i.status !== "published");

  return (
    <div ref={boardRef} className="@container">
      <p aria-live="polite" className="sr-only">
        {live}
      </p>
      {next && (
        <p className="mb-5 text-ui text-fg-2">
          {next.overdue ? (
            <>
              <span className="font-medium text-fg">{next.item.title}</span>
              <span className="text-bad">
                {" "}
                was due {formatDay(next.item.publish_date!, now)}.{" "}
                {next.item.status === "scheduled" ? "Still not published." : next.stage}
              </span>
            </>
          ) : (
            <>
              Next to publish: <span className="font-medium text-fg">{next.item.title}</span>,{" "}
              <span className={next.risk ? RISK_TEXT[next.risk] : undefined}>
                {formatDay(next.item.publish_date!, now)}. {next.stage}
              </span>
            </>
          )}
        </p>
      )}

      {filteredEmpty && (
        <EmptyState
          size="section"
          className="mb-5"
          title={published.length ? `Nothing in progress on ${platformName}.` : `Nothing on ${platformName} yet.`}
          action={
            onAllPlatforms && (
              <Button variant="ghost" size="sm" onClick={onAllPlatforms}>
                Show all platforms
              </Button>
            )
          }
        />
      )}

      {/* Desktop and tablet: columns, then the rail beside them when there is room, else a section
          below them (40px on). */}
      <div className="flex gap-6 max-md:hidden @max-[1392px]:flex-col @max-[1392px]:gap-8">
        <Columns>
          {BOARD_STAGES.map((stage) => (
            <Column
              key={stage}
              stage={stage}
              items={items.filter((i) => i.status === stage).sort(byPublish)}
              now={now}
              projectId={projectId}
              platform={platform}
              onMove={move}
              onDrag={setDragging}
            />
          ))}
        </Columns>
        <PublishedRail
          items={published}
          onMove={move}
          onAll={onAllPublished}
          now={now}
          dragging={dragging}
          platform={platformName}
        />
      </div>

      <MobileBoard items={items} published={published} now={now} projectId={projectId} platform={platform} />
    </div>
  );
}

// ---------- Columns ----------

/*
 * Widths: five 216px columns and their four gaps need 1128px of board, and the rail beside them
 * 264px more (1392). On a narrower board (the Inspector open on a laptop, a tablet) an empty stage
 * folds to its header, so the stages holding work keep their width, and whatever is still past
 * the edge fades out under it.
 */

/**
 * The columns' horizontal scroller. The clipped edge fades over 24px (§4.3), so a cut column reads as
 * "more this way". A scroller clips on every side, so 4px of padding cancelled by `-m-1` keeps the
 * headers' + and the cards' focus rings whole without moving the board.
 */
function Columns({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const edges = useScrollFade(ref);
  // The fade re-measures on scroll and when the scroller resizes. A stage that folds or unfolds
  // (a card moved into or out of an empty one) changes only what is inside it, so nudge it then too.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => el.dispatchEvent(new Event("scroll")));
    for (const column of Array.from(el.firstElementChild?.children ?? [])) ro.observe(column);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={cx("-m-1 min-w-0 flex-1 overflow-x-auto p-1 pb-3 [scrollbar-width:thin]", fadeClass(edges))}>
      <div className="flex gap-3">{children}</div>
    </div>
  );
}

function Column({
  stage,
  items,
  now,
  projectId,
  platform,
  onMove,
  onDrag,
}: {
  stage: Stage;
  items: ContentItem[];
  now: Date | null;
  projectId?: number | null;
  platform?: string | null;
  onMove: (item: ContentItem, stage: Stage) => void;
  onDrag: (dragging: boolean) => void;
}) {
  const [over, setOver] = useState(false);
  const [adding, setAdding] = useState(stage === "idea");
  const drop = dropTarget(stage, setOver, onMove, items);
  // Idea never folds: it holds the standing "New idea" row.
  const folds = stage !== "idea" && items.length === 0 && !adding;
  return (
    <section
      aria-labelledby={`stage-${stage}`}
      className={cx(
        "group/col relative flex min-w-[216px] flex-1 flex-col",
        // Folded: as wide as its header. Its + drops below the header, where it takes no width.
        folds && "@max-[1128px]:min-w-0 @max-[1128px]:flex-none",
      )}
      {...drop}
    >
      <h2 id={`stage-${stage}`} className="mb-2 flex h-8 items-center gap-2">
        <StagePie stage={stage} />
        <span className="text-ui font-semibold whitespace-nowrap text-fg">{stageLabel[stage]}</span>
        <span className="text-meta text-fg-3 tabular">{items.length}</span>
        {stage !== "idea" && (
          <IconButton
            icon={Plus}
            label={`New piece in ${stageLabel[stage]}`}
            onClick={() => setAdding(true)}
            className={cx(
              "ml-auto opacity-0 group-hover/col:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
              // Below the header it would sit on the drop placeholder, so it steps aside during a drag.
              folds && "@max-[1128px]:absolute @max-[1128px]:top-10 @max-[1128px]:-left-1.5 @max-[1128px]:ml-0",
              folds && over && "invisible",
            )}
          />
        )}
      </h2>
      <div className="flex flex-col gap-2">
        {items.map((i) => (
          <Card key={i.id} item={i} now={now} onDrag={onDrag} />
        ))}
        {over && (
          <div
            aria-hidden
            className="flex h-16 items-center justify-center rounded-lg border border-dashed border-edge text-meta text-fg-3"
          >
            Drop here
          </div>
        )}
        {adding && (
          <QuickAdd
            stage={stage}
            projectId={projectId}
            platform={platform}
            onDone={stage === "idea" ? undefined : () => setAdding(false)}
          />
        )}
      </div>
    </section>
  );
}

/** Drag-and-drop handlers for a column or the rail: it shows the 64px placeholder while dragged over. */
function dropTarget(
  stage: Stage,
  setOver: (v: boolean) => void,
  onMove: (item: ContentItem, stage: Stage) => void,
  own: ContentItem[],
) {
  return {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("application/x-content-item")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      const raw = e.dataTransfer.getData("application/x-content-item");
      const item = raw ? (JSON.parse(raw) as ContentItem) : null;
      if (item && !own.some((i) => i.id === item.id)) onMove(item, stage);
    },
  };
}

// ---------- Card ----------

function Card({ item, now, onDrag }: { item: ContentItem; now: Date | null; onDrag: (dragging: boolean) => void }) {
  const panel = usePanel();
  const risk = riskOf(item, now);
  const platform = platformLabel(item.platform);
  const [dragging, setDragging] = useState(false);
  return (
    <article
      data-content-card={item.id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-content-item", JSON.stringify(item));
        e.dataTransfer.effectAllowed = "move";
        setDragging(true);
        onDrag(true);
      }}
      onDragEnd={() => {
        setDragging(false);
        onDrag(false);
      }}
      aria-current={panel.kind === "content" && panel.id === item.id ? true : undefined}
      className={cx(
        "group/card relative rounded-lg bg-raised p-3 ring-1 ring-line",
        CARD_RAISED,
        "transition-[opacity,box-shadow] duration-150 hover:ring-line-strong aria-[current=true]:ring-edge",
        "has-[[data-card-open]:focus-visible]:outline-2 has-[[data-card-open]:focus-visible]:outline-offset-2 has-[[data-card-open]:focus-visible]:outline-solid has-[[data-card-open]:focus-visible]:outline-accent",
        dragging && "opacity-45",
      )}
    >
      <button
        type="button"
        data-card-open=""
        onClick={() => panel.open("content", item.id)}
        aria-describedby={`card-meta-${item.id}`}
        className="block w-full text-left outline-none after:absolute after:inset-0 after:rounded-lg"
      >
        <span className="line-clamp-3 text-body font-medium text-fg">{item.title}</span>
      </button>
      {item.hook && <p className="mt-1 line-clamp-2 text-ui text-fg-3">{item.hook}</p>}
      {(platform || item.publish_date) && (
        <p id={`card-meta-${item.id}`} className="mt-2 flex items-center gap-2 text-meta text-fg-3 tabular">
          {platform && <span>{platform}</span>}
          {item.publish_date && <span className={risk ? RISK_TEXT[risk] : undefined}>{shortDate(item.publish_date, now)}</span>}
        </p>
      )}
      {/* ⋯ over the corner on hover or focus, always on touch; solid, so it reserves no space. */}
      <span
        className={cx(
          "absolute top-2 right-2 z-1 rounded-md bg-raised opacity-0",
          "group-hover/card:opacity-100 group-focus-within/card:opacity-100 [@media(hover:none)]:opacity-100",
        )}
      >
        <Menu
          label={`Actions for ${item.title}`}
          placement="bottom-end"
          trigger={<IconButton icon={Ellipsis} label={`Actions for ${item.title}`} />}
        >
          <ContentMenuItems item={item} />
        </Menu>
      </span>
    </article>
  );
}

// ---------- Quick add ----------

/**
 * "New idea" at the bottom of Idea (or a column's +): Enter creates, Tab moves to the hook, Esc
 * clears. It parses nothing; the title is the idea.
 */
function QuickAdd({
  stage,
  projectId,
  platform,
  onDone,
}: {
  stage: Stage;
  projectId?: number | null;
  /** The active Platform filter: a piece added under it carries it, so it stays in view. */
  platform?: string | null;
  onDone?: () => void;
}) {
  const [title, setTitle] = useState("");
  const [hook, setHook] = useState("");
  const titleRef = useRef<HTMLInputElement>(null);
  // Opened from a column's +, it takes focus; Idea's standing row waits for a click.
  const focusOnMount = useRef(Boolean(onDone));
  useEffect(() => {
    if (focusOnMount.current) titleRef.current?.focus();
  }, []);
  const create = () => {
    const t = title.trim();
    if (!t) return;
    createItem({ title: t, hook: hook.trim() || null, status: stage, project_id: projectId ?? null, platform: platform ?? null });
    setTitle("");
    setHook("");
    titleRef.current?.focus();
  };
  const keys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      create();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setTitle("");
      setHook("");
      onDone?.();
    }
  };
  const label = stage === "idea" ? "New idea" : `New piece in ${stageLabel[stage]}`;
  return (
    <div
      className="rounded-lg"
      onBlur={(e) => {
        if (onDone && !title && !e.currentTarget.contains(e.relatedTarget as Node | null)) onDone();
      }}
    >
      {/* On phones the + sits on the 16px gutter, the stage rows' left edge. The fields are bare, so
          each row wears the inset ring while it has keyboard focus, as Add task does. */}
      <label
        className={cx(
          "flex h-9 cursor-text items-center gap-2 rounded-md px-2 text-fg-3 hover:bg-hover max-md:-mx-2 max-md:h-11",
          "has-[input:focus-visible]:outline-solid has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-accent",
        )}
      >
        <Icon icon={Plus} className="shrink-0" />
        <input
          ref={titleRef}
          data-quick-add={stage}
          aria-label={label}
          placeholder={stage === "idea" ? "New idea" : "Title"}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={keys}
          className="min-w-0 flex-1 bg-transparent text-body text-fg outline-none placeholder:text-fg-3 max-md:text-input-touch"
        />
      </label>
      {title && (
        <input
          aria-label="Hook"
          placeholder="Hook, optional"
          value={hook}
          onChange={(e) => setHook(e.target.value)}
          onKeyDown={keys}
          // Its text lines up under the title's; the padding keeps the ring off the words.
          className={cx(
            "mt-0.5 ml-6 block h-8 w-[calc(100%-24px)] rounded-md bg-transparent px-2 text-ui text-fg-2 placeholder:text-fg-3",
            "focus-ring-inset max-md:ml-4 max-md:h-11 max-md:w-[calc(100%-16px)] max-md:text-input-touch",
          )}
        />
      )}
    </div>
  );
}

// ---------- Recently published ----------

/*
 * The rail has three layouts, by board width:
 * - 1392px and up, beside the columns: a 240px list.
 * - 1128 to 1391px, below them: a section whose items sit on the columns' five equal tracks.
 * - Under 1128px the columns scroll and empty stages fold, so there are no equal tracks to sit
 *   on: the items are rows across the board, title on the left and the numbers under "All published".
 */
const ON_TRACKS =
  "@min-[1128px]:@max-[1392px]:grid @min-[1128px]:@max-[1392px]:grid-cols-[repeat(5,minmax(0,1fr))] @min-[1128px]:@max-[1392px]:gap-x-3";

function PublishedRail({
  items,
  onMove,
  onAll,
  now,
  dragging,
  platform,
}: {
  items: ContentItem[];
  onMove: (item: ContentItem, stage: Stage) => void;
  onAll?: () => void;
  now: Date | null;
  /** A card is being dragged somewhere on the board. */
  dragging: boolean;
  /** The active Platform filter's name, for the empty line. */
  platform: string | null;
}) {
  const panel = usePanel();
  const [over, setOver] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const drop = dropTarget("published", setOver, onMove, items);
  // A drag that starts with the rail below the fold brings its drop target up into view.
  useEffect(() => {
    if (dragging) slot.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [dragging]);
  return (
    <aside aria-labelledby="recently-published" className="w-60 shrink-0 @max-[1392px]:w-full" {...drop}>
      {/* Headed like the columns; the full list is the section's action, on the right of its header. */}
      <div className="mb-2 flex h-8 items-center justify-between gap-3">
        <h2 id="recently-published" className="flex min-w-0 items-center gap-2">
          <StagePie stage="published" />
          <span className="truncate text-ui font-semibold text-fg">Recently published</span>
        </h2>
        {onAll && items.length > 0 && (
          <button
            type="button"
            onClick={onAll}
            className={cx("shrink-0 rounded-sm text-ui text-fg-2 hover:text-fg hover:underline", focusRing)}
          >
            All published
          </button>
        )}
      </div>
      <div className={cx("flex flex-col items-start gap-1 @max-[1128px]:items-stretch @max-[1128px]:gap-0", ON_TRACKS)}>
        {/* It leads the list; on the tracks it sits under Scheduled, the stage before. */}
        {dragging && (
          <div
            ref={slot}
            aria-hidden
            className={cx(
              "order-first mb-1 flex h-16 w-full items-center justify-center rounded-lg border border-dashed text-meta",
              "@min-[1128px]:@max-[1392px]:order-none @min-[1128px]:@max-[1392px]:col-start-5 @min-[1128px]:@max-[1392px]:row-start-1 @min-[1128px]:@max-[1392px]:mb-0",
              over ? "border-fg-3 text-fg-2" : "border-edge text-fg-3",
            )}
          >
            Drop to publish
          </div>
        )}
        {items.length === 0 ? (
          <p className="text-ui text-fg-3 @min-[1128px]:@max-[1392px]:col-span-4">
            {platform ? `Nothing published on ${platform}.` : "Nothing published yet."}
          </p>
        ) : (
          items.slice(0, 3).map((i) => (
            <button
              key={i.id}
              type="button"
              onClick={() => panel.open("content", i.id)}
              className={cx(
                "-mx-2 block w-[calc(100%+16px)] rounded-md px-2 py-1.5 text-left hover:bg-hover",
                "@max-[1128px]:flex @max-[1128px]:items-baseline @max-[1128px]:justify-between @max-[1128px]:gap-6",
                focusRing,
              )}
            >
              <span className="line-clamp-2 min-w-0 text-body text-fg @max-[1128px]:line-clamp-1">{i.title}</span>
              <span className="mt-0.5 block text-meta text-fg-3 tabular @max-[1128px]:mt-0 @max-[1128px]:shrink-0">
                {[
                  i.views != null && `${i.views.toLocaleString("en-US")} views`,
                  i.publish_date && shortDate(i.publish_date, now),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </button>
          ))
        )}
      </div>
    </aside>
  );
}

// ---------- Phone ----------

/** One stage at a time behind a scrollable switcher (§5.9 mobile). */
function MobileBoard({
  items,
  published,
  now,
  projectId,
  platform,
}: {
  items: ContentItem[];
  published: ContentItem[];
  now: Date | null;
  projectId?: number | null;
  platform?: string | null;
}) {
  const [stage, setStage] = useState<Stage>("idea");
  const panel = usePanel();
  const shown = stage === "published" ? published : items.filter((i) => i.status === stage).sort(byPublish);
  return (
    <div className="md:hidden">
      <Segmented
        label="Stage"
        value={stage}
        onChange={setStage}
        options={STAGES.map((s) => ({
          value: s,
          label: stageLabel[s],
          // Counts only when there is something to count, as on every status switcher.
          count: (s === "published" ? published.length : items.filter((i) => i.status === s).length) || undefined,
        }))}
      />
      <ul aria-label={stageLabel[stage]} className="mt-3 flex flex-col">
        {shown.map((i) => {
          const risk = riskOf(i, now);
          return (
            <li key={i.id} className="relative flex min-h-13 items-start gap-2 py-2">
              <button
                type="button"
                onClick={() => panel.open("content", i.id)}
                className="min-w-0 flex-1 text-left outline-none after:absolute after:inset-0 focus-visible:underline"
              >
                <span className="line-clamp-2 text-touch text-fg">{i.title}</span>
                {i.hook && <span className="mt-0.5 line-clamp-1 text-meta text-fg-3">{i.hook}</span>}
                <span className="mt-0.5 flex gap-2 text-meta text-fg-3 tabular">
                  {platformLabel(i.platform) && <span>{platformLabel(i.platform)}</span>}
                  {i.publish_date && <span className={risk ? RISK_TEXT[risk] : undefined}>{shortDate(i.publish_date, now)}</span>}
                  {i.status === "published" && i.views != null && <span>{i.views.toLocaleString("en-US")} views</span>}
                </span>
              </button>
              <Menu
                label={`Actions for ${i.title}`}
                placement="bottom-end"
                trigger={<IconButton icon={Ellipsis} label={`Actions for ${i.title}`} className="relative z-1 -mr-2" />}
              >
                <ContentMenuItems item={i} />
              </Menu>
            </li>
          );
        })}
        {shown.length === 0 && <li className="py-3 text-ui text-fg-3">Nothing in {stageLabel[stage]}.</li>}
      </ul>
      {stage !== "published" && <QuickAdd stage={stage} projectId={projectId} platform={platform} />}
    </div>
  );
}

// ---------- Loading ----------

export function BoardSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="mb-5 h-4.5 w-[min(560px,100%)]" />
      <div className="grid auto-cols-[minmax(216px,1fr)] grid-flow-col gap-3 overflow-hidden max-md:hidden">
        {BOARD_STAGES.map((s, i) => (
          <div key={s} className="flex flex-col gap-2">
            <Skeleton className="mb-2 h-5 w-20" />
            {Array.from({ length: i < 2 ? 2 : 1 }, (_, n) => (
              <Skeleton key={n} className="h-24 w-full rounded-lg" />
            ))}
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3 md:hidden">
        <Skeleton className="h-11 w-full rounded-lg" />
        {[0, 1, 2].map((n) => (
          <Skeleton key={n} className="h-13 w-full" />
        ))}
      </div>
    </div>
  );
}

