"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { FileText, Upload, X } from "lucide-react";
import { openPanel } from "@/components/shell/Inspector";
import { useAssistantOffline } from "@/components/shell/useShell";
import { IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, FieldError, NativeSelect } from "@/components/ui/Field";
import { Icon, Spinner } from "@/components/ui/glyphs";
import { toast } from "@/components/ui/Toast";
import { cx, focusRing } from "@/components/ui/utils";
import { api, refreshAll, useNow } from "@/lib/client";
import { fmtTimer, monthDay, parseUtc, pluralize } from "@/lib/format";
import type { Course, DocumentRecord } from "@/lib/types";
import { courseLabel, courseName, importProblem, importResult, undoImport } from "./data";

/*
 * Syllabus import (docs/DESIGN.md §5.4). The dialog takes PDF, Word, photos and text, several at
 * once, checks type and size before anything is sent, and closes the moment Import is pressed.
 * Each file then reads in its own request, shown in the import tray under the header with a live
 * timer; when it finishes a toast says what came out, with Review (the import panel) and Undo.
 */

export const MAX_BYTES = 25 * 1024 * 1024;
export const ACCEPT = ".pdf,.docx,.txt,.md,.markdown,.html,.htm,image/png,image/jpeg,image/gif,image/webp";
const OK_EXT = /\.(pdf|docx|txt|md|markdown|html?|png|jpe?g|gif|webp)$/i;
const OK_MIME = /^(application\/pdf|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|text\/.+|image\/(png|jpeg|gif|webp))$/;

/** Why a file can't be imported, in the house error shape, or null. */
export function fileProblem(f: File): string | null {
  if (f.size > MAX_BYTES) return `Couldn't import ${f.name}: it's over 25 MB. Split it or export a smaller PDF.`;
  if (!OK_EXT.test(f.name) && !OK_MIME.test(f.type))
    return `Couldn't import ${f.name}: it isn't a PDF, Word file, photo or text. Export it as a PDF and try again.`;
  if (f.size === 0) return `Couldn't import ${f.name}: the file is empty. Choose the full file again.`;
  return null;
}

const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ---------- The import tray (module state, so reads survive panels and navigation) ----------

export type ImportJob = { id: string; name: string; startedAt: number };
let jobs: readonly ImportJob[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let seq = 0;

export function useImportJobs(): readonly ImportJob[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => jobs,
    () => jobs,
  );
}

/**
 * Starts one request per file. A single file can name its course; several are matched by content.
 * `force` reads a file again that is already imported (Import again on the "already imported" toast).
 */
export function startImport(files: readonly File[], courseId: number | null, opts: { force?: boolean } = {}) {
  for (const file of files) void importOne(file, files.length === 1 ? courseId : null, opts.force ?? false);
}

async function importOne(file: File, courseId: number | null, force: boolean) {
  const job: ImportJob = { id: `import-${++seq}`, name: file.name, startedAt: Date.now() };
  jobs = [...jobs, job];
  emit();
  const done = () => {
    jobs = jobs.filter((j) => j !== job);
    emit();
  };
  const retry = { label: "Retry", onClick: () => startImport([file], courseId, { force }) };
  try {
    const form = new FormData();
    form.append("file", file);
    if (courseId) form.append("course_id", String(courseId));
    if (force) form.append("force", "1");
    const res = await fetch("/api/syllabus", { method: "POST", body: form });
    const data = (await res.json().catch(() => ({}))) as DocumentRecord[] | { error?: string };
    if (!res.ok || !Array.isArray(data)) throw new Error(("error" in data && data.error) || `HTTP ${res.status}`);
    const doc = data[0];
    done();
    void refreshAll();
    if (!doc || doc.status === "failed") {
      toast.error(`Couldn't import ${file.name}.`, { detail: importProblem(doc?.error), actions: [retry] });
      return;
    }
    const course = await api<Course[]>("/api/data/courses").then(
      (all) => all.find((c) => c.id === doc.course_id) ?? null,
      () => null,
    );
    const name = course ? courseLabel(course) : file.name;
    // The same file again: nothing was read again, only prep planned for dated items that had none.
    // Import again reads it anyway.
    if (doc.already_imported) {
      const when = `It was imported into ${name} on ${monthDay(parseUtc(doc.created_at))}`;
      const p = doc.prep_planned;
      toast(`${file.name} is already imported.`, {
        detail: p
          ? `${when}, so it wasn't read again. Planned prep for ${pluralize(p.items, "item")} that had none${p.tasks ? `: ${pluralize(p.tasks, "prep task")} scheduled` : ""}.`
          : `${when}. Nothing changed.`,
        duration: 10_000,
        actions: [
          { label: "Review", onClick: () => openPanel("import", doc.id) },
          { label: "Import again", onClick: () => startImport([file], courseId, { force: true }) },
        ],
      });
      return;
    }
    const r = importResult(doc);
    const parts = [pluralize(r?.assessments_created.length ?? 0, "item"), pluralize(r?.memories_created.length ?? 0, "rule")];
    if (r?.prep_tasks_created?.length) parts.push(`${pluralize(r.prep_tasks_created.length, "prep task")} scheduled`);
    if (r?.undated.length) parts.push(`${r.undated.length} undated`);
    toast(`${name} imported.`, {
      detail: `${parts.join(", ")}.`,
      duration: 10_000,
      actions: [
        { label: "Review", onClick: () => openPanel("import", doc.id) },
        { label: "Undo", onClick: () => undoImport(doc, name) },
      ],
    });
  } catch (e) {
    done();
    toast.error(`Couldn't import ${file.name}.`, { detail: importProblem((e as Error).message), actions: [retry] });
  }
}

