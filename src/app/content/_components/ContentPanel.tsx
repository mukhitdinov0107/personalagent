"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Ellipsis, ExternalLink, Maximize2, MessageSquare, Trash } from "lucide-react";
import { AskIconButton } from "@/components/assistant/AskButton";
import { useAssistantContext } from "@/components/assistant/store";
import { InspectorBody, InspectorHeader, usePanel } from "@/components/shell/Inspector";
import { DatePopover } from "@/components/task/DatePicker";
import { projectOptions, useTaskLookups } from "@/components/task/options";
import { Button, buttonClass, IconButton } from "@/components/ui/Button";
import { Combobox } from "@/components/ui/Combobox";
import { Dialog } from "@/components/ui/Dialog";
import { Textarea } from "@/components/ui/Field";
import { Icon, StagePie } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { PropertyRow } from "@/components/ui/PropertyRow";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx, focusRing } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { daysAway, formatDay } from "@/lib/format";
import type { ContentItem } from "@/lib/types";
import { InlineText } from "@/components/ui/InlineText";
import {
  developAsk,
  ITEMS_URL,
  moveItem,
  platformLabel,
  PLATFORMS,
  removeItem,
  riskOf,
  STAGES,
  stageLabel,
  updateItem,
} from "./content";

/*
 * The content Inspector (?panel=content:id, §5.9): an editable title, a clickable stage stepper,
 * Platform, Publish date, Project and Topic, then the hook, the script (with a 720px writing
 * dialog) and notes. URL, views, likes and comments appear from Scheduled on. The assistant's
 * action (Develop hook and script, or Repurpose) sits in the header and streams in its panel.
 */

type Field = keyof ContentItem;

