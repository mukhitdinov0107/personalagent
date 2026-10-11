"use client";

import { useState } from "react";
import { MessageSquare, Play } from "lucide-react";
import { AskButton } from "@/components/assistant/AskButton";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Textarea } from "@/components/ui/Field";
import { StatusCircle } from "@/components/ui/glyphs";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState } from "@/components/ui/States";
import { cx, focusRing, quoted } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import type { Experiment, Project } from "@/lib/types";
import { monthDay } from "./OverviewTab";
import { capitalize, experimentAsk } from "./project";
import { todayIso, updateExperiment } from "./workspace";

const DAY_MS = 86_400_000;
const GROUPS = [
  { key: "running", label: "Running", match: (e: Experiment) => e.status === "running" },
  { key: "planned", label: "Planned", match: (e: Experiment) => e.status === "planned" },
  { key: "concluded", label: "Concluded", match: (e: Experiment) => e.status === "done" || e.status === "abandoned" },
];

/**
 * Experiments (§5.6): hypothesis, then result, then learning. Running, Planned, Concluded. Start
 * sets the start day; Conclude asks for the result and what was learned.
 */
export function ExperimentsTab({
  project: p,
  experiments,
  onNew,
  onEdit,
}: {
  project: Project;
  experiments: Experiment[];
  onNew: () => void;
  onEdit: (e: Experiment) => void;
}) {
  const [concluding, setConcluding] = useState<Experiment | null>(null);
  return (
    <>
      <div className="mb-6 flex items-center justify-end gap-2">
        <AskButton size="sm" variant="ghost" icon={MessageSquare} ask={experimentAsk(p)}>
          Suggest an experiment
        </AskButton>
        <Button variant="primary" size="sm" onClick={onNew}>
          New experiment
        </Button>
      </div>
      {experiments.length === 0 ? (
        <EmptyState size="section" title="No experiments yet." />
      ) : (
        <div className="flex flex-col gap-8">
          {GROUPS.map((g) => {
            const rows = experiments.filter(g.match);
            if (!rows.length) return null;
            return (
              <section key={g.key} aria-labelledby={`exp-${g.key}`}>
                <h3
                  id={`exp-${g.key}`}
                  className="mb-1 flex h-8 items-center gap-1.5 border-b border-line text-ui font-semibold text-fg"
                >
                  {g.label}
                  <span className="font-normal text-fg-3 tabular">{rows.length}</span>
                </h3>
                <ul className="flex flex-col gap-0.5">
                  {rows.map((e) => (
                    <ExperimentRow key={e.id} experiment={e} onEdit={() => onEdit(e)} onConclude={() => setConcluding(e)} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {concluding && <ConcludeDialog experiment={concluding} onClose={() => setConcluding(null)} />}
    </>
  );
}

function ExperimentRow({
  experiment: e,
  onEdit,
  onConclude,
}: {
  experiment: Experiment;
  onEdit: () => void;
  onConclude: () => void;
}) {
  const now = useNow(60_000);
  const running = e.status === "running";
  const day =
    running && e.started_at && now
      ? Math.max(1, Math.floor((now.getTime() - new Date(`${e.started_at.slice(0, 10)}T00:00`).getTime()) / DAY_MS) + 1)
      : null;
  const meta = [
    capitalize(e.kind),
    e.channel,
    e.started_at && `started ${monthDay(e.started_at.slice(0, 10))}`,
    day && `day ${day}`,
    e.ended_at && `ended ${monthDay(e.ended_at.slice(0, 10))}`,
    e.status === "abandoned" && "abandoned",
  ].filter(Boolean) as string[];
  return (
    <li className="group/exp -mx-2 grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-x-3 rounded-md px-2 py-2.5 hover:bg-hover max-md:grid-cols-[20px_minmax(0,1fr)]">
      <span className="flex h-5 items-center">
        <StatusCircle
          status={running ? "in_progress" : e.status === "done" ? "done" : e.status === "abandoned" ? "cancelled" : "todo"}
          title={e.hypothesis}
        />
      </span>
      <div className="min-w-0">
        <button
          type="button"
          onClick={onEdit}
          className={cx("rounded-sm text-left text-body font-medium text-fg hover:underline max-md:text-touch", focusRing)}
        >
          {e.hypothesis}
        </button>
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-meta text-fg-3">
          {meta.map((m) => (
            <span key={m}>{m}</span>
          ))}
        </p>
        {e.metric && (
          <p className="mt-1.5 text-ui text-fg-2">
            <span className="text-fg-3">Success if </span>
            {e.metric}
          </p>
        )}
        {e.result && (
          <p className="mt-1 text-ui text-fg-2">
            <span className="text-fg-3">Result </span>
            {e.result}
          </p>
        )}
        {e.learning && (
          <p className="mt-1 text-ui text-fg-2">
            <span className="text-fg-3">Learned </span>
            {e.learning}
          </p>
        )}
      </div>
      <div className="flex shrink-0 gap-2 max-md:col-start-2 max-md:mt-2">
        {e.status === "planned" && (
          <Button
            size="sm"
            icon={Play}
            onClick={() =>
              updateExperiment(e, { status: "running", started_at: todayIso() }, `Started ${quoted(shorten(e.hypothesis))}`)
            }
          >
            Start
          </Button>
        )}
        {running && (
          <Button size="sm" onClick={onConclude}>
            Conclude…
          </Button>
        )}
      </div>
    </li>
  );
}

const shorten = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);

/** Asks for the result and the learning, then ends the experiment (§5.6). */
function ConcludeDialog({ experiment: e, onClose }: { experiment: Experiment; onClose: () => void }) {
  const [result, setResult] = useState(e.result ?? "");
  const [learning, setLearning] = useState(e.learning ?? "");
  const [outcome, setOutcome] = useState<"done" | "abandoned">("done");
  return (
    <Dialog
      open
      onClose={onClose}
      title="Conclude experiment"
      submitLabel="Conclude experiment"
      dirty={result !== (e.result ?? "") || learning !== (e.learning ?? "")}
      onSubmit={() => {
        updateExperiment(
          e,
          { status: outcome, ended_at: todayIso(), result: result.trim() || null, learning: learning.trim() || null },
          `Concluded ${quoted(shorten(e.hypothesis))}`,
        );
        onClose();
      }}
    >
      <div className="flex flex-col gap-4">
        <p className="text-ui text-fg-2">{e.hypothesis}</p>
        <Field label="Outcome">
          <Segmented
            label="Outcome"
            value={outcome}
            onChange={setOutcome}
            options={[
              { value: "done", label: "Ran to the end" },
              { value: "abandoned", label: "Abandoned" },
            ]}
          />
        </Field>
        <Field label="Result" hint={e.metric ? `Success if ${e.metric}` : undefined}>
          <Textarea data-autofocus="" value={result} onChange={(ev) => setResult(ev.target.value)} />
        </Field>
        <Field label="What we learned">
          <Textarea
            value={learning}
            placeholder="What this changes about the plan"
            onChange={(ev) => setLearning(ev.target.value)}
          />
        </Field>
      </div>
    </Dialog>
  );
}
