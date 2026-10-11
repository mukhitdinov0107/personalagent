"use client";

import type { Field } from "@/components/EntityForm";
import { stageLabel } from "@/components/ui/glyphs";
import { toast } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { deferCommit, mutate, type CacheDraft } from "@/lib/client";
import { sqliteNow } from "@/lib/format";
import { CONTENT_STATUSES, type ContentItem, type Project } from "@/lib/types";

// Stages, platforms, risk, assistant prompts and optimistic changes for the content pipeline (§5.9).

export type Stage = ContentItem["status"];
export const STAGES = CONTENT_STATUSES;
/** The board's five working columns; Published is the rail, not a column. */
export const BOARD_STAGES: Stage[] = ["idea", "scripting", "filming", "editing", "scheduled"];
export { stageLabel };

export const PLATFORMS = ["youtube", "tiktok", "instagram", "x", "linkedin", "blog", "newsletter", "podcast"];
const PLATFORM_LABEL: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  x: "X",
  linkedin: "LinkedIn",
  blog: "Blog",
  newsletter: "Newsletter",
  podcast: "Podcast",
};
/** "YouTube", "TikTok", "X"; anything else capitalized. */
export const platformLabel = (p: string | null | undefined) =>
  p ? (PLATFORM_LABEL[p] ?? p[0].toUpperCase() + p.slice(1)) : null;

export const ITEMS_URL = "/api/data/content_items";

// ---------- Dates and risk ----------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;
export const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** "Oct 13", with the year when it isn't this one. */
export function shortDate(iso: string, now: Date | null): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00`);
  const text = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return now && d.getFullYear() !== now.getFullYear() ? `${text}, ${d.getFullYear()}` : text;
}
/** Whole days from today to the publish date (0 today, negative when past). */
export function daysLeft(iso: string, now: Date): number {
  const d = new Date(`${iso.slice(0, 10)}T12:00`);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  return Math.round((d.getTime() - today.getTime()) / DAY_MS);
}

/** Work stages still ahead, the current one included: Script, Film and Edit. */
const WORK_LEFT: Record<Stage, number> = { idea: 3, scripting: 3, filming: 2, editing: 1, scheduled: 0, published: 0 };

/**
 * Stage-aware risk (§5.9): past the date is bad; fewer days left than 1.5 per remaining work stage
 * is warn. Published items carry none.
 */
export function riskOf(item: Pick<ContentItem, "status" | "publish_date">, now: Date | null): "bad" | "warn" | null {
  if (!item.publish_date || item.status === "published" || !now) return null;
  const left = daysLeft(item.publish_date, now);
  if (left < 0) return "bad";
  return left < WORK_LEFT[item.status] * 1.5 ? "warn" : null;
}

const TO_GO: Partial<Record<Stage, string>> = {
  idea: "Still an idea, with Script, Film and Edit to go.",
  scripting: "Still in Script, with Film and Edit to go.",
  filming: "Still in Film, with Edit to go.",
  editing: "Still in Edit.",
  scheduled: "Scheduled.",
};

/** The board's lead line: the next unpublished piece with a date, and how far it has to go. */
export function nextToPublish(items: readonly ContentItem[], now: Date | null) {
  const next = items
    .filter((i) => i.status !== "published" && i.publish_date)
    .sort((a, b) => a.publish_date!.localeCompare(b.publish_date!))[0];
  if (!next) return null;
  const overdue = now ? daysLeft(next.publish_date!, now) < 0 : false;
  return { item: next, overdue, stage: TO_GO[next.status] ?? "", risk: riskOf(next, now) };
}

// ---------- Forms ----------

export const contentFields = (projects: readonly Pick<Project, "id" | "name">[]): Field[] => [
  { name: "title", label: "Title", required: true },
  { name: "hook", label: "Hook", type: "textarea", hint: "The first 3 seconds or the first line." },
  {
    name: "platform",
    label: "Platform",
    type: "select",
    half: true,
    options: PLATFORMS.map((p) => ({ value: p, label: platformLabel(p)! })),
  },
  { name: "publish_date", label: "Publish date", type: "date", half: true },
  {
    name: "project_id",
    label: "Project",
    type: "select",
    half: true,
    options: projects.map((p) => ({ value: p.id, label: p.name })),
  },
  { name: "topic", label: "Topic", half: true },
];

// ---------- Assistant prompts ----------

export const IDEAS_ASK = {
  label: "Suggest ideas",
  message:
    "Generate 6 content ideas that fit my goals, projects and what I'm learning right now, each with a strong hook and the best platform. Add them to my content pipeline as ideas.",
  mode: "chat",
};
export const WEEK_ASK = {
  label: "Plan this week",
  message:
    "Make a realistic content plan for this week given my schedule and workload: pick which items to move forward or publish, set publish dates, and create the tasks needed (scripting, filming, editing) scheduled on specific days.",
  mode: "chat",
};
/** "Develop hook and script" before publishing, "Repurpose" after. */
export function developAsk(i: Pick<ContentItem, "id" | "title" | "platform" | "status">) {
  return i.status === "published"
    ? {
        label: "Repurpose",
        message: `Suggest 3 ways to repurpose my published piece "${i.title}" (${platformLabel(i.platform) ?? "platform not set"}) for other platforms. Add them to the pipeline as ideas with hooks.`,
        mode: "chat",
      }
    : {
        label: "Develop hook and script",
        message: `For my content item "${i.title}" (id k${i.id}, ${platformLabel(i.platform) ?? "platform not set"}): write 3 stronger hook options and a tight script or outline, then save the best hook and the script on the item.`,
        mode: "chat",
      };
}

// ---------- Changes ----------

const isItems = (url: string) => url === ITEMS_URL || url.startsWith(`${ITEMS_URL}?`);

function patchItem(draft: CacheDraft, id: number, fn: (i: ContentItem) => ContentItem | null) {
  draft.update<ContentItem[]>(isItems, (list) =>
    Array.isArray(list)
      ? list.flatMap((i) => {
          if (i.id !== id) return [i];
          const next = fn(i);
          return next ? [next] : [];
        })
      : list,
  );
}

/** Saves fields optimistically. Resolves true once the server has them. */
export function updateItem(item: ContentItem, patch: Partial<ContentItem>): Promise<boolean> {
  return mutate<ContentItem>(`${ITEMS_URL}/${item.id}`, "PATCH", patch, {
    optimistic: (d) => patchItem(d, item.id, (i) => ({ ...i, ...patch })),
    toast: `Couldn't save ${quoted(item.title)}.`,
  }).then(
    () => true,
    () => false,
  );
}