/** One row per file being read: "Reading CSC373-syllabus.pdf  0:24". */
export function ImportTray({ className }: { className?: string }) {
  const list = useImportJobs();
  const now = useNow(1000);
  if (!list.length) return null;
  return (
    <ul aria-live="polite" aria-label="Imports in progress" className={cx("flex flex-col", className)}>
      {list.map((j) => (
        <li key={j.id} className="flex h-9 items-center gap-3 text-ui text-fg-2">
          <Spinner className="text-fg-3" />
          <span className="min-w-0 truncate">Reading {j.name}</span>
          <span className="shrink-0 text-meta text-fg-3 tabular">{now ? fmtTimer(now.getTime() - j.startedAt) : ""}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------- The dialog ----------

export type ImportDialogProps = {
  open: boolean;
  onClose: () => void;
  courses: readonly Course[];
  /** Preset course (from a course's Inspector), else Detect. */
  courseId?: number | null;
  /** Files dropped on the page before the dialog opened. */
  initialFiles?: readonly File[];
};

export function ImportDialog(props: ImportDialogProps) {
  return props.open ? <ImportForm {...props} /> : null;
}

function ImportForm({ onClose, courses, courseId = null, initialFiles = [] }: ImportDialogProps) {
  const offline = useAssistantOffline();
  const [files, setFiles] = useState<File[]>(() => [...initialFiles]);
  const [target, setTarget] = useState(courseId ? String(courseId) : "");
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const problems = files.map(fileProblem);
  const blocked = offline || !files.length || problems.some(Boolean);

  const add = (list: FileList | null) => {
    if (!list?.length) return;
    const incoming = [...list];
    setFiles((fs) => [...fs, ...incoming.filter((f) => !fs.some((x) => x.name === f.name && x.size === f.size))]);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Import syllabus"
      submitLabel={files.length > 1 ? `Import ${files.length} files` : "Import syllabus"}
      submitDisabled={blocked}
      dirty={files.length > 0}
      onSubmit={() => {
        startImport(files, target ? Number(target) : null);
        onClose();
      }}
      footerStart={
        offline ? (
          <Link href="/settings#assistant" className={cx("rounded-sm text-ui text-fg-2 underline hover:text-fg", focusRing)}>
            Connect the assistant in Settings
          </Link>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {/* The dropzone takes the focus on open, so its ring shows where Enter or Space chooses files. */}
        <label
          tabIndex={0}
          data-autofocus=""
          data-touch=""
          onKeyDown={(e) => {
            // Enter or Space chooses files; ⌘↵ is left to the dialog, which imports them.
            if ((e.key === "Enter" || e.key === " ") && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              input.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDrag(false);
            add(e.dataTransfer.files);
          }}
          className={cx(
            "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-colors duration-150",
            drag ? "border-fg-3 bg-selected" : "border-edge hover:bg-hover",
            focusRing,
          )}
        >
          <Icon icon={Upload} size={20} className="text-fg-3" />
          <span className="text-ui font-medium text-fg">Drop syllabus files here, or choose files</span>
          <span className="max-w-80 text-meta text-fg-3">PDF, Word, a photo or screenshot, or text. Up to 25 MB each; several at once is fine.</span>
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => {
              add(e.target.files);
              e.target.value = "";
            }}
          />
        </label>

        {files.length > 0 && (
          <ul className="flex flex-col">
            {files.map((f, i) => (
              <li key={`${f.name}-${f.size}`} className="flex flex-col">
                <div className="flex min-h-9 items-center gap-2.5">
                  <Icon icon={FileText} className="text-fg-3" />
                  <span className="min-w-0 flex-1 truncate text-body text-fg">{f.name}</span>
                  <span className="shrink-0 text-meta text-fg-3 tabular">{sizeText(f.size)}</span>
                  <IconButton icon={X} label={`Remove ${f.name}`} size="sm" onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))} />
                </div>
                {problems[i] && <FieldError>{problems[i]}</FieldError>}
              </li>
            ))}
          </ul>
        )}

        {files.length <= 1 ? (
          <Field label="Course" hint="Leave on Detect to match or create the course from the syllabus.">
            <NativeSelect value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Detect</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {courseName(c) ? `${courseLabel(c)}, ${courseName(c)}` : courseLabel(c)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : (
          <p className="text-ui text-fg-3">Each file is matched to its course, and new courses are created.</p>
        )}
      </div>
    </Dialog>
  );
}

/**
 * The whole University page is a drop target: files dragged over it show a quiet overlay and
 * open the dialog on drop.
 */
export function usePageDrop(onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false);
  const latest = useRef(onFiles);
  useEffect(() => {
    latest.current = onFiles;
  });
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e) || document.querySelector("dialog:modal")) return;
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const overHandler = (e: DragEvent) => {
      if (hasFiles(e) && !document.querySelector("dialog:modal")) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e) || document.querySelector("dialog:modal")) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) latest.current(files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", overHandler);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", overHandler);
      window.removeEventListener("drop", drop);
    };
  }, []);
  return over;
}

