"use client";

import { useState, type MouseEvent } from "react";
import { ChevronDown, Minus, Plus } from "lucide-react";
import { Button, IconButton } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { LevelPips } from "@/components/ui/Progress";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import type { Skill } from "@/lib/types";
import { stepSkill } from "./actions";

/*
 * Skills (§5.8): grouped by area and sorted by the gap to target (or by name). LevelPips show the
 * level against the target; hover or focus reveals − and +, clamped 0–5. A row opens its form.
 */

type Sort = "gap" | "name";
const gap = (s: Skill) => Math.max(0, s.target_level - s.level);

export function Skills({ skills, onEdit, onNew, className }: { skills: Skill[]; onEdit: (s: Skill) => void; onNew: () => void; className?: string }) {
  const [sort, setSort] = useState<Sort>("gap");
  const order = (a: Skill, b: Skill) => (sort === "gap" ? gap(b) - gap(a) : 0) || a.name.localeCompare(b.name);
  const groups = new Map<string, Skill[]>();
  for (const s of [...skills].sort(order)) {
    const area = s.area?.trim() || "Other";
    groups.set(area, [...(groups.get(area) ?? []), s]);
  }
  const ranked = [...groups.entries()].sort(([a, x], [b, y]) =>
    sort === "gap" ? Math.max(...y.map(gap)) - Math.max(...x.map(gap)) || a.localeCompare(b) : a.localeCompare(b),
  );

  return (
    <section aria-labelledby="skills-title" className={cx("min-w-0", className)}>
      <SectionHeader
        id="skills-title"
        title="Skills"
        count={skills.length}
        action={
          skills.length > 1 && (
            <Menu
              label="Sort skills"
              placement="bottom-end"
              trigger={
                <Button variant="ghost" size="sm" flush="end">
                  {sort === "gap" ? "By gap" : "By name"}
                  <Icon icon={ChevronDown} size={12} className="text-fg-3" />
                </Button>
              }
            >
              <MenuItem checked={sort === "gap"} onSelect={() => setSort("gap")}>
                By gap
              </MenuItem>
              <MenuItem checked={sort === "name"} onSelect={() => setSort("name")}>
                By name
              </MenuItem>
            </Menu>
          )
        }
      />
      {skills.length === 0 ? (
        <EmptyState
          size="section"
          title="Add the skills you're building and the level you're aiming for."
          action={
            <Button variant="ghost" size="sm" onClick={onNew}>
              Add skill
            </Button>
          }
        />
      ) : (
        <>
          {ranked.map(([area, list]) => (
            <div key={area} className="mb-3">
              <h3 className="flex h-8 items-center text-ui font-semibold text-fg-2 max-md:h-11">{area}</h3>
              <ul aria-label={`${area} skills`}>
                {list.map((s) => (
                  <SkillRow key={s.id} skill={s} onEdit={() => onEdit(s)} />
                ))}
              </ul>
            </div>
          ))}
          <Button variant="ghost" size="sm" icon={Plus} onClick={onNew} flush="start">
            Add skill
          </Button>
        </>
      )}
    </section>
  );
}

const own = (run: () => void) => (e: MouseEvent) => {
  e.stopPropagation();
  run();
};

function SkillRow({ skill: s, onEdit }: { skill: Skill; onEdit: () => void }) {
  return (
    <li
      onClick={onEdit}
      className={cx(
        "group/skill relative -mx-3 grid h-9 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-3 max-md:h-11",
        "bg-(--row-bg) [--row-bg:var(--surface)] hover:[--row-bg:var(--hover)] focus-within:[--row-bg:var(--hover)]",
        "transition-colors duration-150 hover:duration-0",
      )}
    >
      <button type="button" onClick={own(onEdit)} title={s.name} className="min-w-0 truncate rounded-sm text-left text-body text-fg focus-ring">
        {s.name}
      </button>
      {/* "1 → 4" already says the gap. The stepper opens just left of the pips, over the name
          column's free end, so the pips and "2 → 4" stay readable while stepping. */}
      {/* min-w keeps the pips on one left edge when a row at its target reads "4", not "1 → 4". */}
      <span className="relative flex min-w-32 items-center">
        <span
          className={cx(
            "absolute inset-y-0 right-full mr-1 flex items-center gap-0.5 bg-(--row-bg) pl-1",
            "pointer-events-none opacity-0 group-focus-within/skill:pointer-events-auto group-focus-within/skill:opacity-100",
            "group-hover/skill:pointer-events-auto group-hover/skill:opacity-100 [@media(hover:none)]:hidden",
          )}
        >
          <IconButton size="sm" icon={Minus} label={`Lower ${s.name} level`} disabled={s.level <= 0} onClick={own(() => stepSkill(s, -1))} />
          <IconButton size="sm" icon={Plus} label={`Raise ${s.name} level`} disabled={s.level >= 5} onClick={own(() => stepSkill(s, 1))} />
        </span>
        <LevelPips level={s.level} target={s.target_level} showText />
      </span>
    </li>
  );
}