export default function ContentPanel({ id }: { id: number | null }) {
  const { data, error, reload } = useData<ContentItem[]>(ITEMS_URL);
  const item = id === null ? null : (data?.find((i) => i.id === id) ?? null);
  if (item) return <ContentPanelView item={item} />;
  return (
    <>
      <InspectorHeader breadcrumb="Content" />
      <InspectorBody>
        {error && !data ? (
          <ErrorRow message="Couldn't load this piece." detail={error} onRetry={() => void reload()} />
        ) : !data ? (
          <div className="flex flex-col gap-3" aria-hidden>
            <Skeleton className="h-6.5 w-3/4" />
            <Skeleton className="h-8 w-56" />
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : (
          <EmptyState size="section" title="This piece was deleted." />
        )}
      </InspectorBody>
    </>
  );
}

function ContentPanelView({ item }: { item: ContentItem }) {
  const panel = usePanel();
  const lookups = useTaskLookups();
  const now = useNow(60_000);
  const [saved, setSaved] = useState<Partial<Record<Field, number>>>({});
  const [dateEl, setDateEl] = useState<HTMLElement | null>(null);
  const [writing, setWriting] = useState(false);
  const dateAnchor = useMemo(() => ({ current: dateEl }), [dateEl]);
  useAssistantContext(item.title);

  const save = (field: Field, patch: Partial<ContentItem>) =>
    void updateItem(item, patch).then((ok) => {
      if (ok) setSaved((s) => ({ ...s, [field]: Date.now() }));
    });
  const project = item.project_id ? lookups.projects.find((p) => p.id === item.project_id) : undefined;
  const live = item.status === "scheduled" || item.status === "published";
  const ask = developAsk(item);
  const risk = riskOf(item, now);
  const count = (field: "views" | "likes" | "comments") => (text: string) => {
    const n = text.trim() === "" ? null : Number(text.replace(/[,\s]/g, ""));
    if (n === null || (Number.isFinite(n) && n >= 0)) save(field, { [field]: n === null ? null : Math.round(n) });
  };

  return (
    <>
      <InspectorHeader
        breadcrumb={
          <span className="flex min-w-0 items-center gap-1.5">
            {project && (
              <>
                <span className="truncate">{project.name}</span>
                <span aria-hidden className="text-fg-4">
                  /
                </span>
              </>
            )}
            <span>Content</span>
          </span>
        }
        actions={
          <>
            <AskIconButton icon={MessageSquare} label={ask.label} ask={ask} />
            <Menu label="Content actions" placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="Content actions" />}>
              <MenuItem
                icon={Trash}
                destructive
                onSelect={() => {
                  removeItem(item);
                  panel.close();
                }}
              >
                Delete
              </MenuItem>
            </Menu>
          </>
        }
      />
      <InspectorBody>
        <InlineText
          key={`title-${item.id}`}
          value={item.title}
          label="Title"
          singleLine
          onSave={(title) => title.trim() && save("title", { title: title.trim() })}
          className="text-title text-fg"
        />

        <div role="radiogroup" aria-label="Stage" className="mt-3 flex items-center gap-0.5">
          {STAGES.map((s, i) => {
            const current = item.status === s;
            return (
              <Tooltip key={s} label={stageLabel[s]}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={current}
                  aria-label={stageLabel[s]}
                  data-touch=""
                  tabIndex={current ? 0 : -1}
                  onClick={() => moveItem(item, s, now)}
                  onKeyDown={(e) => {
                    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                    const next = STAGES[i + step];
                    if (!step || !next) return;
                    e.preventDefault();
                    moveItem(item, next, now);
                    (e.currentTarget.parentElement?.children[i + step] as HTMLElement | undefined)?.focus();
                  }}
                  className={cx(
                    "flex size-7 items-center justify-center rounded-md transition-colors duration-150 hover:duration-0 max-md:size-11",
                    current ? "bg-selected" : "hover:bg-[var(--plane-hover,var(--hover))]",
                    focusRing,
                  )}
                >
                  <StagePie stage={s} />
                </button>
              </Tooltip>
            );
          })}
          <span className="ml-2 text-ui text-fg-2">{stageLabel[item.status]}</span>
        </div>

        <div className="mt-4 flex flex-col">
          <PropertyRow label="Platform" savedAt={saved.platform}>
            <Combobox
              label="Platform"
              value={item.platform}
              placeholder="None"
              options={[
                ...(item.platform ? [{ value: null as string | null, label: "None" }] : []),
                ...PLATFORMS.map((p) => ({ value: p as string | null, label: platformLabel(p)! })),
              ]}
              onChange={(platform) => save("platform", { platform })}
            />
          </PropertyRow>
          <PropertyRow label="Publish date" savedAt={saved.publish_date}>
            <button
              type="button"
              data-touch=""
              aria-haspopup="dialog"
              aria-expanded={Boolean(dateEl)}
              aria-label={`Publish date: ${item.publish_date ? formatDay(item.publish_date, now) : "None"}`}
              onClick={(e) => setDateEl(dateEl ? null : e.currentTarget)}
              className={buttonClass({ variant: "value", size: "sm", fluid: true, className: "justify-start" })}
            >
              <span
                className={cx(
                  "truncate tabular",
                  !item.publish_date ? "text-fg-3" : risk === "bad" ? "text-bad" : risk === "warn" ? "text-warn" : undefined,
                )}
              >
                {item.publish_date
                  ? now
                    ? `${formatDay(item.publish_date, now)}, ${daysAway(item.publish_date, now)}`
                    : formatDay(item.publish_date, null)
                  : "None"}
              </span>
            </button>
          </PropertyRow>
          <PropertyRow label="Project" savedAt={saved.project_id}>
            <Combobox
              label="Project"
              value={item.project_id}
              options={
                item.project_id
                  ? projectOptions(lookups, item.project_id)
                  : projectOptions(lookups).filter((o) => o.value !== null)
              }
              placeholder="No project"
              searchPlaceholder="Find a project"
              onChange={(project_id) => save("project_id", { project_id })}
            />
          </PropertyRow>
          <PropertyRow label="Topic" savedAt={saved.topic}>
            <ValueText
              value={item.topic ?? ""}
              label="Topic"
              placeholder="None"
              onSave={(topic) => save("topic", { topic: topic.trim() || null })}
            />
          </PropertyRow>
          {live && (
            <>
              <PropertyRow label="URL" savedAt={saved.url}>
                <ValueText
                  value={item.url ?? ""}
                  label="URL"
                  placeholder="Add the link"
                  onSave={(url) => save("url", { url: url.trim() || null })}
                />
                {item.url && /^https?:\/\//.test(item.url) && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open the published link"
                    data-touch=""
                    className={buttonClass({ variant: "ghost", size: "sm", className: "w-7 px-0" })}
                  >
                    <Icon icon={ExternalLink} size={14} />
                  </a>
                )}
              </PropertyRow>
              <PropertyRow label="Views" savedAt={saved.views}>
                <ValueText value={item.views?.toString() ?? ""} label="Views" placeholder="—" numeric onSave={count("views")} />
              </PropertyRow>
              <PropertyRow label="Likes" savedAt={saved.likes}>
                <ValueText value={item.likes?.toString() ?? ""} label="Likes" placeholder="—" numeric onSave={count("likes")} />
              </PropertyRow>
              <PropertyRow label="Comments" savedAt={saved.comments}>
                <ValueText
                  value={item.comments?.toString() ?? ""}
                  label="Comments"
                  placeholder="—"
                  numeric
                  onSave={count("comments")}
                />
              </PropertyRow>
            </>
          )}
        </div>

        <Section title="Hook">
          <InlineText
            key={`hook-${item.id}`}
            value={item.hook ?? ""}
            label="Hook"
            placeholder="The first 3 seconds, or the first line…"
            onSave={(hook) => save("hook", { hook: hook.trim() || null })}
            className="text-reading text-fg max-md:text-input-touch"
          />
        </Section>

        <Section
          title="Script"
          action={
            <Button variant="ghost" size="sm" icon={Maximize2} onClick={() => setWriting(true)}>
              Expand
            </Button>
          }
        >
          <InlineText
            key={`script-${item.id}-${saved.script ?? 0}`}
            value={item.script ?? ""}
            label="Script"
            placeholder="Write the script or an outline…"
            onSave={(script) => save("script", { script: script.trim() ? script : null })}
            className="max-h-120 overflow-y-auto text-reading text-fg max-md:text-input-touch"
          />
        </Section>

        <Section title="Notes">
          <InlineText
            key={`notes-${item.id}`}
            value={item.notes ?? ""}
            label="Notes"
            placeholder="Add notes…"
            onSave={(notes) => save("notes", { notes: notes.trim() || null })}
            className="text-reading text-fg-2 max-md:text-input-touch"
          />
        </Section>

        <DatePopover
          label="Publish date"
          anchor={dateAnchor}
          open={Boolean(dateEl)}
          onOpenChange={(o) => !o && setDateEl(null)}
          value={item.publish_date}
          onChange={(publish_date) => save("publish_date", { publish_date })}
        />
      </InspectorBody>
      {writing && <ScriptDialog item={item} onClose={() => setWriting(false)} onSave={(script) => save("script", { script })} />}
    </>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6">
      <div className="mb-1 flex min-h-6 items-center justify-between">
        <h3 className="text-meta font-medium text-fg-3">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A property value typed in place: the value in --fg (or its placeholder in --fg-3), saved on blur. */
function ValueText({
  value,
  label,
  placeholder,
  numeric = false,
  onSave,
}: {
  value: string;
  label: string;
  placeholder: string;
  numeric?: boolean;
  onSave: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== value) onSave(draft);
    setDraft(null);
  };
  return (
    <input
      aria-label={label}
      inputMode={numeric ? "numeric" : undefined}
      value={draft ?? (numeric && value ? Number(value).toLocaleString("en-US") : value)}
      placeholder={placeholder}
      onFocus={() => setDraft(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape" && draft !== null) {
          e.preventDefault();
          e.stopPropagation();
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
      className={cx(
        "h-7 min-w-0 flex-1 truncate rounded-md bg-transparent px-2.5 text-ui text-fg outline-none placeholder:text-fg-3",
        "hover:bg-[var(--plane-hover,var(--hover))] focus-visible:bg-field focus-visible:inset-ring-1 focus-visible:inset-ring-edge max-md:h-11 max-md:text-input-touch",
        numeric && "tabular",
      )}
    />
  );
}

/** The 720px writing dialog for the script. */
function ScriptDialog({
  item,
  onClose,
  onSave,
}: {
  item: ContentItem;
  onClose: () => void;
  onSave: (script: string | null) => void;
}) {
  const [text, setText] = useState(item.script ?? "");
  return (
    <Dialog
      open
      width="wide"
      title={item.title}
      submitLabel="Save script"
      dirty={text !== (item.script ?? "")}
      onClose={onClose}
      onSubmit={() => {
        onSave(text.trim() ? text : null);
        onClose();
      }}
    >
      <Textarea
        data-autofocus=""
        aria-label="Script"
        value={text}
        placeholder="Write the script or an outline…"
        onChange={(e) => setText(e.target.value)}
      />
    </Dialog>
  );
}

