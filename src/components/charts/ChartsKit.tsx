"use client";

import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { BarList } from "./BarList";
import { ChartFrame } from "./ChartFrame";
import { ColumnChart, type ColumnDatum } from "./ColumnChart";
import { LineChart, type LinePoint } from "./LineChart";
import { Sparkline } from "./Sparkline";
import { formatNumber } from "./scale";

// Sample data for the kit, fixed to Thursday Oct 8, 2026 so server and client render the same.
const TODAY = Date.UTC(2026, 9, 8);
const DAY_MS = 86_400_000;
const iso = (daysAgo: number) => new Date(TODAY - daysAgo * DAY_MS).toISOString().slice(0, 10);

/** Deterministic noise (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WEIGHT: LinePoint[] = (() => {
  const next = random(7);
  const out: LinePoint[] = [];
  for (let ago = 89; ago >= 0; ago--) {
    if (next() < 0.3 && ago > 0) continue; // skipped weigh-ins
    const plateau = ago > 30 && ago < 45 ? 0.35 : 0;
    const value = 73.3 + (ago / 89) * 1.6 + plateau + (next() - 0.5) * 0.8;
    out.push({ date: iso(ago), value: Math.round(value * 10) / 10 });
  }
  return out;
})();

const WEEKLY_OUTPUT: ColumnDatum[] = [
  [6, 9.5],
  [9, 12.2],
  [4, 6.1],
  [11, 14.8],
  [8, 11],
  [12, 16.4],
  [7, 10.2],
  [3, 4.1],
].map(([done, hours], i) => ({ x: iso(3 + 7 * (7 - i)), value: done, secondary: hours }));

const FOCUS: ColumnDatum[] = [5.5, 7.2, 3.1, 0, 6.8, 9.4, 8.1, 10.6, 7.7, 11.2, 9.8, 2.6].map((hours, i) => ({
  x: iso(3 + 7 * (11 - i)),
  value: hours,
}));

const BY_HOUR: ColumnDatum[] = [0, 0, 0, 0, 0, 0, 1, 2, 4, 6, 5, 3, 2, 4, 6, 7, 5, 3, 2, 4, 6, 9, 11, 5].map((n, h) => ({
  x: `${String(h).padStart(2, "0")}:00`,
  value: n,
}));

const USERS: LinePoint[] = [210, 236, 251, 290, 312, 348, 371, 380].map((value, i) => ({ date: iso(7 * (7 - i)), value }));
const REVENUE: LinePoint[] = [120, 120, 150, 150, 180, 180, 210, 240].map((value, i) => ({ date: iso(7 * (7 - i)), value }));

// Series that never move, for the flat-axis case.
const SEATS: LinePoint[] = Array.from({ length: 8 }, (_, i) => ({ date: iso(7 * (7 - i)), value: 5 }));
const DEFERRALS: ColumnDatum[] = Array.from({ length: 8 }, (_, i) => ({ x: iso(3 + 7 * (7 - i)), value: 0 }));

const hours = (v: number) => formatNumber(v, 1);
const dollars = (v: number) => `$${formatNumber(v)}`;

/** Every chart primitive with realistic data, for the dev kit page. */
export function ChartsKit() {
  return (
    <div className="flex flex-col gap-10">
      <ChartFrame title="Weight" window="Last 60 days" size="featured">
        <LineChart data={WEIGHT} label="Body weight" unit="kg" ema={7} xDomain={[iso(60), iso(0)]} goodDirection="down" />
      </ChartFrame>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <ChartFrame title="Weekly output" window="Last 8 weeks" size="featured">
          <ColumnChart
            data={WEEKLY_OUTPUT}
            label="Tasks done"
            period="week"
            partial
            goodDirection="up"
            secondary={{ label: "Hours tracked", unit: "h", format: hours }}
          />
        </ChartFrame>
        <section aria-labelledby="kit-time-by-project">
          <h2 id="kit-time-by-project" className="mb-3 flex h-6 items-center text-heading text-fg">
            Time by project
          </h2>
          <BarList
            label="Time by project"
            unit="h"
            format={hours}
            items={[
              { label: "ZamonPrep", value: 9.2, area: "copper", href: "/projects" },
              { label: "AI Engineering", value: 4.1, area: "violet", href: "/projects" },
              { label: "University", value: 2.6, area: "sea", href: "/projects" },
              { label: "Fitness", value: 1.5, area: "moss", href: "/fitness" },
              { label: "Not linked to a project", value: 0.6, area: "slate" },
            ]}
          />
        </section>
      </div>

      <div className="grid gap-10 lg:grid-cols-2">
        <ChartFrame title="Focus per week" window="Last 12 weeks">
          <ColumnChart data={FOCUS} label="Focus" period="week" partial unit="h" format={hours} goodDirection="up" />
        </ChartFrame>
        <ChartFrame title="When you work" window="Last 30 days" footnote="Peak at 22:00">
          <ColumnChart data={BY_HOUR} label="Tasks done" xTitle="Hour" />
        </ChartFrame>
      </div>

      <div className="grid gap-10 lg:grid-cols-2">
        <ChartFrame title="Users" window="Last 8 weeks">
          <LineChart data={USERS} label="Users" goodDirection="up" />
        </ChartFrame>
        <section aria-labelledby="kit-metrics">
          <h2 id="kit-metrics" className="mb-3 flex h-6 items-center text-heading text-fg">
            Metrics
          </h2>
          <ul className="flex flex-col">
            {[
              { name: "Users", value: "380", data: USERS },
              { name: "Revenue", value: "$240", data: REVENUE },
            ].map((m) => (
              <li key={m.name} className="grid h-9 grid-cols-[6rem_4rem_minmax(0,1fr)] items-center gap-3">
                <span className="text-ui text-fg-2">{m.name}</span>
                <span className="text-right text-ui font-medium text-fg tabular">{m.value}</span>
                <Sparkline data={m.data} />
              </li>
            ))}
          </ul>
          <div className="mt-6">
            <ChartFrame>
              <LineChart data={REVENUE} label="Revenue" format={dollars} zero goodDirection="up" />
            </ChartFrame>
          </div>
        </section>
      </div>

      <div className="grid gap-10 lg:grid-cols-2">
        <ChartFrame title="Seats" window="Last 8 weeks" size="featured" footnote="Unchanged for 8 weeks">
          <LineChart data={SEATS} label="Seats" />
        </ChartFrame>
        <ChartFrame title="Deferrals" window="Last 8 weeks" size="featured">
          <ColumnChart data={DEFERRALS} label="Deferrals" period="week" partial goodDirection="down" />
        </ChartFrame>
      </div>

      <div className="grid gap-10 md:grid-cols-3">
        <ChartFrame title="Loading" loading />
        <ChartFrame
          title="Empty"
          empty={{
            message: "No readings yet.",
            action: (
              <Button variant="ghost" icon={Plus}>
                Log reading
              </Button>
            ),
          }}
        />
        <ChartFrame title="Error" error="Couldn't load readings." onRetry={() => {}} />
      </div>
    </div>
  );
}