/**
 * The fields a move to `stage` saves. Publishing dates the piece today when it has no date or a
 * later one: a publish date is when it went out, and a future one would count it in a month it
 * hasn't reached and show it on the Schedule as still to come. An earlier date is kept (logging a
 * piece that went out last week).
 */
export function movePatch(item: Pick<ContentItem, "publish_date">, stage: Stage, now: Date | null): Partial<ContentItem> {
  const patch: Partial<ContentItem> = { status: stage };
  if (stage !== "published" || !now) return patch;
  const today = localDay(now);
  if (!item.publish_date || item.publish_date.slice(0, 10) > today) patch.publish_date = today;
  return patch;
}

/** Moves a piece to a stage (movePatch); Undo puts back its stage and its date. */
export function moveItem(item: ContentItem, stage: Stage, now: Date | null = new Date()) {
  if (item.status === stage) return;
  const patch = movePatch(item, stage, now);
  // A planned date that publishing replaced is named, so the change isn't silent.
  const redated = patch.publish_date && item.publish_date ? `Publish date changed from ${shortDate(item.publish_date, now)} to today.` : undefined;
  void updateItem(item, patch).then((ok) => {
    if (ok && stage === "published")
      toast(`Published ${quoted(item.title)}`, {
        detail: redated,
        actions: [
          {
            label: "Undo",
            onClick: () => void updateItem({ ...item, ...patch }, { status: item.status, publish_date: item.publish_date }),
          },
        ],
      });
  });
}

export function removeItem(item: ContentItem) {
  deferCommit(`${ITEMS_URL}/${item.id}`, "DELETE", undefined, {
    optimistic: (d) => patchItem(d, item.id, () => null),
    toast: `Deleted ${quoted(item.title)}`,
    error: `Couldn't delete ${quoted(item.title)}.`,
  });
}

/** The quick add: shows on the board at once; the server's copy replaces it. */
export function createItem(fields: Partial<ContentItem> & { title: string; status: Stage }) {
  const now = sqliteNow();
  const draftItem: ContentItem = {
    id: -Date.now(),
    hook: null,
    topic: null,
    script: null,
    platform: null,
    publish_date: null,
    url: null,
    views: null,
    likes: null,
    comments: null,
    notes: null,
    project_id: null,
    created_at: now,
    updated_at: now,
    ...fields,
  };
  void mutate<ContentItem>(ITEMS_URL, "POST", fields, {
    optimistic: (d) => d.update<ContentItem[]>(isItems, (list) => (Array.isArray(list) ? [draftItem, ...list] : list)),
    toast: `Couldn't add ${quoted(fields.title)}.`,
  }).catch(() => undefined);
}

/** Engagement: likes and comments per view, as a percentage; null without views. */
export function engagement(i: Pick<ContentItem, "views" | "likes" | "comments">): number | null {
  if (!i.views) return null;
  return (((i.likes ?? 0) + (i.comments ?? 0)) / i.views) * 100;
}

export const stageIndex = (s: Stage) => STAGES.indexOf(s);

