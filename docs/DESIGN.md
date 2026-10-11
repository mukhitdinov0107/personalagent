# Personal OS: final design spec ("Calm Day")

Status: design of record for the 2026-10 UI/UX redesign. Synthesized from three competing directions (instrument, calm-day, mission-control) scored by a three-judge panel. The base is calm-day. From mission-control it takes the fit check and proposed block, the single Inspector host, the page templates, the control-boundary token and the 48px header bar. From instrument it takes deterministic ⌘K quick-add, the "what fits" popover, the TaskRow grid, the reason-override order, the badge whitelist and the speed plumbing. Every judge must-fix is closed; §7.5 traces each one to the section that closes it.

Errata (Wave 2, folded in below to match the shipped shared components): `--nav-hover` light value and the new `--token` (§2.1, §8.2); `--sh-now` dark as `0 0 #0000` and the outline focus ring (§2.8, §8.2); the filled Stop glyph (§2.10); palette matching, headings, token fill and no-match ↵ (§3.5); Inbox keys (§3.6); the rail timer and completion state (§3.7); IconButton `danger` and `iconClassName` (§4.1); Dialog Esc while discarding (§4.11); Now block padding, FitStrip layers, FitsPopover rows and the spine's utility rows (§4.18); decided receipts and the trace edge (§4.19).

Errata (round 1 of the route reviews, folded in below): focus labels Done and End session, the stop toast with Undo and the mini-player off Today (§3.7); `usePageTopBarNew` and the keyboard dock (§3.9); the single-key shortcuts setting (§3.10); `DemotePrimary` for law 3 (§4.1, §4.18); TimeField, DateInput validity and `MiniMonth fill` (§4.2); invalid fields hold a Dialog's save (§4.11); ProgressPie, BulletBar halo and HeatGrid keys, toggle and fill (§4.15); `niceScale` and the ColumnChart secondary line (§4.17); the planned Now task, overrun sentences, focus return and the spine's running rows (§4.18); `signalActions` (§4.19); EntityForm toasts, `onSaved` and datetime (§4.20); page sketches in §5.1, §5.3–§5.5, §5.7, §5.8 and §5.10–§5.14.

Errata (round 2 of the route reviews, folded in below): an Ask ▾ with one prompt is a plain button (§3.3); ask runs name their subject and keep the id in an `[Ask: …]` marker (§3.8); TaskRow never shows "Moves …" and `finishedDay` (§4.7, §5.2); HeatGrid `fill` in a row (§4.15, §5.7); the plan slot's 15-minute floor, later task blocks as soft commitments and the terminator's contrast (§4.18); a workout already on today answers the gap (§5.1, §5.10); Not today on an overdue task, Upcoming and the Logbook's weeks (§5.2); the Decisions dot and Add memory's default weight (§5.6, §5.13); System notifications in the Settings sketch (§5.14); the `decimal-hours` lint rule (§7.2).

Errata (round 3 of the route reviews, folded in below): the phone + follows the page's N (§3.9); sheets clear the top and side insets and ride above the iOS keyboard (§3.9); a touch Popover focuses its panel (§4.10); a save that leaves a Dialog open focuses the first invalid field (§4.11); the task date picker is a sheet on phones (§4.2); forced colors keep data fills, the Now line, selected options, input edges and only struck titles struck (§4.3, §4.6, §4.15, §7.4); the RankingPopover's calendar figure and 320px width (§4.18); the approval line has no period (§5.1). Shared components, round 3: Undo of a focus Done resumes the session (§3.7); Button `fluid` (§4.1); the calendar's forced-color fills (§4.15); the 10-minute trim floor and what a too-short window offers, commitments drawn whole in two lanes with a tick each, the proposed block always inside the strip, and the spine's clash line with Re-plan from now (§4.18); failed receipts keep their reason and offer the page to fix it (§4.19); Upcoming's Next week (§5.2); University's calendar weeks (§5.4); goal health's grace only with nothing done, and workouts in one rule (§5.7, §5.12); the Assistant's status line and chip focus rings (§5.11). Round 3 follow-ups: a touch Dialog rests focus on its panel (§4.11); the term strip's forced-color fills (§4.15); the spine's terminator in time order and "Nothing else planned today." (§4.18); EntityForm's `draft` and one `NewParam` for every page (§4.20); one habit write with Undo for Today, Goals and the Inspector (§5.1, §5.7); the calendar's "Couldn't load tasks." while the rail is hidden (§5.3); the content board's ring room (§5.9).

Errata (round 4 of the route reviews, folded in below): the shell is clipped and the pane's scroll region is the containing block for page text, with a root-scroll gate in the audit (§3.1, §7.3); page-level DOM lookups see only the route on screen, never a route the router keeps hidden (§3.1); the sidebar player's one-row form only on Today (§3.7); the palette's New idea row files in place (§3.5); Inbox nudge actions in flow under the body (§3.6); an already-decided approval is told by the 404 status, not the message (§4.19); shared components, round 4: the calendar rail keyed to the page's width, not the window's (§2.11, §5.3); `useData`'s `errorStatus` (§3.11); a Dialog and a Popover keep their own primary inside a demoted region (§4.1); one workout-gap prompt, drafted, for Today, Fitness, the Inbox and the palette (§3.6, §4.19); `/api/fitness` `workoutToday` (§5.10); content menus say Open, not Edit (§5.9); the Settings sketch's Name line (§5.14). Round 4 follow-ups: row focus rings clear their text (§4.8); the composer's ring on keyboard focus only and a labeled Copy reply on touch (§5.11).

Scope: every route in `src/app`, every component in `src/components`, `globals.css`, `next.config.ts`, plus a small, phased set of server changes (§8.3). Verified facts this spec relies on:

- lucide-react is 1.53.0 and all icon names below exist in it (§2.10). It has no brand icons.
- `devIndicators: false` is valid per `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/devIndicators.md`.
- The generic `/api/data/metrics` already accepts `date` and `note`.
- Day state is a JSON setting (`profile.ts`), so new fields need no schema change.
- `priority.ts:92` emits `deferred N×`.
- There are about 109 `!` utility overrides across 32 files.

---

## 1. Design thesis

Personal OS answers one question, many times a day: **"Given everything I have going on, what should I do right now, and does it fit before my next commitment?"** The user is a CS student who also runs ZamonPrep, studies AI engineering, publishes videos and trains. They open the app about 15 times a day on a Mac, usually for a few seconds between commitments, and sometimes on a phone. Each glance has to:

- answer in under a second;
- let them capture, complete or start focus in **one** action;
- lower their anxiety rather than add to it.

**The day is the spine.** Today is a vertical agenda that hangs off a time gutter. A 2px blue **Now line** marks the present moment with the live time printed in the gutter. Directly under it hangs the **Now block**: the one task to do now, why it ranks first, and a to-scale **fit strip**. The strip draws the task as a proposed block running from now to now plus its estimate, next to the next fixed commitment. If the task overruns, the strip shows it in amber, a sentence says so, and the primary button offers a trimmed session ("Start 45 min"), so they never have to do the arithmetic. Every other module (Tasks, Calendar, University, Fitness and the rest) is a different view of the same time.

**Boldness is spent once.** The Now line and Now block are the signature. They hold the only display-size type in the app (28px), the only raised in-flow surface, and nearly all of the accent. **If a pixel is blue, it is happening now.** The only other uses of blue are the focus ring and text selection, which also mean "you are here, now."

Everything else is quiet, disciplined greyscale. Two luminance planes separate chrome from work. Hierarchy comes from type weight and size. Metadata sits in aligned columns or plain sentences, never pills. The assistant is a named colleague ("the assistant") that does work and leaves receipts; it never wears a sparkle.

**Why blue.** It sits at hue ≈212°, not the indigo default (≈243°). It is the macOS system accent the user already lives in. It reads as daylight, which suits a day planner. No life-area color is blue, so the now-line never collides with an event.

**Ten laws (enforced by lint and the rendered audit in §7):**

1. The app has exactly one display-size element: the Now title (28px, Today on desktop). Page titles are 15px.
2. Accent means now (§2.2). Primary buttons are inverted neutral. Links, tabs, switches, progress and charts are neutral.
3. At most one raised in-flow element per page, and at most one primary button per view.
4. Metadata never goes in pills. It goes in fixed columns, in one context line with at most two facts, or in a sentence.
5. Every object appears once per page.
6. Every data change is optimistic. Undo is offered wherever the API allows it. `window.confirm` is banned.
7. Capture, complete and start focus each take one action from every surface, on desktop and on touch.
8. Red marks only overdue or due-today items, on the item itself. Chrome never shows red or amber counts. Deferral counts are neutral text.
9. Structure encodes information: vertical position is time, column is property, the ring is status and priority, dashed means proposed.
10. Mobile is designed as its own layout, not squeezed from desktop. It has no horizontal scroll, 44px targets and 16px inputs.

---

## 2. Tokens

### 2.1 Color: planes, state, text, status

There are two planes. **Canvas** is the window and sidebar (chrome). **Surface** is the content pane (work). Every hover and selected token is a **solid color per plane** (no alpha overlays), so contrast is computed once and holds everywhere. All ratios below are WCAG 2.x, computed with `scratchpad/final/cr2.py`.

**Planes and state (solid)**

| Token | Dark | Light | Used for |
|---|---|---|---|
| `--canvas` | `#141413` | `#F3F3F1` | Window, sidebar, mobile safe areas |
| `--surface` | `#1A1A19` | `#FFFFFF` | Content pane, pushed Inspector |
| `--sunk` | `#1F1F1E` | `#F6F6F4` | Segmented track, approval banner, skeleton blocks, Kbd |
| `--field` | `#1F1F1E` | `#FFFFFF` | Input and textarea fill |
| `--raised` | `#232322` | `#FFFFFF` | Now block, Up next block (workspace), menus, popovers, dialogs, palette, toasts, overlay Inspector, board cards |
| `--hover` | `#222221` | `#F4F4F2` | Hover on surface |
| `--selected` | `#2A2A28` | `#ECECE9` | Selected or keyboard-cursor row on surface |
| `--nav-hover` | `#1C1C1B` | `#EEEEEB` | Hover on canvas (sidebar). Light sits between canvas and nav-selected, so a hovered row never passes for the selected one beside it (fg-2 7.76, fg-3 5.11). |
| `--nav-selected` | `#252523` | `#E4E4E1` | Active sidebar row |
| `--menu-selected` | `#2C2C2A` | `#ECECE9` | Highlighted item on raised (menus, palette) |
| `--token` | `#3A3A39` | `#ECECE9` | Parse-token highlight in capture (§3.5): `--selected`'s value in light, `--line-strong`'s in dark, where `--selected` on raised is 1.1:1 |
| `--line` | `rgba(255,255,255,.08)` | `rgba(0,0,0,.08)` | Hairlines and dividers (decorative) |
| `--line-strong` | `#3A3A39` | `#D9D9D7` | Secondary-button ring, spine rail, progress track (decorative) |
| `--edge` | `#706F69` | `#8A8983` | **Every control boundary**: inputs, segmented tracks, switch off-track, empty heat cells. Ratios: dark 3.46 on surface, 3.27 on sunk/field, 3.12 on raised, 3.66 on canvas. Light 3.51 on surface/field/raised, 3.24 on sunk, 3.16 on canvas. All ≥3:1, which satisfies WCAG 1.4.11. |
| `--scrim` | `rgba(0,0,0,.55)` | `rgba(20,20,18,.28)` | Behind dialogs and the palette |

**Text**

| Token | Dark | Light | Rule |
|---|---|---|---|
| `--fg` | `#EDEDEA` | `#1C1C1A` | Primary text, values |
| `--fg-2` | `#B4B3AD` | `#4A4944` | Secondary text, nav labels, reason sentences |
| `--fg-3` | `#9A9993` | `#65645E` | Meta, counts, placeholders. **This is the floor for any text that carries information.** |
| `--fg-4` | `#6B6A64` | `#9C9B95` | Decoration and disabled only. **Never information.** |

**Text contrast by surface** (dark / light):

| Pair | surface | canvas | raised | selected | nav-selected | menu-selected |
|---|---|---|---|---|---|---|
| fg | 14.85 / 17.07 | 15.71 / 15.36 | 13.41 / 17.07 | 12.26 / 14.42 | 13.09 / 13.40 | 11.93 / 14.42 |
| fg-2 | 8.29 / 9.02 | 8.77 / 8.12 | 7.48 / 9.02 | 6.84 / 7.62 | 7.31 / 7.08 | 6.66 / 7.62 |
| fg-3 | 6.10 / 5.94 | 6.45 / 5.34 | 5.51 / 5.94 | 5.03 / 5.01 | 5.38 / 4.66 | 4.90 / 5.01 |
| fg-4 (non-info) | 3.21 / 2.79 | 3.40 / 2.51 | 2.90 / 2.79 | 2.65 / 2.35 | n/a | n/a |

**Accent and status**

| Token | Dark | Light | Contrast (dark / light) |
|---|---|---|---|
| `--accent` | `#5CA4F5` | `#1C66C9` | on surface 6.70 / 5.54; on canvas 7.10 / 4.98; on raised 6.06 / 5.54 |
| `--accent-subtle` | `#232D38` | `#E8EFFA` | accent on it 5.38 / 4.79; fg on it 11.90 / 14.76 |
| `--accent-faint` | `#314A66` | `#B0C9EC` | Decorative only: calendar now-line continuation |
| `--on-accent` | `#141413` | `#FFFFFF` | on accent 7.10 / 5.54 (today date pill) |
| `--good` / `--good-subtle` | `#5DBE83` / `#233128` | `#1C7A44` / `#E9F4EC` | 7.60 / 5.36 on surface; on its subtle 5.94 / 4.75 |
| `--warn` / `--warn-subtle` | `#E3A646` / `#362E1F` | `#965A06` / `#FBF1E1` | 8.14 / 5.58; on subtle 6.26 / 4.99 |
| `--bad` / `--bad-subtle` | `#F06C64` / `#382524` | `#C1352B` / `#FCEBE9` | 5.83 / 5.51; on subtle 4.82 / 4.77 |
| `--danger` / `--on-danger` | `#B4302A` / `#FFFFFF` | same | 6.18. Used only for confirm-delete and approve-delete fills. |
| `--primary` / `--on-primary` | `#EDEDEA` / `#141413` | `#1C1C1A` / `#FFFFFF` | 15.71 / 17.07 (inverted neutral primary button) |

Meaning is fixed:
- **good**: done, on track, positive delta.
- **warn**: due tomorrow or within 2 days, at risk, fit overrun, focus over time.
- **bad**: overdue or due today, off track, errors, destructive actions.

White text never sits on good, warn or bad.

### 2.2 Accent budget (exhaustive)

Accent may appear **only** in the places below.

1. **Today spine:** the Now line (2px), the live time in the gutter, and the 8px rail dot.
2. **Fit strip:** the proposed block (1px dashed accent outline on `--accent-subtle`) and the elapsed focus segment (solid accent).
3. **Running focus:** the 2px progress line on the focus player and mobile mini-player, the 6px "focusing" dot, the StatusCircle half-pie when a session is running on that task, and the "Focusing 23:14" row-reason override.
4. **Calendar:** today's 2px now-line and dot, the `--accent-faint` continuation across other days, the gutter now-time label, today's date pill, and the 1px today marker on the University term strip.
5. **Focus ring:** `:focus-visible`.
6. **Text selection** (`::selection` uses `--accent-subtle`) and the input caret.

**Never accent:** buttons, links (use fg with an underline), nav, tabs, segmented controls, switches, progress bars, every chart mark (including the current period), unread dots (fg), attention dots, input borders, badges, assistant plan blocks (neutral dashed), and any column wash. The sidebar and header chrome stay greyscale except for the running-focus readout (item 3).

The rendered audit (§7.3) fails any page where accent-colored pixels exceed 3% of the viewport.

### 2.3 Area colors (life areas)

Area color is **identity**, never state. It appears in four forms only:
- an 8px dot next to a project or course name;
- a 6px inline dot in context lines;
- a 3px bar plus tinted fill on calendar blocks and the fit strip's commitment segment;
- a bar fill in "Time by project".

Text inside lists is never area-colored. No area hue is blue.

| Area | Mapping | Dark bar / fill / text | Light bar / fill / text | bar on surface (d / l) | text on fill (d / l) |
|---|---|---|---|---|---|
| `sea` | University, courses, `class` events | `#46B3B0` / `#1D3332` / `#A3DBD8` | `#1A8582` / `#E2F2F1` / `#0B5250` | 6.91 / 4.45 | 8.70 / 7.79 |
| `copper` | Startup (ZamonPrep) | `#E0954E` / `#3A2C1F` / `#F2C69D` | `#BE6716` / `#FBEDDF` / `#743C08` | 7.11 / 4.08 | 8.55 / 7.64 |
| `violet` | Learning (AI Engineering) | `#A68DE2` / `#2D283C` / `#D3C6F2` | `#7A5BC1` / `#EFEAF9` / `#46307F` | 6.24 / 5.13 | 8.87 / 8.95 |
| `rose` | Content (YouTube) | `#E07396` / `#3B2530` / `#F2B6C8` | `#BF4470` / `#FAE7EE` / `#782140` | 5.86 / 4.91 | 8.24 / 8.48 |
| `moss` | Fitness, workouts | `#8FB357` / `#283120` / `#C8DEA2` | `#5B8628` / `#ECF3E2` / `#375415` | 7.26 / 4.30 | 9.30 / 7.57 |
| `slate` | Personal, other, synced events with no area | `#8F8E88` / `#2A2A28` / `#C6C5BF` | `#787772` / `#EFEFED` / `#474641` | 5.30 / 4.49 | 8.31 / 8.21 |

**Mapping** lives in `src/lib/area.ts` and needs no schema change:
- `project.kind`: university → sea, startup → copper, learning → violet, content → rose, personal → slate.
- Fitness and workouts → moss.
- Courses → sea.
- Goals by `area`: education → sea, business → copper, career → violet, brand → rose, health → moss, personal → slate.
- ICS calendar sources default to slate. Events of kind `class` are sea.

### 2.4 Data, heat and calendar tokens

| Token | Dark | Light | Use |
|---|---|---|---|
| `--chart-ink` | `#CFCEC8` (11.04) | `#3A3936` (11.55) | Every single-series line and column |
| `--heat-1..4` | `#3A3A38` `#5E5E5B` `#8E8D88` `#C9C8C3` | `#E3E3E0` `#BDBCB7` `#8A8984` `#4A4944` | The **only** frequency ramp (habits, training, activity). Neutral luminance. |
| heat empty | transparent + 1px inset `--edge` | same | Missed day, visible at ≥3.16:1 |
| `--grid-hour` | `#2A2A29` | `#ECECEA` | Calendar hour lines |
| `--grid-half` | `#222221` | `#F5F5F3` | Calendar half-hours and day separators |
| `--weekend` | `#1D1D1C` | `#FAFAF9` | Weekend column wash |

Charts never use gradients or area fills. A comparison series is `--fg-4` dashed `4 3`. Gridlines are `--line` dashed `2 4`. Categorical breakdowns use area bars. Deltas are colored by meaning (good or bad) **and** always carry an arrow icon and a sign.

### 2.5 Typography

**Font: the native system stack. No webfont is loaded.**
- Delete the `next/font/google` Geist and Geist_Mono imports from `layout.tsx`.
- Delete the `--font-geist-*` variables.

```css
--font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI",
             system-ui, Roboto, "Helvetica Neue", Arial, sans-serif;
--font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
```

**Loading:** none. SF Pro ships with macOS, so there is zero CLS and zero FOUT, and the OS switches automatically between Text and Display optical sizes at about 20pt. `BlinkMacSystemFont` must come **before** `system-ui`; Chrome otherwise renders 600 as Regular. This choice is defensible because the product is an OS for a Mac, and its identity comes from the layout (the hanging time gutter), not from a font.

**Mono** is used only for fenced and inline code in assistant replies. Times, scores, IDs and labels never use mono.

**Weights:** 400, 500 and 600. Never 700. Font weight never changes on hover or selection.

**Scale: seven sizes, plus the platform-mandated 16px for touch inputs.**

| Tailwind class | Size / line | Weight | Tracking | Exactly where |
|---|---|---|---|---|
| `text-caption` | 11 / 14 | 500 | +0.01em | Kbd, chart axis ticks, calendar hour labels, mini-month, mobile tab labels. Never content. |
| `text-meta` | 12 / 16 | 400 (500 for field and group labels) | 0 | Context lines, timestamps, tick labels, field labels, hints, badges |
| `text-ui` | 13 / 18 | 400 (500 for nav, buttons, tabs) | 0 | **Everything the app authors**: nav, buttons, menus, column values, readouts, reason sentences, settings descriptions |
| `text-body` | 14 / 20 | 400 (500 for emphasized titles) | 0 | **Everything the user authored**: task, event, goal, habit, memory and card titles, and input values on desktop |
| `text-heading` | 15 / 20 | 600 | −0.005em | Page title in the header bar, section h2, dialog titles, palette input (at 400) |
| `text-reading` | 15 / 24 | 400 | 0 | Long-form prose: assistant replies, descriptions, script, notes (max 68ch) |
| `text-touch` | 15 / 22 | 400 | 0 | Mobile row titles and mobile body (same 15 step) |
| `text-input-touch` | 16 / 22 | 400 | 0 | Inputs below 768px only (prevents iOS zoom) |
| `text-title` | 20 / 26 | 600 | −0.012em | Inspector entity title, task composer title, mobile Now title |
| `text-stat` | 20 / 24 | 500 | −0.01em, tabular | KPI values, the running timer in the Now block |
| `text-display` | 28 / 34 | 600 | −0.02em | **Now title on desktop. Nothing else, anywhere.** |

**The 13 vs 14 rule:** the app's words are 13px; the user's words are 14px. Long prose is 15/24. Lint bans every default Tailwind size (`text-xs` through `text-9xl`) and every arbitrary `text-[…]`.

Other rules:
- Nothing is uppercase, ever. That includes calendar weekdays ("Mon 5"). `uppercase` and `tracking-wide*` are banned.
- No content text is smaller than 12px.
- A single component uses at most three sizes.

**Numerals.** The `tabular` utility (`font-variant-numeric: tabular-nums lining-nums`) applies to:
- every time, duration, date in a column, count, %, grade, weight, rep and score;
- every table cell, `time` element and `[data-num]` element;
- the spine and calendar gutters;
- timers and chart ticks.

Numbers in columns are right-aligned.

**Formats** (one module, `src/lib/format.ts`; nothing formats inline):

| What | Format |
|---|---|
| Durations in columns | `10m`, `50m`, `1h`, `1h 30m`, `2h`. Never `120m`, never `~`. |
| Durations in sentences and buttons | `50 min`, `2 h`, `1 h 30 min` |
| Times | 24h with leading zero: `09:13`. Ranges `10:00–11:30` (en dash). The same format in the grid, labels and inputs. |
| Deadline (DueLabel) | Overdue: weekday or `Oct 3` in `--bad`. Today: `Today` in `--bad`. Tomorrow: `Tomorrow` in `--warn`. ≤2 days: weekday in `--warn`. ≤6 days: `Sat` in `--fg-3`. Later: `Oct 17` in `--fg-3`. Another year: `Oct 17, 2027`. Never `Mon (4d)`. |
| Scheduled ("Do on") | `CalendarDays` icon + the same text, always `--fg-3`, hidden on Today |
| Feed times | `now`, `12m`, `3h`, `Tue`, `Oct 2` |
| Numbers with units | Non-breaking space (`73.3 kg`); unit in `--fg-3` |
| Negatives and nulls | True minus `−`. Null renders as `—` in `--fg-3`. |
| SQLite timestamps | Always parsed as UTC (`parseUtc`) |
| Plurals | `pluralize(n, "task")` everywhere |

### 2.6 Spacing and layout constants

The grid is 4px. Allowed steps: `2 4 6 8 12 16 20 24 32 40 48 64`.

| Constant | Value | Tailwind |
|---|---|---|
| Sidebar | 232px (rail mode 52px) | `w-58` / `w-13` |
| Content pane inset | 8px top, right and bottom; 0 left | `inset-y-2 right-2 left-58` |
| Header bar | 48px | `h-12` |
| Sub-bar (views, tabs, filters) | 40px | `h-10` |
| Page gutter | 32px (≥1024), 24px (768–1023), 16px (<768) | `px-8 / px-6 / px-4` |
| Header to first content | 24px | `pt-6` |
| Section to section | 40px desktop, 32px mobile | `mt-10 / max-md:mt-8` |
| Heading to its content | 12px | `mb-3` |
| Row heights | Nav 28 (+2 gap); compact row 36; comfortable row 52 (44 when single-line); menu item 32; touch minimum 44; mobile row minimum 52 | `h-7`, `h-9`, `min-h-13`, `h-8`, `h-11` |
| Control heights | sm 28, md 32, lg 44, xl 48 (mobile Now Start only) | `h-7 h-8 h-11 h-12` |
| Right rail (Today) | 300px | `w-75` |
| Inspector | 400px | `w-100` |
| Palette | 640px | `w-160` |
| Dialogs | 480 / 560 / 720 | `w-120 / w-140 / w-180` |

### 2.7 Radii (by tier, concentric: inner radius = outer radius − padding)

| Radius | Tailwind | Applies to |
|---|---|---|
| 2 | `rounded-xs` | Heat cells, level pips, fit-strip segments |
| 4 | `rounded-sm` | Kbd, badges, calendar event blocks, parse tokens, skeleton blocks |
| 6 | `rounded-md` | Buttons, inputs, row hover shape, menu items, tooltips, segmented thumb |
| 8 | `rounded-lg` | Segmented track, menus, popovers, toasts, approval banner, focus player, board cards |
| 12 | `rounded-xl` | Content pane, Now block, dialogs, palette, overlay Inspector (leading corners), sheets (top corners) |
| full | `rounded-full` | StatusCircle, dots, today pill, switch |

### 2.8 Elevation and layers

**In-flow content has no section borders and no shadows.** Structure comes from spacing, headings, the spine and the two planes.

Exactly one raised in-flow element is allowed per page:
- Today: the Now block.
- Project overview: the Up next block.
- Content board: cards are the objects on that page, so they are an allowed exception.

| Level | Treatment |
|---|---|
| Pane | `bg-surface rounded-xl ring-1 ring-line` |
| Raised in flow | `bg-raised rounded-xl ring-1 ring-line shadow-now` (`--sh-now`: light `0 0 0 1px rgba(0,0,0,.06), 0 1px 2px rgba(0,0,0,.04)`, dark `0 0 #0000`: no lift, written as an empty shadow, never `none`, which would void the ring Tailwind composes into the same box-shadow) |
| Floating (menu, popover, tooltip, toast, overlay Inspector) | `bg-raised shadow-pop` (`--sh-pop`: dark `0 0 0 1px rgba(255,255,255,.10), 0 8px 24px rgba(0,0,0,.45), 0 2px 6px rgba(0,0,0,.30)`; light `0 0 0 1px rgba(0,0,0,.06), 0 8px 24px rgba(0,0,0,.08), 0 2px 6px rgba(0,0,0,.05)`) |
| Modal (dialog, palette, mobile sheet) | `bg-raised shadow-dialog` + scrim (`--sh-dialog`: dark `0 0 0 1px rgba(255,255,255,.10), 0 24px 64px rgba(0,0,0,.55)`; light `0 0 0 1px rgba(0,0,0,.06), 0 24px 64px rgba(0,0,0,.14)`) |

**z-index scale:**

| Layer | z |
|---|---|
| Pane | 0 |
| Sticky header and sub-bar | 10 |
| Sticky group headers | 5 |
| Pushed Inspector | 0 |
| Overlay Inspector | 30 |
| Sheets | 40 |
| Dialog | 50 |
| Palette | 60 |
| Toasts | 70 (55 while a menu, popover or combobox list is open, so a popover's footer is never under a toast; a press on a toast never dismisses the popover) |
| Tooltip | 80 |

### 2.9 Motion

| Token | Value |
|---|---|
| `ease-out` | `cubic-bezier(.23,1,.32,1)` (overrides Tailwind default) |
| `ease-in-out` | `cubic-bezier(.77,0,.175,1)` |
| `ease-drawer` | `cubic-bezier(.32,.72,0,1)` |

| Event | Spec |
|---|---|
| Hover in / out | 0ms / 150ms, background and color only (`transition-colors duration-150 hover:duration-0`) |
| Press | `motion-safe:active:scale-98`, 100ms |
| Menu, popover, tooltip | Enter 160ms (opacity 0→1, scale .97→1 from trigger origin). Exit 100ms (opacity only). |
| Toast | 200ms, translateY 8→0 plus opacity |
| Dialog | 200ms, opacity plus scale .98→1 |
| Inspector, sheet | 240ms `ease-drawer` (Inspector: translateX 16→0 plus opacity; sheet: translateY) |
| Command palette, keyboard row moves, tab switches | **0ms** (used hundreds of times a day) |
| Now block re-rank | 150ms crossfade, **only when the Now task id changes** |
| Task completion | Circle scales .9→1 (100ms) and fills (160ms) → check draws (200ms) → title strikes to `--fg-3` (150ms) → row holds 1500ms showing "Undo" in the trailing slot → height collapses (180ms `ease-in-out`) |

Bans:
- `transition-all` and bare `transition`;
- ease-in;
- anything over 300ms;
- ping and pulse animations, count-ups, fade-up-on-scroll.

All transform motion is written `motion-safe:`. Under `prefers-reduced-motion` only opacity changes remain. Tailwind v4's `hover:` variant already applies only on hover-capable pointers.

### 2.10 Icons and glyphs

**Library:** `lucide-react` 1.53 (already installed). Every name below was verified against `dist/lucide-react.d.ts`. Use canonical names: `Trash` (not `Trash2`), `BookBookmark` (not `BookMarked`). The library has no brand icons; platforms are written as words.

- Default 16px, `strokeWidth={1.5}`, `absoluteStrokeWidth`.
- 14px inside meta lines. 12px inline in 12px text.
- Mobile tab bar and top bar: 20px at stroke 1.75.
- Color is `currentColor`: rest `--fg-3`, active `--fg`.
- Always `aria-hidden`. Meaning lives in the label or `aria-label`.

| Purpose | Icon | Purpose | Icon |
|---|---|---|---|
| Today | `Sun` | Content | `Clapperboard` |
| Inbox | `Inbox` | Fitness | `Dumbbell` |
| Tasks | `CircleCheck` | Goals & habits | `Target` |
| Calendar | `Calendar` | Review | `ChartColumn` |
| University | `GraduationCap` | Assistant | `MessageSquare` |
| Projects | `FolderKanban` | Memory | `BookBookmark` |
| Learning | `BookOpen` | Settings | `Settings` |
| Search | `Search` | New | `SquarePen` |
| Add (inline rows) | `Plus` | Deadline | `Flag` |
| Scheduled | `CalendarDays` | Deferred | `RotateCw` |
| Blocked | `Lock` | Focus | `Play` |
| Stop | `StopFilled` (ui/glyphs: lucide `Square`, filled) | Tomorrow | `ArrowRight` |
| More | `Ellipsis` | Disclosure | `ChevronRight` / `ChevronDown` |
| Error | `CircleAlert` | Planning | `CalendarClock` |
| Undo | `Undo2` | Done | `Check` |
| Close | `X` | Delete | `Trash` |
| Archive | `Archive` | Edit | `PenLine` |
| Pending | `CircleDashed` | Failed | `CircleX` |
| Time / free window | `Clock` | Delta up / down | `ArrowUpRight` / `ArrowDownRight` |
| Open full | `Maximize2` | Send | `ArrowUp` |
| Untouched | `Hourglass` | Hoarding | `ListTodo` |
| Experiment | `FlaskConical` | Weigh-in | `Scale` |
| Meals | `Utensils` | Import | `Upload` |
| File | `FileText` | Copy | `Copy` |
| Info | `Info` | Sync | `RefreshCw` |
| Link out | `ExternalLink` | | |

**Banned:**
- the lucide icons `Sparkles`, `Wand`, `Bot`, `Zap`;
- every emoji;
- every unicode glyph used as an icon: `✦ ✨ ◉ ☐ ▦ ▤ ◫ ◎ ◭ ♥ ⚙ ◔ ◈ ⇪ 📄 🚀 🧠 🎬 🎓 🔔 ⏱ ⏸ ⚠ ✓ ✗ ✕ ▶ ▲ ▼ → ← ↗`.

The only exception is `src/components/ui/Kbd.tsx`, which may render `⌘ ⇧ ↵ ⌫ ← → ↑ ↓` as key caps.

**In-house SVG glyphs** (`src/components/ui/glyphs.tsx`; 16-unit grid, 1.5 stroke, `currentColor`):

| Glyph | Spec |
|---|---|
| `StatusCircle` | See §4.6 |
| `ProgressPie` | 14px: 1.5px `--fg-3` ring with a `--fg-2` wedge (goals, projects, courses) |
| `StagePie` | Content stages: dashed ring (Idea) → ¼ (Script) → ½ (Film) → ¾ (Edit) → ring + center dot (Scheduled) → `--good` disc with check (Published) |
| `KindGlyph` | 10px. Exam: filled square. Quiz: outline square. Assignment: dot. Project or presentation: outline diamond. All `--fg-2`. |
| `HealthDot` | 6px dot, always followed by a word. Colors: good / warn / bad, or a hollow `--fg-3` ring for Stalled, No grades yet and No data. |
| `Mark` | Brand. 16px `--fg-2` ring with a 2px `--fg` horizontal line through its center: the Now line, rendered in greyscale in chrome. The favicon (`src/app/icon.svg`) is the same mark with an `--accent` line on a `#141413` disc. Delete `public/{file,globe,next,vercel,window}.svg` and `src/app/favicon.ico`. |

### 2.11 Breakpoints and page templates

| Width | Shell |
|---|---|
| ≥1280 | Sidebar 232px. Inspector pushes when the content pane is ≥1200px wide, otherwise overlays. Calendar rail shown from 64rem of page width (a 1280 window with the sidebar open; hidden beside a pushed Inspector at 1440 and 1512, §5.3). |
| 1024–1279 | Sidebar 232px. Inspector overlays. Today rail stays at 300px. |
| 768–1023 | Sidebar becomes a 52px icon rail with tooltips; ⌘\ expands it as an overlay. Pages go single-column. Inspector overlays. |
| <768 | Mobile shell (§3.9): top bar and tab bar. Pane has no inset and no radius. Inspector, dialogs and the palette become sheets. |

*Erratum (round 2): a phone on its side is a phone.* The phone layout is `(width < 48rem), (pointer: coarse) and (width < 60rem) and (height < 32rem)`: under 768px wide, or touch-first, under 960px wide and under 512px tall (an 844×390 landscape phone). `globals.css` redefines `max-md:` as that query and `md:` as its exact complement, so every "below 768px" rule in this document (sheets, 44px targets, the visible row `⋯`, no key caps) also holds on a landscape phone. JS that picks the phone tree uses the same string, `PHONE_QUERY` / `usePhone()` / `isPhoneLayout()` in `lib/usePhone` (AppShell's rail band, the Inspector's sheet mode, the palette sheet, the composer); never a raw `(max-width: 767px)`. The width cap keeps a tablet on the desktop layout while its on-screen keyboard shrinks the viewport (`resizes-content`).

**Four page templates.** Every route maps to exactly one, and owns exactly one scroll region (`.scroll-region` on the pane body; the header bar and sub-bar stick inside it).

| Template | Width rule | Routes |
|---|---|---|
| **Board** | `max-w-300` (1200), centered in the pane | `/` Today, `/learning`, `/fitness`, `/analytics` Review |
| **List** | `max-w-320` (1280), centered; works with the Inspector | `/tasks`, `/university`, `/projects`, `/projects/[id]`, `/goals` |
| **Canvas** | Full bleed inside the pane gutters. Optional 240px in-pane left rail at ≥1280, keyed to the page's width rather than the window's: on `/calendar` it shows from 64rem of page width, so a 1280 window with the sidebar open, and hides beside a pushed Inspector at 1440 and 1512 (§5.3). | `/calendar`, `/content` (Board view; its Published view uses List width) |
| **Document** | `max-w-180` (720), centered | `/ai` Assistant, `/memory`, `/settings` |

At 1440 the pane is 1200px wide and gutters leave 1136px, so Board and List fill the pane. There is no dead `max-w-5xl` column; delete it from `layout.tsx`.

### 2.12 Theme

- The app follows the system appearance **only**: one `@media (prefers-color-scheme: dark)` block plus `color-scheme: light dark`.
- There is no in-app theme picker, no `data-theme` and no no-flash script.
- `src/app/layout.tsx` exports `viewport.themeColor`: `[{ media: "(prefers-color-scheme: light)", color: "#F3F3F1" }, { media: "(prefers-color-scheme: dark)", color: "#141413" }]`.

The pasteable `globals.css` is in §8.2.

### 2.13 Migration from old tokens

| Old Tailwind name | New | Notes |
|---|---|---|
| `bg` | `canvas` | |
| `panel` | `surface` | |
| `panel-2` | `sunk` (fills), `hover` or `selected` (states) | Pick by role |
| `line` | `line` | Same name |
| `fg` | `fg` | Same name |
| `muted` | `fg-2` | |
| `faint` | `fg-3` (text) or `fg-4` (decoration) | Old faint failed at 3.48 / 2.83 |
| `accent` | `accent` | Re-audit every use against §2.2. Most become `primary` or `fg`. |
| `accent-soft` | `accent-subtle` | |
| `accent-text` | deleted | |
| `good-soft` / `warn-soft` / `bad-soft` | `-subtle` | |
| `series-1` | `chart-ink` | |
| `series-2` | `fg-4` (comparison) | |
| `grid` | `line` | |
| `.card`, `.chip`, `.section-title`, `.btn*`, `.input`, `.label`, `.prose-chat` | deleted | Replaced by components (§8.1) |

---

## 3. Shell and IA

### 3.1 Window anatomy (desktop ≥1280)

```
┌ window: --canvas ─────────────────────────────────────────────────────────────────────────────────────────┐
│┌ sidebar 232 ─────────────┐┌ content pane: inset 8 top/right/bottom, rounded-xl, ring-1 line, --surface ──┐│
││ Mark Personal OS  [⌕][✎] ││ Header bar 48 (sticky): breadcrumb / title  readouts      actions  [primary]  ││
││                          │├──────────────────────────────────────────────────────────┬───────────────────┤│
││ Today                 3  ││ Sub-bar 40 (optional, sticky): views / tabs / filters    │ Inspector 400     ││
││ Inbox                 2  ││                                                          │ (task, goal,      ││
││ Tasks                10  ││ page body: one scroll region, template width (§2.11)     │  course, memory,  ││
││ Calendar                 ││                                                          │  content, review, ││
││                          ││                                                          │  import, inbox,   ││
││ Areas                    ││                                                          │  assistant)       ││
││   University             ││                                                          │ pushes at pane    ││
││   Projects               ││                                                          │ ≥1200, overlays   ││
││     ● ZamonPrep          ││                                                          │ below             ││
││   Learning               ││                                                          │                   ││
││   Content                ││                                                          │                   ││
││   Fitness                ││                                                          │                   ││
││ Direction                ││                                                          │                   ││
││   Goals & habits         ││                                                          │                   ││
││   Review                 ││                                                          │                   ││
││                          ││                                                          │                   ││
││ ┌ focus player ────────┐ ││                                                          │                   ││
││ └──────────────────────┘ ││                                                          │                   ││
││ Assistant            ⌘J  ││                                                          │                   ││
││ Memory                   ││                                                          │                   ││
││ Settings                 ││                                                          │                   ││
│└──────────────────────────┘└──────────────────────────────────────────────────────────┴───────────────────┘│
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

(`[⌕]` and `[✎]` stand for the `Search` and `SquarePen` icons; `●` is an area dot. Wireframe glyphs throughout are placeholders. The screen never renders unicode glyphs.)

**Shell structure:**
- The shell is a CSS grid at `100dvh`.
- The pane is `position: fixed; inset: 8px 8px 8px 232px` and the sidebar scrolls internally.
- No floating bars. The old FocusBar, ApiKeyBanner and `pb-24` are deleted, and the `max-w-5xl` wrapper is deleted.
- `src/app/error.tsx` renders inside the shell (see §4.14).
- *Erratum, round 4:* the document never scrolls; `#content` is the only scroller. The grid is `overflow-clip` (a `hidden` box can still be scrolled by `scrollIntoView` or a focus scroll), `#content` is `position: relative`, so absolutely positioned page text (`.sr-only` labels, a `max-md:sr-only` header) anchors to the scroll region instead of the page, and `html, body` take `overscroll-behavior: none`. Without the `relative`, screen-reader text below the first screen made the root a scroller, and on a phone a swipe that started on the top bar or tab bar carried the whole shell off screen. The audit's `root-scroll` assertion holds it (§7.3). The pushed Inspector's body is not positioned, so a row in it that carries sr-only text is itself `relative` (TaskRow, the Inbox rows, the course panel's later prep steps).
- *Erratum, round 4:* with Cache Components the router keeps the routes left behind mounted but hidden (`display: none`) inside `#content`. Shell code that looks up a page-level element (the `/` search field, the Now block, the sticky bars it measures) takes the first **rendered** match (`shownElement` in `ui/utils`), never the first in the document.

### 3.2 Sidebar and navigation

**Order and grouping.** No route is removed; four are relabeled.

| Group | Rows | Why |
|---|---|---|
| Ungrouped top | Today `/`, Inbox (opens the Inspector), Tasks, Calendar | These follow the user's questions in order: what now, is anything waiting on me, what is on my list, when am I free. They are the four surfaces opened many times a day. |
| Areas | University, Projects (with active `startup` and `personal` projects nested as children), Learning, Content, Fitness | Parts of life you step into. University, Learning and Content projects are already represented by their own modules, so they are not repeated as children. Their workspaces link across. |
| Direction | Goals & habits (`/goals`), Review (`/analytics`) | Weekly surfaces |
| Footer | Focus player (only while running), Assistant (`/ai`, ⌘J), Memory, Settings | The assistant is summoned from anywhere, not browsed to |

Relabels: Home → **Today**, Nudges → **Inbox**, AI → **Assistant**, Analytics → **Review**. Routes do not change.

**Spec (`src/components/shell/Sidebar.tsx`):**
- **Container:** `w-58 bg-canvas` with no border. Padding is 8px on the left, top and right and 12px at the bottom. It scrolls internally (fixing Settings falling off-screen). It sets `--ring-gap: var(--canvas)` for focus rings.
- **Header row:** 48px, aligned with the pane header bar. `Mark` plus "Personal OS" in `text-ui font-semibold text-fg`. On the right, two 28px IconButtons: Search (opens ⌘K) and New (`SquarePen`, opens capture, `C`). The tagline is deleted.
- **Rows:** `h-7 rounded-md px-2 gap-2`, with 2px vertical gaps. A 16px icon in `--fg-3`, then the label in `text-ui font-medium text-fg-2`, then a count right-aligned in `text-meta text-fg-3 tabular`.
  - Hover: `bg-nav-hover`.
  - Active: `bg-nav-selected` with the label and icon in `--fg`. No accent, no left bar, no weight change.
  - Every row is a `<Link>`; the active one gets `aria-current="page"`.
  - The nav is `<nav aria-label="Primary">`, preceded by a "Skip to content" link.
- **Group labels:** `h-6 mt-4 px-2 text-meta font-medium text-fg-3`, sentence case. A 12px chevron appears on hover and toggles collapse. The collapse state is stored in `localStorage` (wrapped in try/catch).
- **Nested project rows:** `h-7 pl-8`, with an 8px area dot instead of an icon and the label in `text-ui text-fg-2`.
- **Counts.** Only three rows carry a count, and counts are **never colored**.

  | Row | Count |
  |---|---|
  | Today | Open tasks due or scheduled on or before today: the same number as the Today header's "N for today" and the Tasks › Today tab (events are not tasks and are not counted) |
  | Inbox | Unread nudges plus pending approvals. When any approval is pending, the number is `--fg font-semibold` (urgent, but uncolored). |
  | Tasks | Open tasks |

- **Assistant offline:** when there is no API key, the Assistant row shows a trailing `Offline` in `text-meta text-fg-3` and links to Settings › Assistant. ApiKeyBanner is deleted.
- **Rail mode** (768–1023, or toggled with ⌘\ at any width): 52px wide with centered icons and tooltips that show the label and shortcut.

**Rule: no persistent colorful element in chrome.** The time instrument lives only on Today and in the Calendar's now-line. The only accent in the sidebar is the running-focus readout.

### 3.3 Content pane, header bar, sub-bar

**Header bar** (`src/components/ui/PageHeader.tsx` → `<HeaderBar>`): `h-12 sticky top-0 z-10 bg-surface px-8 max-lg:px-6 flex items-center gap-4`. A `border-b border-line` appears only after the scroll region scrolls (`data-stuck`). This replaces calm-day's ~100px document header on every route.

Left to right:
1. Optional breadcrumb: `text-heading font-normal text-fg-3` followed by `/` in `--fg-4`.
2. **Title:** the `<h1>`, `text-heading text-fg`. Exactly one h1 per page.
3. **Readouts:** facts only, in `text-ui`. Each readout is a value (`text-fg font-medium tabular`) followed by its label (`text-fg-3`). Readouts are separated by **16px of space**: no middots, no pipes, no sentences longer than one clause. Examples: Tasks `10 open   3 due today   8h 35m estimated`; Calendar `Week 41`.
4. Spacer.
5. Right cluster (`gap-2`), in this order:
   - 28px ghost IconButtons (search `/`, display, `⋯`);
   - **Ask ▾**, a secondary sm button (`MessageSquare` 14, "Ask", `ChevronDown` 12) whose menu holds this page's assistant prompts. It is disabled with a tooltip when there is no API key. *Erratum, round 2:* a page with one prompt shows that prompt as a plain secondary sm `AskButton` with its own label (Goals' "Check goal alignment", Learning's "Turn learning into a build"): a menu of one is a click for nothing.
   - at most **one** primary button with a kbd hint. Secondary creates go into the primary's split menu.

Explanations never sit under titles. They live in empty states, in the Display popover, or in an `Info` popover next to the title.

**Sub-bar** (`<SubBar>`): `h-10 sticky top-12 z-10 bg-surface px-8 flex items-center gap-3`. On the left: a segmented control (modes) or tabs (sub-pages). On the right: filters and context, such as the ranking line.

*Erratum (phones, <768):* the header bar does not stick: it scrolls away with the page (`max-md:static`), or collapses entirely when a page passes `phoneActions={false}` and its actions live in the top bar's ⋯. The sub-bar is 56px (`max-md:h-14`, room for a 44px Segmented or touch control) and sticks at `top-0`. The header bar also takes an optional `lead` slot right after the title (Calendar's "Week 41  Today ‹ ›", 16px from it) and `width="document"`, which lines the title up with the 720px Document column.

**Document title:** `"Tasks – Personal OS"` (en dash). While focusing it becomes `"23:14 Study CSC — Chapter 5"` (the timer, then the task title). The focus player (§3.7) sets it.

### 3.4 Inspector host (the one right-side panel)

`src/components/shell/Inspector.tsx`. There is **exactly one** right-side panel in the app. The task drawer, Inbox, Assistant drawer, goal, course, memory, content item, review, and syllabus import review are all *content* of this one host.

- **URL state:** a single param, `?panel=<kind>[:<id>]`. Kinds: `task:12`, `goal:3`, `course:2`, `memory:5`, `content:4`, `review:9`, `import:7`, `inbox`, `assistant`. One param means only one panel can exist by construction.
- **Precedence:** opening any panel **replaces** the current content. Panels never stack. The Assistant keeps its thread when replaced and reopened.
- **History:**
  - Opening from closed pushes a history entry, so Back closes the panel.
  - Switching between panels replaces the entry.
  - Esc and × close it, using `router.back()` when this session pushed the entry and `replace` otherwise.
  - Sidebar links preserve `panel=inbox` and `panel=assistant` across routes. Entity panels close on navigation.
- **Hook:** `usePanel()` returns `{ kind, id, open(kind, id?), close() }`.
- **Width:** 400px everywhere (`w-100`).

**Layout behavior:**

| Pane width | Behavior |
|---|---|
| ≥1200 | **Push.** The Inspector is a sibling column with `bg-surface border-l border-line`, and page content reflows. On Today, the rail moves under the main column when content width drops below 1040px. |
| 768–1199 | **Overlay.** `bg-raised shadow-pop rounded-l-xl`, no scrim. A click outside or Esc closes it. Focus is trapped while open. |
| <768 | **Full-height sheet:** `100dvh − 8px`, top corners `rounded-xl`, a 36×4 grabber in `--fg-4`, and a sticky header. |

**Anatomy:**
- **Header:** 48px. A breadcrumb in `text-ui text-fg-3` (for example "CSC 263 / Task"), then `⋯` and × IconButtons.
- **Body:** the panel's own scroll region, `px-5 py-4`.
- **Footer:** an optional 56px sticky row with a `border-t border-line`.
- **Focus:** on open, focus moves into the panel. On close, it returns to the trigger.
- **Implementation:** `<dialog>`. Push mode calls `.show()`; overlay and sheet modes call `.showModal()`, which uses the native inert background and top layer.

*Erratum, round 5 (docked Assistant):* with no `?panel`, a **pushed** Inspector (pane ≥1200) shows the Assistant by default, so the thread is always one glance away. It is not URL state: a choice per device (`pos:assistant:docked`, default on). Any `?panel` replaces it while open and it returns when that panel closes (focus goes back to the opener). × un-docks it until ⌘J opens it again; Esc never closes it while docked; the first ⌘J from the page moves into its composer, the next closes it. An Ask while it is docked streams there without touching the URL. It never docks in overlay or sheet widths, and hides while a full view of the thread is on screen (`/ai`, `/welcome`). Docked, it gives no focus on arrival and does not demote the page's primary (`usePanel()` stays URL-only), since it carries no primary of its own.

*Erratum, round 6 (dock room, audit Oct 10):* docking by default needs the pane at **1600px** or more (`DOCK_AT`: its 400px plus 1200 for the page), about an 1840px window, so Today keeps its rail, Tasks its reason column and Calendar its rail beside it. At 1440 and 1512 (a 1200 or 1272px pane) it opens on demand as `?panel=assistant`, which pushes as any panel does. It never docks on `/welcome` (whatever the setup view has mounted) or with no API key: the sidebar's Offline row already says so, and ⌘J still opens the panel with the offline line. The last `hasApiKey` the shell answered is kept per device (`pos:assistant:key`), so a wide window docks with the first client render instead of laying the page out full width and shrinking it 400px when `/api/shell` answers; only a device's first load waits for it. The docked `<dialog>` opens with the `open` attribute rather than `show()`, whose focusing steps would park focus in it: on a fresh load focus stays on the page and the first Tab reaches "Skip to content". ⌘J (`assistantKey`): with the Assistant beside the page, docked or pushed, the first press moves into its composer and the next (focus on a control inside it, not on the panel itself) closes it; not shown, it docks again where the pane has room, else opens the panel, and the docked arrival then takes focus to the composer once, even when its module is still loading. Any other focus request (a starter placing a draft, `/ai` or `/welcome` arriving on a desktop, ⌘J over `/ai`) is one-shot too: the first composer to see it takes it (`takeFocus`), so a composer that mounts later, such as the docked Assistant after leaving `/ai` or after the window widens, never takes focus on arrival. *Erratum, confirmation pass 4:* a request waits for the shell's answer about the key before any composer takes it, so with no key `/ai` gives no focus and its first Tab reaches "Skip to content" too (§5.11).

### 3.5 Command palette and capture (one surface)

`src/components/shell/CommandPalette.tsx` plus `src/lib/parse.ts` and `src/lib/fuzzy.ts`. No new dependency (cmdk is rejected).

**Visual spec:**
- Size and surface: `w-160` at `top-[18vh]`, `rounded-xl bg-raised shadow-dialog`, over a scrim at 40%.
- **No open animation.** ⌘K toggles it. Focus returns to the trigger on close.
- **Context chip:** shown when opened with a focused entity. 24px, `bg-sunk rounded-md text-meta`, for example "Task: Study CSC — Chapter 5".
- **Input row:** 52px. `Search` icon (16, `--fg-3`), then the input in `text-heading font-normal`, placeholder in `--fg-3`, and an `esc` kbd on the right.
- **List:** max height 400px, padding 8px. Exactly five full rows are visible and the sixth is cut off.
  - Group headings: `h-7 px-2 text-meta font-medium text-fg-3`, sentence case. Every heading after the first adds `mt-2` and sets its text at the bottom (`items-end pb-1`), so it binds to its own rows rather than floating between groups.
  - Items: `h-10 rounded-md px-2 gap-3`, with a 16px icon in `--fg-3`, the label in `text-ui text-fg-2`, and kbd hints on the right.
  - Selected item: `bg-menu-selected`, with the label and icon in `--fg`.
- **Footer:** 36px with a `border-t border-line`. Kbd hints are spaced 16px apart with no separators: `↵ Open`, `Tab Ask the assistant`, `⌘↵ Let the assistant file it`, `esc Close`.
- **Matching:** in-house fuzzy matching (`src/lib/fuzzy.ts`) with a synonyms map (for example "complete" finds "Done") and a recency boost. Words of one or two letters match as any subsequence. From three letters a word must match as word-start runs whose first run is at least two letters ("cal" → Calendar, "linalg" → Linear Algebra), or as initials ("pmd" → Plan my day), or, from four letters, as one unbroken run inside a word ("table" → hashtable). A synonym scores as a stand-in for the typed word, on that word's scale and a little lower, so a literal match always outranks it.
  - *Erratum, Oct 2026 audit:* several typed words name a row only when each starts a word of its label or of one of its keywords (a project, a course code or name, a place's other name), literally, as a synonym or as initials (`isStrongMatch`). Keywords and short labels (at most eight words, or three more than the query) take the words in any order: "plan day" names Plan my day, "review week" Weekly review, "project zamonprep" the project, "csc263 problem" a CSC 263 task. Words that land in a longer label must come in the order typed, at most one word apart. Named rows come first. When none is named, the `New task "…"` echo row comes first and ↵ adds the text, so "Plan trip" never opens a long task that has "plan" and "trip" lines apart; those rows stay one arrow away. One typed word is a search and keeps its best match.

**Groups, in order, re-ranked by route:**

1. **Suggested** (three items, boosted by route and state). Examples: "Start focus on Study CSC — Chapter 5", "Log workout" (when the gap is ≥5 days), "See 2 changes that need your approval" (when approvals are pending).
2. **This task / This project / This course**, when an entity is focused or open: Start focus, Complete, Not today, Schedule…, Priority…, Move to project…, Break it down, Delete.
3. **Go to:** all 14 routes plus each project and course, with chord hints (`G H` and so on, §3.10).
4. **Create:** New task, New event, New assessment, New course, Import syllabus, New goal, New habit, New project, Log workout, Weigh-in, Log meals, New idea, New experiment, Record decision, Add memory.
5. **Tasks:** fuzzy search over open tasks. Keywords include project names and course codes.
6. **Ask the assistant:**
   - Global: Plan my day, Re-plan from now, What should I do now, Review today, Weekly review, Check goal alignment, Assess last 30 days, Plan my training week, Find a 45-min workout slot, Suggest content ideas, Plan content this week, Turn learning into a build.
   - Entity-scoped: Study plan for {assessment}, Break {goal} into next actions, What matters this week for {project}, Suggest an experiment, Develop hook and script, Repurpose.
7. **Focus** (only while running): Complete session `⌘⇧↵`, Stop session `⌘⇧.`.
8. **Today:** Set energy (Low / Medium / High / Not set), Set free time (Use calendar / 30m / 1h / 2h / 4h).

**Capture is a palette mode.** There is no separate Capture dialog.

Every entry point opens the palette in **New task mode** and behaves identically, with or without an API key:
- `C`;
- the sidebar New button;
- the mobile top bar `+`;
- the palette's no-match row;
- every inline "Add task" row, which uses the same parser inline.

The ⌘K echo row parses too: it reads `New task "Email investors the update"` (the parsed title, never the raw text), and whenever ↵ would add it (no match, or the echo row picked) the input highlights the tokens and the readout under it says what they set, as in New task mode. A second echo row, `New idea "…"`, files the text as a content idea instead, so a half-formed idea never has to become a ranked task. *Erratum, round 4:* ↵ on it files the idea where they are, as ↵ files a task: it shows on the board at once, the palette closes without navigating, and the toast "Added idea "…"" offers Open (the idea's panel, on the current page, where the hook and platform go) and Undo. While the row is picked the input shows no parse tokens, the footer reads ↵ Add idea and ⇧↵ Add details, and ⇧↵ opens the prefilled form instead (`/content?new=idea&title=…`; `NewParam` hands the page every parameter that came with `new`).

In New task mode the placeholder reads `New task. Try "Email TA tomorrow 15m #CSC263"`.

**Parser** (`src/lib/parse.ts`, deterministic, client-side, one implementation for every entry point):

| Token | Examples | Sets |
|---|---|---|
| Date | `today`, `tomorrow`, `tmr`, `mon`…`sun`, `next week`, `in 3 days`, `oct 19`, `19 oct`, `2026-10-19` | `scheduled_for` |
| Deadline | `!fri`, `!oct 19`, `due fri`, `by Friday`, `before oct 20` (the word goes with the date only when a date follows, so "Sort by date" keeps its "by") | `deadline` |
| Duration | `15m`, `90min`, `2h`, `1h30` | `estimate_min` |
| Context | `#ZamonPrep`, `#CSC263` (fuzzy match on project names and course codes, space-insensitive) | `project_id` / `course_id` |
| Priority | `p1`–`p5` | `priority` |
| Energy | `@low`, `@medium`, `@high` | `energy` |

- Recognized tokens are highlighted inline: `bg-token rounded-sm px-0.5` (§2.1), text color unchanged.
- Clicking a token un-parses it.
- An unmatched `#token` stays in the title.
- *Erratum, Oct 2026 audit:* words that are also ordinary words count only where a date belongs, so a title is never cut mid-sentence. A weekday, a month and day, or a spelled-out estimate (`10 min`, `2 hours`) counts when a word introduces it (`this sat`, `next mon`, `by mar 3`, `for 10 min`) or at the end among the other tokens: "Read Sun Tzu" and "Review mar 3 lecture notes" keep their words, "Read Sun Tzu sat" is for Saturday. Since "on" also names a topic, `on fri` counts mid-sentence only before a comma or a joining word (at, about, with, then, a time): "Dentist on fri at 3pm" is for Friday, while "Essay on Sun Tzu" and "Work on sat prep" stay whole. No bare date counts right after about, for, from, to, the, every and the like: "Essay for Friday" and "Plan for tomorrow" stay whole. A short weekday or month name in capitals is an acronym ("Study for SAT"), except after `!`. `on fri` sets Do on and `for 30m` the estimate, each taking its word along; `this fri` is the coming one, today included, and `next fri` is next week's. Un-parsing a token keeps all its words in the title.

**Parse readout:** a 32px row under the input, shown only when tokens parsed. `text-meta text-fg-2` with 14px icons and 16px gaps. Example: `[CalendarDays] Tomorrow   [Flag] Fri   ● CSC 263   [Clock] 15m   P1`.

**Keys in the palette:**

| Key | Action |
|---|---|
| **↵** (no-match or New task mode; unless a row was picked with the arrows or the pointer) | Deterministic create with optimistic insert: `POST /api/data/tasks` with the parsed fields. Toast: `Added "Email TA" for tomorrow in CSC 263` with **Open** and **Undo** (Undo deletes the created id). |
| **⌘↵** | `sendChat(text, "capture")`. The palette closes and a toast streams "Filing with the assistant…", then resolves to receipts ("Added deadline "Exam" on Oct 19 in CSC 263", or "1 change needs your approval" with See changes) plus "Open in Assistant". On error the toast shows Retry, and Retry reopens the palette with the text preserved. With no key, this row is disabled and reads "Assistant offline". |
| **⇧↵** | Opens TaskComposer (§4.9) prefilled with the parsed values |
| **Tab** | Opens the Assistant panel with the text placed in its composer, unsent |

### 3.6 Inbox (nudges plus approvals, in the Inspector)

`src/components/shell/InboxPanel.tsx`, opened with `?panel=inbox` from the sidebar row, the mobile top bar, or `G I`.

- **Header:** "Inbox" in `text-heading`, then the ghost button "Mark all read", then `⋯` ("Clear all…", which shows an Undo toast and a deferred commit).
- **Sections, in order:**
  - **Needs approval**: ApprovalRows (§4.19);
  - **Today**;
  - **Earlier**.
- **Nudge row** (`min-h-14 px-3 py-2.5 rounded-md`):
  - Leading 16px kind icon in `--fg-3`:

    | Kind | Icon |
    |---|---|
    | exam | `GraduationCap` |
    | free_window | `Clock` |
    | avoidance | `RotateCw` |
    | fitness | `Dumbbell` |
    | habit | `Target` |
    | deadline | `Flag` |
    | pattern | the signal's own icon, as on Today and Review (`SIGNAL_ICON`: untouched_big_task `Hourglass`, task_hoarding `ListTodo`, …), `ChartColumn` only for an unknown signal |

  - Title in `text-ui font-medium`: `--fg` with a 6px `--fg` dot before it when unread, `--fg-2` when read.
  - Body in `text-meta text-fg-3`, at most two lines.
  - Relative time right-aligned in `text-meta tabular`.
  - **Actions** are visible on hover or focus, and always visible on touch, as 28px buttons. *Erratum, round 4:* they sit in flow under the body for every pointer (`mt-2`), faded in on hover or keyboard focus, so they never cover the title they act on and the row never changes height. They were drawn over the title's first line on hover, hiding the task name at the moment of choosing:
    - the kind's verb: exam or deadline → "Start 25 min" (`POST /api/focus {action:'start', task_id, minutes:25}`); an exam with no prep task → "Study plan" (University's prompt, carried in the nudge's `meta.ask`); free_window → "Start 50 min" (the suggested task's estimate, "Start focus" without one); avoidance → "Start 10 min"; fitness → "Find a slot" (the workout gap's action from `signalActions`, drafted in the composer as on Today, §4.19); habit → "Open habits"; pattern → the signal's first action from `signalActions` (§4.19: "Open Tasks", "Open Today", "Turn learning into a build", "Open"), else "Open Review"; fallback → "Open" (the item's `url`). A "Start …" verb shows only while the task is open; a nudge about a finished task opens it;
    - "Not now" (dismiss);
    - an `X` icon (dismiss).
- **Read state:** an item is marked read **only** when opened, acted on, toggled with `U`, or via "Mark all read". **Opening the panel never marks anything read.**
  - Phase 1 keeps a client read set in `localStorage` key `pos:read` (wrapped in try/catch) and stops calling `read_all` on open.
  - Phase 2 adds `{action:'read', id}` to the API (§8.3).
- **Keys:** J and K (and ↓ ↑) move, ↵ runs the primary verb, U toggles read, E dismisses (with an Undo toast). They are registered in the shortcut registry (Inspector scope, group "Inbox"), so the `?` sheet lists them, and they act on the row that holds focus, its action buttons included; outside the list they pass the key on.
- **Kept exactly:** 60s polling of `/api/notifications`, OS notification mirroring, and the `pos:notified` dedupe. These move to a headless `InboxSync` mounted once in the shell.
- *Erratum (round 2):* system notifications are chosen **per device** (`lib/systemNotifications`: `useSystemNotifications`, `setSystemNotifications`, `showSystemNotification`). With no choice on a device yet, the profile's old `automation.browser_notifications` carries over on a mouse-pointer computer only, never on a touch device. InboxSync records ids in `pos:notified` before showing anything, and showing never throws: an active service worker registration is used when present, else the `Notification` constructor; a constructor the browser refuses (Chrome on Android: "Illegal constructor") marks the device unsupported (`pos:notify:unsupported`), so it stops trying and Settings reads "Not supported in this browser."
- **Empty:** "All clear." During quiet hours: "Quiet hours. Suggestions resume at 09:00." (approvals still show, so it never says the Inbox itself pauses)
- **Nudges never go stale** (`expireNotifications` in `lib/notify.ts`, run by `GET /api/notifications`, `GET /api/shell` and the scheduler): a nudge is dismissed once its condition no longer holds. Its task is done, cancelled or gone; a free window has passed its stored end (`expires_at`); a workout closed the gap; the deferral count it states has moved; a deadline nudge's task was started; an exam's prep has started; day-relative copy ("is 2 days away", "Today is light") was written on an earlier day; a pattern is from an earlier week or no longer detected. A pattern that still holds is retitled with this week's numbers, so the Inbox and Today agree.
- *Erratum, audit Oct 2026 (nudges and the scheduler):*
  - **Graded work, weighted.** The exam rule covers every dated item with nothing started, not only exams, quizzes and talks: a sitting reads "Your MAT 223 quiz is 2 days away" (7, 5, 3, 2, 1 and 0 days out), work to hand in reads "“Project 1” is due in 3 days" (7, 3, 1 and 0 days out: "due tomorrow", "due today"). An item under 5% of the grade gets one reminder, the day before. The body gives its share ("20% of CCT211.") and the first open step by its Do on day, else that nothing has started. Work toward an item is a task linked to it, or an unlinked task in its course that names it (its title, or its kind with a date after the course's previous item of that kind). Prep planned to start on a later day is on track and isn't nudged. With no step, the verb is **Open course** (`/university?panel=course:id`, where Plan prep is), never an assistant run from the Inbox.
  - **Order and cap.** Drafts are sent most important first: an item's share of the grade over its days to go plus one (a 20% project due in three days is 5), then a task due tomorrow (4), a free window (3), habits and deferrals (2), the workout gap (1.5), a pattern (1); three a run, eight a day. The day is the day model's (`lib/day`, from rollover to rollover, so the count never resets at UTC midnight); the plan and review notices don't count. Every nudge is stamped with the rules' own clock.
  - **Free window:** at most twice a day, three hours apart, never the same task twice in a day, and never while a block of today's plan other than free time is running. *Erratum, final re-verification:* when Today's Now block leads with the graded item over the top task (§4.18, `lib/lead-rule` `leadOutranks`, the one rule both read), the nudge names the item instead: "Highest-value work: “Project 1”, 20% of CCT211. Nothing on your list toward it yet." (no task, so its verb is Open, to Today). The Inbox and Today never name different things to do now.
  - **Plan and review notices** (kind `plan` and `review`, `CalendarClock`): "Your plan for today is ready" only when a plan was saved, with the plan's summary as its body (cut at a word boundary, as every body is), until the day's rollover. A failure reads "Couldn't make today's plan" or "Couldn't run your weekly review" with the reason as a sentence (`lib/ai/errors`) and, after a failed request, "Trying again at 09:50." (one retry, 45 minutes later); its verb is **Plan my day** or **Run weekly review**, and it goes once the plan or a review exists. *Erratum, final re-verification:* the retry runs on the first tick at or after its time; one that can't run then (the plan window closed while the computer slept, a review's three days of catch-up passed, the plan or a review was made by hand, the automation was turned off) is dropped, and the notice keeps its reason and verb without the promise. A turn that throws before its request (its context unreadable) counts as a failed request: told, with the one retry. A review notice holds a week. The ready notices' verbs are Open Today and Open Review.
  - **Scheduler guards** (`lib/scheduler.ts`): the morning plan runs for the day model's day in the first half of the workday (at most five hours in), when there are open tasks, events that day or graded work due within 14 days, and the app was opened in the last two days (InboxSync posts `{action:'seen'}` to `/api/notifications` while a page is visible, at most every 10 minutes). The weekly review runs at its time, or on the first tick within three days after it, when the app was opened that week and the person did something the app logs; a weekly review saved by hand from three days before onward stands in for it. Jobs claim their day or week in one statement, so two servers on one database never both run them. *Erratum, final re-verification:* nor does the second server make them fail: a transaction that reads before it writes is immediate (classes, prep, calendar sync, the one-time import tidies), so it waits its turn instead of failing with "database is locked", and keeping classes current only reads when nothing changed; each job of a tick runs on its own, so one that throws never stops the rest. Settings' Inbox suggestions line reads "Graded work with nothing started, free windows, deferred tasks. At most 8 a day, inside working hours."; Morning plan adds "Skipped after two days without opening the app."
  - **Over-planning counts the person's plans.** A plan saved during an automatic run is marked as the scheduler's (`activity.created_by = 'scheduler'`), and the over_planning signal (`lib/patterns.ts`) leaves it out, so a daily morning plan never reads as "7 plans, 0 tasks done. No new plan today." Re-planning by hand still counts.

### 3.7 Focus player and document title

`src/components/shell/FocusPlayer.tsx`.

**Desktop:** a block in the sidebar footer, `w-54 rounded-lg bg-surface ring-1 ring-line p-3`. A 2px `--accent` progress line runs along its top edge.

```
●  Focusing in ZamonPrep            text-meta fg-3 (static 6px accent dot)
Interview 3 churned users           text-body font-medium fg, links to ?panel=task:id
23:14 of 50 min       27 min left   text-heading font-medium tabular / text-meta fg-3
[Done]  [End session]               sm secondary buttons; Done only when task_id exists
```

- **Over time:** the progress line turns `--warn` and "Over by 4 min" in `--warn` replaces "27 min left". No sentence, no animation.
- **On Today**, when the session's task is the Now task, the player collapses to one 28px row, "Focusing 23:14", which links to the Now block. The timer stays visible on every page. *Erratum, round 4:* only on the Today route and only while that Now block is rendered; everywhere else the player is the full block with Done and End session, even though the router keeps Today's page mounted, hidden, after you leave it.
- **Timing:**
  - Elapsed time is computed from `started_at` on mount, so the first paint shows the real time and **never `00:00`**. Before any data loads it renders `--:--`.
  - The display ticks every second.
  - Data is refreshed from `/api/shell` every 30s while the tab is visible, so sessions started by the assistant appear.
- **One-click actions:** **Done** (`POST /api/focus {action:'complete'}`; tooltip "Mark "X" done and end the session") and **End session** (`{action:'stop'}`). Shortcuts ⌘⇧↵ ("Complete task and end session") and ⌘⇧. ("End session"); the palette uses the same two labels. One implementation (`completeFocus` / `stopFocus` in FocusPlayer) serves the player, the palette, the shortcuts, the Now block and the Inspector:
  - Done marks the task done in every cached list at once (so no surface flashes its open state) and toasts "Completed "X"" with Undo. *Erratum, round 3:* Undo puts back what was there a moment before, not a to-do: the session runs again from its original start and the task is in progress (`POST /api/shell {action:'undo_focus_complete', id}`, `lib/focus.ts` `undoComplete`, with the id `{action:'complete'}` returns). The server clears the session's end, minutes and outcome, reopens the task to `in_progress` (which drops its completion from the activity log, so its minutes spent are as before) and removes a recurring task's new copy while it is untouched. The shell and the dashboard show the session again at once.
  - End session toasts "Logged 25 min on "X"" with Undo, which resumes the same session from its original start (`POST /api/shell {action:'resume_focus', id}`) and takes the logged time back.
  - *Erratum, audit Oct 2026:* **Start focus while another session runs** ends that one and toasts "Logged 20 min on “X”" with Undo, which goes back to the earlier session from its original start and puts the new task back to to-do (`POST /api/focus {action:'undo_switch', id, resume}`, `lib/focus` `undoSwitch`; only a task this start began is reset). Starts through `taskActions.startFocus` (the Now block, rows) and the Inbox's (`startFocusOn`) all toast it.
- **Rail** (52px sidebar): a 36px tile with the progress line on top and the time in minutes ("32m", then "1:05" from an hour), which fits the tile; the tooltip and accessible name keep mm:ss.
- **Document title:** `"23:14 Study CSC — Chapter 5"` while running.

**Mobile:** a 52px mini-player docked above the tab bar, with the 2px accent line on top. Task title in `text-body font-medium`, truncated; timer `text-ui tabular`. `Check` ("Mark "X" done and end the session") and `StopFilled` ("End session") 44×44 IconButtons. Tapping it opens the task Inspector sheet. On `/` it is not shown: the Now block already shows the session (law 5). `--dock-h` (toasts stack above it) follows the same rule: 56px, 108px with the mini-player, 0 while the keyboard is up (§3.9).

### 3.8 Assistant (Inspector panel and `/ai`)

`?panel=assistant` (⌘J) shows the **same single thread** as `/ai`, inside the 400px Inspector.

- **Header:** "Assistant" plus a `Maximize2` "Open full view" IconButton (goes to `/ai`) and ×.
- **Composer:** pinned at the bottom (§5.11 spec).
- **Page context:** attached automatically and shown as a `text-meta text-fg-3` line under the user turn: "Context: CSC 263".
- **Every in-page Ask action** ("Ask ▾" items, Study plan, Break it down, Break into next actions, Why this one?) opens this panel with its run streaming as an AgentRun (§4.19). That replaces the old AskResult that shoved pages down.
- *Erratum, round 2:* an Ask names the object it acts on and keeps ids out of its prose: `askAssistant({ label, message, mode, subject, ref })`. The run's header reads "Break it down: “Write the ZamonPrep pricing experiment”" (`subject`), the message says “Write the ZamonPrep pricing experiment” in quotes, and the id ("task t12", "project p3", "content k4") travels in an `[Ask: label|subject|ref]` marker at the end of the stored turn, before `[Viewing: …]`. The server never parses it; the model reads it as written. History reads it back, so a stored ask run shows the same label header as it did live, not a user bubble.

Plan results render into Today's spine as dashed blocks after `refreshAll()`.

### 3.9 Mobile navigation (<768)

**Top bar:** 48px plus `safe-area-inset-top`, `bg-surface`.
- On the left: the title in `text-heading` (or a back chevron plus title on detail views).
- On the right, three 44×44 IconButtons:
  - `⋯`: page actions such as Ask and secondary creates;
  - **Inbox**: icon plus the count as text, no red dot;
  - **New** (`Plus`): opens the palette in New task mode as a bottom sheet with the input anchored above the keyboard. *Erratum, round 3:* on a page whose own thing is not a task the + creates that thing, the page's `N` (§3.10), and takes its label as its name. It resolves in this order: a `usePageTopBarNew({ label, run })` registration; else the page's Create command that carries `kbd: "n"` (New project, New goal, Import syllabus, Log workout, New idea, Add memory, New event), run exactly as ⋯ › Create runs it; else, where `N` opens a choice (Learning's New ▾), a menu of the page's Create commands; else New task. A project workspace binds no `N`, so its + stays New task. New task stays reachable from every page's ⋯ › Search and the palette.

Capture and Inbox are therefore one tap from every screen.

**Tab bar:** 56px plus `safe-area-inset-bottom`. Items: **Today, Tasks, Calendar, Assistant, More**.
- 20px icons and `text-caption` labels.
- Active `--fg`, inactive `--fg-3`. No accent.
- **More** opens a full-height sheet with the sidebar's groups and counts (Areas, Direction, Memory, Settings).

**Stacking from the bottom:** tab bar, then the focus mini-player, then a docked composer (`/ai` and `/welcome`, `--composer-h`), then toasts (8px gaps). Page bottom padding equals the height of whatever is actually present.

**On-screen keyboard:** the viewport sets `interactive-widget=resizes-content`, and AppShell publishes `data-kb` on the root element (plus `--kb`, what the keyboard still covers) while a text field has focus and the visual viewport has shrunk by 120px or more. Meanwhile the tab bar and mini-player step aside and `--dock-h` is 0, so the field, its sheet and the toasts keep the room. *Erratum, round 3:* iOS Safari ignores `resizes-content` and overlaps the layout, so every sheet rides on `--kb` (0 where the layout resizes): the Dialog sheet pads its wrapper by it and takes it off its `max-h`, the Inspector sheet sits at `bottom: var(--kb)` with its height reduced by it, and the palette does the same with its own measure.

**Rules:**
- `100dvh`.
- No horizontal scroll on any route: `scrollWidth ≤ innerWidth` is a release gate, and every flex row gets `min-w-0`.
- Inputs use `text-input-touch` (16px). Targets are ≥44px.
- Dialogs, the Inspector and the palette become bottom sheets with a grabber and a sticky header (`Cancel`, title, `Save`). The header's Save is the verb alone ("Create", "Save", "Log"; its accessible name stays the full label), so the title keeps the centre and never truncates beside a desktop footer label. The palette sheet has its `Cancel` at the end of its input row.
- **Drag to dismiss** (`ui/useSheetDrag`): a touch on the grabber (a 44px-tall hit area) or the sheet's header drags the sheet with the finger; released past 80px or on a fast downward flick it slides away and closes (a dirty form still asks "Discard changes?"), otherwise it springs back. Taps on header buttons are unaffected.
- **Side insets:** the shell pads `safe-area-inset-left/right` (viewport-fit=cover), so a landscape phone's rail, pane and toasts stay clear of the notch. *Erratum, round 3:* so do the sheets. The Dialog, Inspector and palette sheets keep their plane edge to edge but pad their content by the side insets, and their top stops at `max(8px, safe-area-inset-top)` (heights `calc(100dvh - max(8px, env(safe-area-inset-top)) - var(--kb))`), so a header and its close button never sit under the status bar or the notch.
- Swipe gestures are extra. Every touch row shows a visible 32×44 `⋯`.

### 3.10 Keyboard

`src/lib/keys.ts` exports `useShortcut(scope, combo, handler, meta)`.
- **One registry with a scope stack:** `global` < `page` < `list` < `inspector` < `dialog`.
- Single-letter and chord shortcuts are disabled while focus is in an `input`, `textarea`, `select` or `[contenteditable]`, and while IME composition is active.
- **Single-key shortcuts can be turned off** (WCAG 2.1.4): a switch in Settings › General and at the foot of the `?` sheet (`SingleKeyShortcutsSetting`, saved per device). The sheet is also the palette's "Keyboard shortcuts" command (group General, shown while typing), so with `?` itself off the way back never needs a single key. Off, every shortcut whose first key has no ⌘, Ctrl or ⌥ (C, F, X, `?`, G chords) stops firing, leaves the `?` sheet and the palette, and its key caps and `aria-keyshortcuts` go (`useLiveCombo`). Named keys (arrows, Esc, ↵) and modified combos keep working.
- The same registry feeds tooltips, menu kbd hints, the palette, and the `?` sheet, so there is one source of truth.
- **No letter means two things.** Chords are namespaced: `G` then a letter only means go-to.

| Scope | Key | Action |
|---|---|---|
| Global | `⌘K` | Command palette (toggle) |
| | `C` | New task (palette, New task mode) |
| | `N` | This page's primary create when it is not a task: New event, New idea, Log workout, New goal, New project, Import syllabus, Add memory, New ▾ (Learning) |
| | `⌘J` | Assistant panel |
| | `G` then `H I T C U P L O F G R A M S` | Go to Today, Inbox, Tasks, Calendar, University, Projects, Learning, cOntent, Fitness, Goals, Review, Assistant, Memory, Settings |
| | `/` | Focus page search or filter (the field on screen; with none, the palette) |
| | `?` | Shortcut sheet |
| | `⌘\` | Collapse or expand the sidebar |
| | `⌘⇧↵` / `⌘⇧.` | Complete task and end session / End session |
| | `⌘Z` | Undo the newest change that offers Undo (outside text fields, which keep their own undo) |
| | `⌥N` | Move focus to the newest toast's first action; `Esc` there hands focus back |
| | `Esc` | Close the top layer |
| Item (focused row; on Today with no row focused, the Now task) | `J` / `K`, `↓` / `↑` | Move |
| | `↵` | Open in Inspector |
| | `X` | Complete or reopen |
| | `F` | Start focus |
| | `T` | Not today (defer to tomorrow) |
| | `S` | Schedule… (date menu) |
| | `P` | Priority… |
| | `M` | Move to project… |
| | `⌘⌫` | Delete (Undo toast) |
| Today page | `W` | What fits now (Fits popover, §4.18) |
| Calendar page | `←` / `→` | Previous / next week (or day) |
| | `.` | Jump to today |
| | `1` / `2` | Day / week view |
| | `N` | New event |
| Content board | `[` / `]` | Move the focused card one stage back / forward (announced in a live region) |
| Inbox panel | `U` | Toggle read |
| | `E` | Dismiss |
| | `↵` | Primary verb |
| Dialog, Inspector forms, approvals | `⌘↵` | Submit, or approve the focused approval |
| Palette | `↵` / `⌘↵` / `⇧↵` / `Tab` | Add task / let the assistant file it / full composer / ask the assistant |
| Assistant composer | `↵` / `⇧↵` / `↑` (empty) | Send / newline / edit last message |

Every action is also reachable without shortcuts, through visible buttons, `⋯` menus and ⌘K.

*Erratum, round 6 (audit Oct 10):* the item keys also act on the task open in the Inspector while focus is inside its panel (Inspector scope; F, X, T, S, P, M, ⌘⌫, which also closes the panel), so the kbd hints in its `⋯` menu and the palette's "This task" rows all work. With the cursor on a list row instead, the list's keys act on that row.

### 3.11 Data layer and states

`src/lib/client.ts` is rewritten. It keeps the same exports: `api`, `mutate`, `useData`, `refreshAll`, `sendChat`, `useNow`.

**SWR cache.** A module-level `Map<url, {data, error, ts}>`.
- `useData` returns cached data immediately (stale-while-revalidate) and revalidates in the background.
- **Skeletons render only on a cache miss**, so returning to Today 15 times a day paints instantly.
- In-flight requests for the same URL are deduped (fixing the double `/api/dashboard` fetch).
- It returns `{ data, error, reload, isValidating }`. *Erratum, round 4:* and `errorStatus`, the failed response's HTTP status (null with no error, or when the server didn't answer), so a page tells a missing record by `errorStatus === 404`, never by comparing `error` with the sentence (§4.19 reads the `ApiError`'s status the same way).

**Stable revalidation.** The header and Now block do not re-render when the data is unchanged. The Now block crossfades (150ms) only when `snapshot.next.id` changes.

**Optimistic `mutate`.** `mutate(url, method, body, { optimistic?(cache), rollback?, toast? })` applies the change locally first, rolls back on failure, and shows an error toast with Retry. Every call site catches; there are no unhandled rejections.

**Deferred commits for destructive actions.** Delete task, delete entity, dismiss, clear all and disconnect calendar all work the same way:
1. The row is hidden optimistically.
2. The request is sent when the 6s Undo toast expires, or on `pagehide` via `fetch(..., { keepalive: true })`.
3. Undo cancels the request.

**Undo for defer.** It restores the cached `scheduled_for` and `reschedule_count` with `PATCH /api/data/tasks/:id`.

**Shell data.** One lightweight endpoint, `GET /api/shell` (§8.3, Phase 1), returns `{ counts: { today, tasks }, inbox: { unread, pending }, focus, doneToday, hasApiKey, model }`. The shell polls it every 30s while visible and on `refreshAll`. **The shell never fetches `/api/dashboard`.**

**Errors.** Every page reads `error` and renders `<ErrorRow>` (§4.14). No route can sit on an endless "Loading…".

*Erratum, round 6 (audit Oct 10): scoped reads, scoped refreshes.* No page reads the whole task table. `GET /api/data/<table>` takes filters (`lib/data-query`): a comma list for `status` and `*_id` columns (`course_id=any|none`), `ids=`, `limit=`, and for tasks `done_since=` (leaves out tasks finished before it), `done_before=` and `latest_done=goal|project` (adds each goal's or project's last done task). `lib/task-cache` builds the URLs (`tasksUrl`, `goalWorkUrl`, `projectDoneUrl`) and `listTakes` says which lists an optimistic new task joins. Calendar reads open tasks plus those finished since its range starts; Goals open tasks plus the last 8 days plus each goal's last done task; Projects the same for done tasks; University course tasks; the task Inspector the task by id (open ones come from the ranked list); Today's spine only its planned ids; the Logbook its weeks, plus a `done_before` probe for "Show older" (a search still reads every finished task). *Erratum, final pass (performance-3):* University reads open course work plus `done_prep=live` (the done prep of items still upcoming and ungraded, all Up next's "2 of 5 prep" counts), never every course task ever done (`COURSE_WORK_URL`); a syllabus import's panel reads its to-dos by id. A Tasks search sends `q=` (`lib/task-search`, the one match views.ts and the server both run: every word in the title, project name, course code or name), so the server returns only the finished matches, asked once the typing pauses for 200 ms; the matches seen so far stay on screen meanwhile. After a write, `mutate` and `deferCommit` revalidate what it can have changed (`refreshAfter`): a plain table list only when the write reaches that table (its own, or one whose links a delete clears), every aggregate endpoint always. `refreshAll()` still revalidates everything, for the assistant and a tab coming back.

**Skeleton timing.** Skeletons appear after 150ms and stay at least 300ms, at exact final dimensions.

### 3.12 Assistant offline (no API key)

- The ApiKeyBanner is deleted.
- The sidebar Assistant row reads "Offline".
- Every Ask control is disabled, with the tooltip "Assistant offline. Add your API key in Settings." Where only a few words fit (menu items, palette rows) the hint on the right reads "Assistant offline" (`OFFLINE_HINT`). A page's palette command that hands work to the assistant sets `ask: true`, and the palette and the mobile `⋯` menu disable it offline in any group.
- The palette's ⌘↵ and Tab rows are disabled. *Erratum, Oct 2026 audit:* the search footer keeps both keys as one hint, `Tab ⌘↵ Assistant offline`, and pressing either shows the toast "Assistant offline" (detail "Add your API key in Settings.", action Settings) instead of doing nothing. The typed text stays, so ↵ still adds it.
- The `/ai` composer is disabled with a single row of copy.
- Settings › Assistant is the only place that shows the `.env.local` instructions.
- Capture (↵) keeps working.

---

## 4. Component specs

Everything lives in `src/components/ui/` (primitives) or `src/components/{shell,task,today,assistant,charts}/` (shared composites). There are no page-local reimplementations and no `!` overrides. Variants are props.

### 4.1 Button, IconButton, SplitButton

Base classes: `inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-ui font-medium focus-ring transition-colors duration-150 hover:duration-0 motion-safe:active:scale-98 disabled:opacity-45 disabled:pointer-events-none`.

| Variant | Classes | Use |
|---|---|---|
| `primary` | `bg-primary text-on-primary hover:bg-primary/90` | **One per view.** Never accent. Inside `DemotePrimary when={…}` it renders as secondary: HeaderBar wraps its actions, and the Now block its buttons, in one that holds while an Inspector is open (it carries its own primary, law 3). *Erratum, round 4:* a Dialog and a Popover reset it (`DemotePrimary when={false}` around their content): an overlay is its own view and keeps its primary even when opened from a demoted region, so no call site resets it. |
| `secondary` | `text-fg ring-1 ring-inset ring-line-strong hover:bg-hover` | Default for most actions, including Ask ▾ |
| `ghost` | `text-fg-2 hover:bg-hover hover:text-fg` | Toolbars, inline links, "View all" |
| `danger` | `text-bad hover:bg-bad-subtle` | Delete inside menus and the Inspector |
| `danger-solid` | `bg-danger text-on-danger hover:bg-danger/90` | **Only** for confirm-delete and approve-delete/cancel |

| Size | Classes | Icon |
|---|---|---|
| `sm` | `h-7 px-2.5` (28px) | 14 |
| `md` | `h-8 px-3` (32px) | 16 |
| `lg` | `h-11 px-4 text-touch` (44px, mobile default) | 16 |
| `xl` | `h-12 px-4 text-touch` (48px, mobile Now Start only) | 16 |

**States and slots:**
- **Loading:** the label stays. A 14px spinner replaces the leading icon after 150ms, `aria-busy` is set, and double submits are blocked.
- **Kbd slot:** 8px after the label ("New task C"). On primary buttons the kbd text is `text-on-primary/70` with no fill.
- **Labels:** verb plus object. A lucide icon may lead the label. Text glyph prefixes and trailing arrows are banned.
- **Fluid** (*erratum, round 3*): buttons keep their size (`shrink-0`) unless `fluid`, which lets one shrink with its row (`min-w-0 max-w-full shrink`), for a label that can be long; the part that may truncate sits in an inner `min-w-0 truncate` span. `buttonClass({ fluid })` does the same for a Link. The Now block's "Start {task} 5 min" is the case: the title truncates, the length never.
- **On canvas** (sidebar), hover uses `bg-nav-hover`. On raised layers, `bg-menu-selected`.

**IconButton:** square `size-7`, `size-8` or `size-11`, ghost (or `secondary`, or `danger` for the Inspector's Delete shown as an icon on phones). `aria-label` is required, and a Tooltip shows the label plus the shortcut. Button, SplitButton and IconButton take an optional `iconClassName` for the icon (a fill or a tone); the icon keeps its size and stroke.

**SplitButton:** the main segment, then a `w-px h-4 bg-current/20` divider, then a `w-6` chevron segment that opens a Menu.

### 4.2 Fields

**Field wrapper** (`<Field label hint error>`): it wires `htmlFor`, `id` and `aria-describedby`.
- Label: `text-meta font-medium text-fg-2 mb-1.5`.
- Hint: `text-meta text-fg-3 mt-1`.
- Error: `text-meta text-bad mt-1` with a 14px `CircleAlert`.
- Errors appear beside the field that caused them.

**Input:** `h-8 w-full rounded-md bg-field px-2.5 text-body text-fg ring-1 ring-inset ring-edge placeholder:text-fg-3 hover:ring-fg-3 focus-ring max-md:h-11 max-md:text-input-touch`. Focus shows the focus ring; the border color does not change and is never accent.

**Textarea:** same classes plus `field-sizing-content py-2 min-h-[calc(3lh+16px)] max-h-[calc(12lh+16px)]`, with a JS autosize fallback.

**NativeSelect:** allowed **only** inside `Dialog` and `EntityForm` (Phase 1). Input classes plus `appearance-none pr-7` and a 14px `ChevronDown` on the right. Human labels only ("In progress", never `in_progress`). It inherits `color-scheme`.

**Combobox:** used for Inspector property rows, the TaskComposer, and quick-create popovers.
- The trigger is a ghost sm button showing the value.
- A Popover list opens with 32px items. A search field appears above the list when there are more than 7 options.

**DateInput:** used in the TaskInspector, TaskComposer, calendar quick-create, Log reading, and the course what-if.
- A text input that parses `today`, `tomorrow`, weekdays, `oct 19`, `in 3 days`, `next week`.
- A `CalendarDays` IconButton opens a MiniMonth popover.
- On blur it shows the formatted value ("Mon, Oct 12").
- Unparseable input shows the inline error "Try "fri" or "oct 19"" and marks the field `aria-invalid`; `onValidityChange` reports it to a form outside a Dialog.
- `MiniMonth fill` takes the container's width (a phone sheet), the day circles centred in their columns.
- *Erratum, round 3:* the task date picker (`task/DatePicker`: the Inspector's Do on and Deadline, the TaskComposer, the row's Schedule… and Set deadline…) is a 228px `DatePopover` on desktop only. In the phone layout it is a Dialog sheet titled by its label ("Do on", "Deadline") with no primary: the same field, quick picks and a `MiniMonth fill` across the sheet (44px days on a 51px pitch at 390px), focus on the month rather than the field, and a pick closes it.

**TimeField** (`ui/TimeField`): a 24-hour text field ("09:30") shared by the event form and EntityForm; it reads "930", "9.30" and "9:30 pm", and ↑/↓ step 15 minutes. Native `time` and `datetime-local` inputs are banned: they follow the browser's 12-hour locale (§2.5). EntityForm's `date` is a DateInput and its `datetime` a DateInput plus a TimeField, joined as `YYYY-MM-DDTHH:mm` (a day with no time is stored as the day). Paired `half` datetime fields stack below 768px.

**Validation:** number fields clamp (progress 0–100, level 0–5, weight and grade 0–100, minutes 1–600, focus length 5–180).

### 4.3 Segmented, Tabs, Switch

**Segmented** (modes and filters, one style everywhere):
- Track: `inline-grid grid-flow-col auto-cols-fr h-8 rounded-lg bg-sunk p-0.5 ring-1 ring-inset ring-edge`. Compact is `h-7`; mobile is `h-11 w-full`.
- Items: `rounded-md px-2.5 text-ui font-medium text-fg-3`. The grid gives equal fixed widths, so nothing jumps.
- Selected: `bg-raised text-fg ring-1 ring-edge shadow-now`. Under forced colors, which drop fills, rings and shadows, the selected item draws a 1px outline (the 2px focus ring still reads as more), and a Tabs underline is `CanvasText`.
- Counts: `text-meta text-fg-3 tabular ml-1.5`.
- Semantics: `role="radiogroup"`, arrow keys.
- `allowUnset` variant (Energy): clicking the selected item clears it, and the trigger then reads "Not set".

**Tabs** (sub-pages only: the project workspace):
- Inside the SubBar, `h-10 gap-5`.
- Items: `text-ui font-medium text-fg-3`. Active: `text-fg` with a 2px `--fg` underline flush with the sub-bar bottom (`after:` pseudo-element). Never accent.
- Counts: `text-meta text-fg-3`.
- The first tab's text aligns with the page gutter.
- `role="tablist"`, arrow keys, synced to `?tab=`.
- On mobile it scrolls horizontally with a 24px edge fade, and the active tab is scrolled into view. *Erratum:* the fade is a transparency mask (`ui/scrollFade.ts`) on the trailing edge, both edges once scrolled. Segmented tracks that scroll on phones get the same fade and scroll the selected option into view inside the track only.

**Switch:**
- Track: `w-8 h-4.5 rounded-full`. On: `bg-fg` with a `bg-surface` knob (neutral, never accent). Off: `bg-edge`.
- Knob: `size-3.5`, 120ms translate.
- `role="switch" aria-checked`.

### 4.4 Badge (exceptions only, at most one per row)

`inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-meta font-medium`. Allowed for exactly four cases:

1. **Needs approval:** `bg-warn-subtle text-warn`.
2. **Sync failed** (calendar source): `bg-bad-subtle text-bad`.
3. **Proposed** (assistant suggestion not yet applied): `border border-dashed border-edge text-fg-2`.
4. **Paused / Archived** (only in lists that mix statuses): `ring-1 ring-inset ring-line-strong text-fg-3`.

Everything else is plain text in a fixed column or a sentence. There is no `.chip`.

### 4.5 Metadata rules (the replacement for chip soup)

1. **Fixed columns** (compact lists, tables). Each fact owns a fixed-width, right-aligned, tabular column. The eye scans down, not across.
2. **One context line** under a title (comfortable rows). At most two facts, told apart by an icon and a 12px gap, not by punctuation. Example: `● ZamonPrep    [RotateCw] Deferred 4×`.
3. **Sentences** for anything explanatory: "Due Monday, 30% of your CSC 263 grade, and it moves Graduate successfully."

Banned in JSX text and string literals: `·` (U+00B7), `│`, `|` used as a separator, em-dash labels (`WORD — fragment`), trailing `→`, and glyph prefixes. Lint enforces this (§7.2).

### 4.6 StatusCircle and priority

A `<button>` with `aria-label="Complete "{title}""`.
- Visual size: 16px on desktop, 20px on touch.
- Hit area: 32×32 on desktop (`before:-inset-2`) and 44×44 on touch (`max-md:before:-inset-3`).

| State | Rendering |
|---|---|
| todo | 1.5px ring in `--fg-3` |
| **P1** | Ring in `--bad`. This is the only colored priority. |
| **P2** | 2px ring in `--fg-2` (weight, not hue) |
| P3–P5 | Default ring. **Priority renders nothing.** |
| in progress | Half pie in `--fg-2`. Becomes `--accent` while a focus session runs on that task. |
| done | `--fg-3` disc with a check knocked out in `--surface`. The title gets a strikethrough in `--fg-3`. Only a struck title carries `line-through` (open titles hold a transparent decoration color, so the strike can still fade in): forced colors repaint decoration colors, and a transparent strike would cross out every open task. *Erratum:* lists where every row is done (the Logbook) keep the title in `--fg-2` without the strike (`strike={false}`); completing a row still strikes it. |
| blocked | Dashed ring (`2 2`) in `--edge` (the ring is the toggle's only boundary, so it needs 3:1; `--fg-4` is decoration only) |
| cancelled | Ring in `--edge` with a small x in `--fg-4` |

There is no priority column on task rows. The P-pill and the raw score are deleted from rows; the score lives only in the Inspector's "Why it's ranked here."

In goal and project lists, priority is a word in `text-ui text-fg-2` in a 72px column: "Critical" (1) or "High" (2). Priorities 3–5 render blank.

### 4.7 TaskRow (the most-used component)

`src/components/task/TaskRow.tsx`. It has exactly two desktop densities plus one automatic mobile layout.

**Compact** (`/tasks`; single line, 36px):

```
grid h-9 items-center gap-x-3 px-3 -mx-3 rounded-md
grid-cols-[20px_minmax(0,1fr)_minmax(0,240px)_120px_48px_88px]
@max-[1180px]:grid-cols-[20px_minmax(0,1fr)_120px_48px_88px]     (reason column hidden; list wrapper is @container)

│ ( ) │ Email Prof. Lee about midterm coverage │ Due tomorrow        │ ● CSC 263  │  10m │ [Flag] Tomorrow │
  c1    c2 title                                 c3 reason             c4 context   c5     c6 date
```

| Col | Content | Style |
|---|---|---|
| c1 | StatusCircle | §4.6 |
| c2 | Title. Truncated, with a `title` attribute. It is a `<button>` that opens `?panel=task:id`. | `text-body text-fg` |
| c3 | Reason (override order below) | `text-meta text-fg-3 truncate`. Truncates before the title does. |
| c4 | 6px area dot plus course code (preferred) or project name. Hidden when grouped by that dimension or inside its own project or course. | `text-meta text-fg-3 truncate` |
| c5 | Estimate (`50m`, `1h 30m`) | `text-meta text-fg-3 tabular text-right` |
| c6 | **Deadline** (`Flag` 12 + DueLabel, toned per §2.5), otherwise scheduled date (`CalendarDays`, `--fg-3`), otherwise blank | `text-meta tabular text-right` |

**Reason override order (c3, and the context line on comfortable rows):**
1. A focus session is running on this task: `Timer` 12 + "Focusing 23:14", in `--accent`.
2. `reschedule_count ≥ 3`: `RotateCw` 12 + "Deferred 4×", in `--fg-3` (**neutral**).
3. Blocked: `Lock` 12 + "Waiting on "Set up vLLM locally"". The blocking title comes from `depends_on` resolved against the ranked list on the client (Phase 1).
4. Otherwise the engine's `reasons[0]`, sentence-cased ("30% of CSC 263 grade"). Only positive reasons: the engine's caveats (`CAVEAT_REASONS` in `lib/format.ts`: "longer than your free time", "blocked by another task") explain a lower rank and never show as a reason, here or in any reason sentence; the Now block's fit line covers the free-time overrun. *Erratum:* the most specific engine reason, not the first: grade weight, then unblocks, then due, then the rest. *Round 2:* a "Moves …" reason is never a row's reason, in c3 or line 2: the engine's order is by score, which puts the same goal on most rows, so Upcoming read "Moves “Graduate successfully”" down the page (and inside a project or goal it is the page's own). The Now block's reason sentence and the Inspector still say it. Line 2 of comfortable and mobile rows adds only a weight or unblocks reason. When c6 shows a date, c3 never repeats it: no "Overdue" beside "Oct 6", no "Due tomorrow" beside "Tomorrow", no "Scheduled for today". "Longer than your free time" is in `SKIP_REASONS` too, so rows, project sublines and sentences all drop it (and the engine only applies the penalty with 15 or more free minutes). *Erratum, round 6 (audit Oct 10):* every row the engine gave a positive reason shows one in c3. The preferences above still pick first; when they leave nothing, c3 falls back to the date reason even beside its date ("Due tomorrow" beside "Tomorrow", as the §5.2 mock shows), then to the "Moves …" goal. Under 1080px of list width (the reason column's breakpoint) a compact row takes the phone's two-line form: c3 and c4 hide and line 2 carries the context and c3's reason, so a pushed Inspector or a 1280 window never hides why a row ranks where it does. Every reason carries `data-reason` for the rendered audit.

**Comfortable** (Today, the workspace, Learning; two lines, `min-h-13`; a row with no line 2 is `min-h-11`):

```
grid grid-cols-[20px_minmax(0,1fr)_88px] gap-x-3 px-2 -mx-2 py-1.5 rounded-md
[( )]  Study CSC — Chapter 5 (BSTs)                                  [Flag] Mon
       ● CSC 263    [RotateCw] Deferred 4×                            (trailing: exactly one value)
```

- Line 2 holds the area context plus at most one signal (from the override order).
- **Exactly one trailing value:** the deadline if overdue or ≤7 days away; otherwise the timebox start ("14:00") if planned today; otherwise the estimate in `--fg-3`.

**Hover and focus-within actions (both densities):**
- An absolutely positioned cluster: `absolute inset-y-0 right-0 flex items-center gap-1 pl-2 pr-1 bg-inherit rounded-r-md` (comfortable rows: `items-start pt-1`, on the title's line).
- It sits over c4–c6 (compact) or over the trailing slot (comfortable).
- `opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto`.
- **Solid background, no gradient mask, reserves no width.**
- Contents are 28px ghost IconButtons with tooltips:
  - `Play` "Start focus" (F; hidden when already focusing);
  - `ArrowRight` "Not today" (T);
  - `Ellipsis` menu: Open, Start focus, Start 10 min, Schedule…, Set deadline…, Priority ›, Move to project ›, Break it down, Cancel task, Delete.
- *Erratum, confirmation pass (shelved work):* `TaskList startable={false}` drops Start focus from every row in the list: the hover `Play`, F, the palette's "Start focus", and Start focus and Start 10 min in `⋯` and the phone's sheet (`TaskMenuItems startable`). A closed project's peek (§5.5) uses it, since what a done or archived project left open is not up next (§5.1).
- *Erratum, last gaps:* the rule is the task's as well as the list's. A shelved row (`isShelved`, §5.5) drops the same Start focus items in any list, and a closed project's own page passes `startable={false}` to its lists (§5.6).

- **Phones:** the whole row opens the task: the title button's `::after` covers the row, and the circle, the trailing value and `⋯` sit above it (`relative z-1`).

**Row states:**
- Hover: `bg-hover`.
- Keyboard cursor: `bg-selected`.
- Tab focus: `focus-ring-inset`.
- Done: the strikethrough animation from §2.9.

**Behavior:**
- Complete: the choreography in §2.9, plus the toast "Completed "X"" with Undo (POST `reopen`). Recurring tasks add "Next one Mon."
- Defer: the toast "Not today. Deferred 5× now." with Undo.
- Both are optimistic.
- *Erratum, audit Oct 2026 (repeating tasks):*
  - **A date pick off the rhythm.** Not today and Reschedule move only that occurrence. A date picked by hand (Schedule…, Set deadline…, the Inspector) that leaves one occurrence of a repeating task off its series' grid or deadline offset (`lib/recurrence` `offRhythm`) toasts "Moved only this “X”" (or "Scheduled “X” for Sat" with "Only this one moved. Next one Mon.") and offers **Repeat from Sat**, which makes the new dates the series' rhythm (`POST /api/tasks/:id/action {action:'repeat_from_here'}`, `repo.restartSeries`). It has no Undo (the old anchor isn't kept); move the dates and run it again instead.
  - **Cancelling a finished repeating task** keeps its next occurrence: only its completion leaves the log. Reopening it (to-do or in progress) drops the untouched copy its completion spawned.
  - *Erratum, final re-verification:* **finishing late never skips an occurrence that is still due.** A series with a deadline spawns its first date after the finished one whose deadline is still ahead, so last week's lab (Mon, due Fri) ticked on Monday at 00:30 or on Tuesday still leaves this week's, due Friday; without a deadline, the first date after today too, where today is the app's day (§8.3: 00:30 is still the evening before). When that next one's Do on day has already come, the toast reads "Next one due Fri." instead of "Next one Mon." (`lib/recurrence` `nextTaskDates`, with the profile's hours).

**Mobile (<768), automatic:**
- `grid min-h-13 grid-cols-[20px_minmax(0,1fr)_auto_32px] gap-x-3 py-2`.
- Title in `text-touch`, up to two lines.
- Line 2 in `text-meta text-fg-3`: context plus one signal.
- Trailing value top-right in `text-ui tabular`.
- A **visible** `Ellipsis` button (32×44) opens an action sheet. *Erratum, round 6:* a `Dialog` (a bottom sheet on phones) titled with the task, holding the ⋯ menu's items in `MenuSheet` (`ui/Menu`): the same items, keys and close-on-select as the desktop menu, every item at the thumb wherever the row sits. Choosing an item closes the sheet before it runs, so Priority… and Move to project… open above the page. *Erratum, final re-verification:* the ⋯ says what it opens, `aria-haspopup="dialog"` (the desktop hover ⋯ stays a `menu` trigger).
- Swipe right completes (72px reveal, `Check` on `--good-subtle`). Swipe left defers to tomorrow (`ArrowRight` on `--selected`).
- Hover clusters never render on touch (`@media (hover:none)`).
- There are no invisible tap targets.

**Semantics:** the list is `role="list"`, and each row is a `role="listitem"` containing real buttons.

### 4.8 Headers and lists

**SectionHeader:**
- `flex h-6 items-center justify-between mb-3`.
- `<h2>` in `text-heading text-fg`, plus an optional count in `text-ui text-fg-3 tabular ml-1.5`. The count may be a short phrase ("2 left", "All done").
- An optional right action: ghost sm, or a text link in `text-ui text-fg-2 hover:text-fg hover:underline` ("All 10 tasks", "Calendar"). No arrows.
- Sections are separated by `mt-10`.

**GroupHeader:**
- `<h3>` (or `<h2>` with `level={2}` where the groups sit right under the page's h1: Tasks groups, Goals areas, Memory groups, Agenda days), `sticky z-5 h-8 flex items-center gap-1.5 bg-surface text-ui font-semibold text-fg-2`, plus a `text-fg-3` count.
- A 12px chevron hangs 16px to the left on hover and toggles collapse (state persisted).
- It sticks at `top-12` (no sub-bar) or `top-22` (with sub-bar). *Erratum (phones):* `top-0`, or `top-14` under the 56px phone sub-bar (see §3.3).
- An optional right action (for example "Reschedule ▾").

**Lists** sit directly on the surface. Rows have no dividers and 2px gaps; groups are separated by 24px. Hairline dividers appear **only in tables** (Review, University courses, Memory, Settings, Fitness measurements and nutrition).

**Table:**
- Header row: `h-8 text-meta font-medium text-fg-3` in sentence case, with a `border-b border-line`.
- Body rows: `h-9` (desktop) or `h-12` (touch), with `border-b border-line`.
- Text left-aligned; numbers right-aligned and tabular.
- The whole row is a button when it has a destination. *Erratum, round 4:* its inset focus ring never crosses text: the button reaches over the row's side padding (Memory), the table pads its cells 8px (Fitness measurements), or a full-row `::before` overlay carries the ring (University's Up next).

### 4.9 PropertyRow, TaskInspector, TaskComposer

**PropertyRow:** `grid grid-cols-[96px_minmax(0,1fr)] h-8 items-center`.
- Label: `text-meta font-medium text-fg-3`.
- Value: a ghost button in `text-ui text-fg` that opens a Combobox, DateInput or Segmented popover.
- It saves on change (optimistic `PATCH /api/data/<table>/:id`) and flashes a 1.5s `Check` "Saved" in `text-meta text-fg-3`.
- *Erratum, final re-verification:* `wrap` makes a read-only text row wrap, label and value, instead of truncating. The row is top-aligned and each first line sits where a one-line row's text does. Only an approval's Details use it (§4.19).

**TaskInspector** (`?panel=task:12`) replaces the 15-field modal for editing:

```
CSC 263 / Task                                    [⋯] [X]
( ) Study CSC — Chapter 5 (BSTs)                            text-title, inline-editable
Add a description…                                          text-reading, autosize
Status       In progress
Priority     High
Do on        None
Deadline     Mon, Oct 12, in 4 days
Estimate     50m
Energy       High
Course       ● CSC 263
Project      University
Goal         Graduate successfully   (from project)         inherited goal in fg-3
Blocked by   None                                           depends_on picker (new; column exists)
Repeats      Never
More         Category, Difficulty, Assessment               collapsed disclosure
Assistant notes  …                                          ai_notes, labeled with provenance
Why it's ranked here                                        text-ui font-semibold
Due in 4 days. Moves Graduate successfully.                 reasons[] as sentences, text-ui fg-2
30% of the CSC 263 grade.                Score 76.9         score: text-meta fg-3, only here
─────────────────────────────────────────────
[Start 50 min]  [Not today]                       Delete    sticky footer; Delete is deferred with Undo ("Start focus" with no estimate)
```

All 15 fields are preserved: title, description, project, goal, course, priority, deadline, do on, estimate, energy, status, difficulty (1–5 segmented), category, repeats, notes. Enums render as words.

*Erratum, audit Oct 2026:* under the reasons, "Why it's ranked here" adds what lowered the rank in `text-ui fg-3` ("Held back: planned for Monday and waits on “Set up vLLM locally”."), from the engine's `holds`; a task in a dependency loop says so ("It waits on a task that waits on it…"). A past Do on day reads "planned for Thursday", never "scheduled for today". A course task inherits its course's project goal ("Graduate successfully (from course)").

*Erratum, last gaps:* a shelved task (its project done or archived, §5.5) has no Start or Resume in the footer, which is [Not today] and Delete, and no F, palette "Start focus" or Start items in `⋯`. A session already running on it keeps Done and End session.

**TaskComposer** (⇧↵ from the palette, "New task" on `/tasks`, or "Add task" ⇧↵):
- A 560px Dialog.
- Context breadcrumb in `text-meta text-fg-3` ("New task in ZamonPrep").
- Title in `text-title`, borderless, with the same parsing as capture.
- "Add description…" in `text-reading text-fg-3`.
- A row of ghost sm property triggers: Project, Priority, Deadline, Do on, Estimate, `⋯` (Goal, Course, Energy, Difficulty, Category, Repeats, Status, Notes).
- Footer: a "Create more" switch on the left; Cancel and **Create ⌘↵** on the right.
- Context defaults (`project_id`, `goal_id`, `category`) pass through exactly as the old TaskEditor did.

### 4.10 Menu, Popover, Tooltip

- **Positioning:** in-house `src/lib/ui/position.ts` (rect math plus flip and shift, ~60 lines), rendered in a portal. No dependency.
- **Menu:**
  - `min-w-50 max-w-80 rounded-lg bg-raised shadow-pop p-1`; sets `--ring-gap: var(--raised)`.
  - Items: `h-8 rounded-md px-2 gap-2 text-ui text-fg-2`, 16px icon in `--fg-3`, kbd on the right. Highlight: `bg-menu-selected text-fg`. Destructive items: `text-bad`.
  - Separator: `h-px bg-line my-1`. Group label: `h-6 px-2 text-meta font-medium text-fg-3`.
  - Opens on `pointerdown`. Arrow keys and type-ahead work. Esc closes it and returns focus.
- **Popover:** `rounded-lg bg-raised shadow-pop p-3`, with an explicit width per use. Tab past its last control closes it and moves on to whatever follows the trigger; Shift+Tab before its first closes it onto the trigger (it is portaled, so keyboard users would otherwise land at the top of the page). Focus moves to its first control on open; *erratum, round 3:* on a touch screen (`pointer: coarse`) to the panel itself, so a text field never raises the keyboard unasked.
- **Tooltip:** `rounded-md bg-raised shadow-pop px-2 py-1 text-meta text-fg` plus a Kbd. The first tooltip appears after 500ms; others are instant for the next 600ms. It is hoverable: leaving the trigger waits 100ms, the pointer can rest on the tooltip, and it hides when the pointer leaves both or on Esc (WCAG 1.4.13). No tooltip on disabled controls, except the "Assistant offline" reason.

### 4.11 Dialog and Sheet

`src/components/ui/Dialog.tsx` wraps a native `<dialog>` with `showModal()`, which gives a focus trap, an inert background and the top layer. It returns focus to the opener and locks body scroll.

- **Width:** `w-120` (form) / `w-140` (composer) / `w-180` (wide). `rounded-xl bg-raised shadow-dialog`.
- **Header:** 52px, title in `text-heading` plus a 28px close button.
- **Body:** `p-5`, a single-column Field stack (two columns only for paired short fields such as Start/End).
- **Footer:** 56px, sticky, `border-t border-line`. Optional left content; on the right, Cancel (ghost) and the primary. ⌘↵ submits.
- **Invalid fields hold the save:** while any control in the panel is `aria-invalid="true"` (a half-typed date), Save and ⌘↵ move focus to it instead of submitting; its own message says what is wrong. *Erratum, round 3:* the same holds the first time: when `onSubmit` returns (or resolves) and the dialog is still open with a field newly marked invalid ("This can't be empty."), focus moves to the first one on the next frame, so its label, invalid state and message are announced instead of nothing (WCAG 3.3.1, 4.1.3).
- **Close:** Esc or a backdrop **click** (not mousedown) closes only when the form is clean. Otherwise an inline footer bar asks "Discard changes?" with [Keep editing] [Discard]. While the question is up, Esc or a backdrop click answers Keep editing; only Discard throws the edits away.
- **Confirm** (only for irreversible actions with no undo, such as Clear history): a 400px Dialog. The title names the object ("Clear 142 messages?"), one line gives the consequence ("Memories are kept."), and the buttons are [Cancel] and [Clear history] (danger-solid).
- **Mobile:** every Dialog renders as a sheet (§3.9).
- **Opening focus:** the element marked `data-autofocus` (EntityForm marks its first field on create), else the first field. *Erratum, round 3:* on a touch screen (`pointer: coarse`) focus rests on the panel instead, as a touch Popover's does (§4.10), so a sheet such as Log workout doesn't raise the keyboard unasked and cover itself; a tap on the field brings it. The same holds after Keep editing. Invalid fields still take focus on a save (above).

### 4.12 Toast

`src/components/ui/Toast.tsx`, in-house (~120 lines).
- **Position:** bottom-right of the content pane at a 16px inset. On mobile, bottom above the tab bar and mini-player, full width minus 32px. *Erratum, Oct 2026 audit:* on `/ai` the stack also sits 8px above the docked composer on desktop (`--composer-h`), so a toast never covers Send. *Audit Oct 10:* `/welcome` docks the same composer during the interview and publishes its height the same way.
- **Surface:** `w-90 rounded-lg bg-raised shadow-pop px-3.5 py-3`.
- **Content:** a 16px icon (`Check` in `--fg-2`, `CircleAlert` in `--bad`, or a spinner), the message in `text-ui text-fg` (secondary part in `--fg-3`), and up to two ghost sm actions (Undo, Open, Retry, Review).
- **Timing:** 5s, or 6s with an action. Pauses on hover, while the document is hidden, and while any toast has keyboard focus. Max three stacked, 8px apart, no scale stacking.
- **Keyboard:** `⌘Z` runs the newest Undo (Undo buttons show the `⌘Z` hint) and `⌥N` focuses the newest toast's first action (§3.10), so Undo never sits 100 tab stops away before it expires.
- `aria-live="polite"` on a plain container, not a landmark (Settings has its own Notifications section).
- **Error details** come from the data layer as one sentence with the fix (§6.7): "The server isn't responding. Check that Personal OS is running, then retry.", "The server hit an error. Retry, or reload the page.", "It no longer exists. Reload the page." Raw transport and server strings ("HTTP 500", "Failed to fetch", "not found") never reach a toast or an ErrorRow.
- **Copy never uses separators.** Example: `Completed "Gym — upper body"  [Undo]`.
- *Erratum, Oct 2026 audit:* a message over 100 characters (a long project name in it) shows cut with "…" (`clipMessage`; a quote the cut leaves open is closed) and is read whole by screen readers; a long word breaks instead of widening the toast. The detail, which carries the fix, is never cut.

### 4.13 Kbd

`inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-sm bg-sunk px-1 text-caption text-fg-3` (fg-3 on sunk is 5.78 / 5.49). One cap per key with 2px gaps. Uses the system font, not mono. Sequences render as "G then T", with "then" in `text-caption text-fg-3`.

### 4.14 Empty, loading, error

- **Section empty:** one line in `text-ui text-fg-3` plus one inline ghost action, left-aligned at the section's content edge. Example: "Nothing due today.  Add task".
- **Page empty:**
  - left-aligned, 64px from the top of the content;
  - a 32px lucide icon in `--fg-4` (stroke 1.25);
  - a title in `text-heading`;
  - one sentence in `text-ui text-fg-3`, max 360px;
  - one secondary button with a kbd.
  - No illustration.
- **Skeleton:** static `bg-sunk rounded-sm` blocks at the exact final row heights and column widths. No shimmer. 150ms delay, 300ms minimum. Shown only on a cache miss. Page chrome renders immediately.
- **ErrorRow:** `CircleAlert` 16 in `--bad`, then "Couldn't load tasks." in `text-ui text-fg`, then a [Retry] ghost sm wired to `reload`. The header stays usable.
- **`src/app/error.tsx`:** renders inside the shell as a page empty state: "This page hit an error.", the message in `--fg-3`, then [Try again] (`reset`) and [Go to Today].

### 4.15 Progress, LevelPips, HeatGrid

| Primitive | Spec |
|---|---|
| `ProgressBar` | 4px tall (2px inside rows), `rounded-xs`. Track `bg-line-strong`, fill `bg-fg-2` (**neutral**). Optional 2×10px `--fg` target tick. `role="progressbar"` + `aria-valuetext`. |
| `ProgressPie` | 14px (§2.10): the wedge at r 4.25 inside the 6.75 ring, so a clear gap separates them; any value above 0 sweeps at least 12%, so it never reads as a clock hand. |
| `BulletBar` | 6px track, actual fill `--chart-ink`, 2×12px `--fg` target tick with a 1px `--surface` halo, so it stays visible on the fill. Numbers sit in fixed right columns. |
| `LevelPips` | Five 16×4px pips, 2px gaps, `rounded-xs`. Filled `--fg-2` up to the level, 1px `--fg-3` outline up to the target, `--line-strong` beyond. Text `1 → 4` uses the arrow only as a numeric range inside the component. |
| `HeatGrid` | 10px cells (14px on Fitness, 28px for habits on desktop), 3px gap, `rounded-xs`, `--heat-1..4`. Empty cells use a 1px inset `--edge`. Today gets a 1px `--fg` outline. Each cell has an `aria-label` ("Tue Oct 6, done") and can be a button for backfilling: then the grid is one tab stop (roving tabindex on today, or the day last focused); in a row ←/→ move a day, in weeks ←/→ move a week and ↑/↓ a day, Home/End go to the ends. `toggle` adds `aria-pressed` (habits). `fill` spreads the grid over the container's width with square cells and ignores `size`: in weeks the week columns share it (Fitness on a phone); in a row (*round 2*) the days share it with 6px gaps (a habit's week on a phone: about 41px cells with 45px hit areas across 326px). Filled weeks keep each hit area to its cell, so neighbours never overlap across the 3px gap. Day initials in `text-caption text-fg-3`. |

Rings larger than 16px are banned, and so are concentric activity rings.

*Erratum, round 3:* these primitives are drawn with fills and inset rings, which forced colors repaint to `Canvas` or drop. HeatGrid cells, ProgressBar, BulletBar, ProgressPie and LevelPips' pips carry `forced-color-adjust-none`, as do the spine's Now line and dot (§4.18), the calendar's (TimeGrid's now-line, its dot and the other days' `--accent-faint` line, and the Calendars toggle and source swatches in the rail, §5.3) and University's term strip (its axis, month ticks and today line, §5.4): the data keeps its own colors. Inputs draw their `--edge` boundary as a 1px outline there.

### 4.16 Readout, StatLine, KpiStrip

- **Readout** (header bar): value in `text-ui font-medium text-fg tabular` plus label in `text-ui text-fg-3`, pairs `gap-4`.
- **StatLine:** an inline sentence. Labels `--fg-3`, values `text-fg font-medium tabular`. Example: "Last 7 days  0 done, 11 added, 1 workout".
- **KpiStrip** (Review, Fitness, project Metrics, Content Published):
  - Cells sit in a row, separated by `border-l border-line` (the first cell has none), `pl-6`. No boxes.
  - Label `text-ui text-fg-3`; value `text-stat tabular` with the unit in `text-ui text-fg-3`.
  - Delta line in `text-meta`: `ArrowUpRight` / `ArrowDownRight` 12, colored by the metric's `goodDirection` (done up is good, deferrals up is bad), then the signed value, then "vs previous" in `--fg-3`. If the previous value was 0, it reads "new". *Erratum:* percent deltas use one decimal under 10% ("4.5%"); below 768px the strip-wide "vs previous" is dropped (the section header names the period), while a cell's own comparison ("vs Oct 2") stays. A cell may carry one truncated detail line under its value (Best performer's title).
  - Zero renders as `0` in `--fg-3`; unknown renders as `—`.
  - A cell that drives a chart is a `role="radio"` button; selected uses `bg-selected rounded-lg`.

### 4.17 Charts (rewrite `src/components/charts/`)

- **Sizing:** measure with `ResizeObserver` and draw in real pixels; viewBox equals the measured size. Text is HTML or pixel-true SVG at **11px** `text-caption text-fg-3 tabular`. This fixes the old 7px text.
- **Heights:** fixed at 160px (compact) or 240px (featured). Loading, empty and error states render at exactly the same height. Empty: one sentence plus one action, with no axes drawn.
- **Axes:**
  - Horizontal gridlines only, `--line` dashed `2 4`.
  - Three ticks at 160px, five at 240px, using nice steps of 1, 2 or 5 × 10ⁿ. A line chart's ticks either span the data or sit inside it covering at least 75% of its range, centred (`niceScale`); never bunched over half the plot.
  - Y labels on the **right**.
  - X labels at least 80px apart, formatted "Sep 14", on a **date scale** (never index-based).
- **Marks:**
  - Line: 1.5px `--chart-ink`, round joins, **no area fill**.
  - Raw points (weight): 3px dots at 40% opacity.
  - Columns: ≤24px wide, 4px top radius. A zero value draws a 2px stub, so zero is distinguishable from missing.
  - The current partial period is at 40% opacity with the suffix "so far".
  - Comparison series: `--fg-4` dashed `4 3`.
- **Interaction:** a tooltip on `--raised` (`rounded-md px-2 py-1.5`) with the date in `--fg-3`, the value in `text-ui font-medium tabular`, and the delta. A 1px `--fg-4` crosshair. The chart is focusable; ←/→ move between points; tap works on touch; the tooltip clamps inside the frame.
- **Accessibility:** every chart renders a visually hidden `<table>` with the same data. Single-series charts have no legend.
- **Components:**
  - `ChartFrame` (title, window, footnote, states);
  - `LineChart` (with optional EMA trend series);
  - `ColumnChart` (with an optional secondary-axis line, 1.5px `--fg-2` haloed over the columns, its segment into a partial bucket dashed `4 3` in `--fg-3`; Review no longer uses it, ChartsKit shows it);
  - `BarList` (bar-in-row with an area color, value column, optional href; 32px rows, 44px on phones);
  - `BulletBar`.

### 4.18 The signature: NowBlock, FitStrip, DaySpine, FitsPopover, RankingPopover

`src/components/today/`. The signature appears **only** on Today, plus the Calendar now-line.

#### NowBlock

```
╭───────────────────────────────────────────────────────────────╮  rounded-xl bg-raised ring-1 ring-line shadow-now
│ Ranked for 47 min free [ChevronDown]                          │  eyebrow: text-meta font-medium fg-3, button → RankingPopover
│ Study CSC — Chapter 5 (BSTs)                                  │  text-display (desktop) / text-title (mobile), line-clamp-2,
│                                                               │  button → ?panel=task:id
│ Due Monday, 30% of your CSC 263 grade, and it moves           │  reason sentence from reasons[0..2]: text-ui fg-2, mt-2,
│ Graduate successfully.                                        │  max 2 lines
│                                                               │
│ 47 min until CSC 263 lecture at 10:00                         │  fit label: text-ui fg-2, "47 min" font-semibold fg, mt-4
│ ┊░░░░░░░░░░░░ proposed (dashed accent) ░░░░░░░┊▓▓▓▓▓▓▓▓▓▓▓▓▓  │  FitStrip, mt-2
│ 09:13                                  10:00  CSC 263  11:45  │  tick labels: text-meta fg-3 tabular
│ Runs 3 min into CSC 263 lecture.                              │  overrun only: text-meta text-warn, mt-1.5
│                                                               │
│ [Play Start 45 min  F]  [Done  X]  [Not today ▾  T]      [⋯]  │  mt-5; md buttons; ⋯ ml-auto
╰───────────────────────────────────────────────────────────────╯
```

Padding is `p-5 md:px-8`: 32px on desktop puts the eyebrow, title and every line inside at the spine's title edge (content edge + 20px glyph column + 12px), the same x as the spine and Up next titles, so the column has one text edge. At 1440 the strip's inner width is 640px.

**Eyebrow:** names the ranking inputs: "Ranked for 47 min free", "Ranked for 1 h, set by you", "Ranked for 47 min free and low energy", "Planned for 09:00–10:00". With neither free time nor energy known it reads "Ranked by priority".

**Which task is shown:**
- **The plan wins for the current block.** If today's plan has a block spanning now whose `task_id` is an open task that could lead on its own (not blocked, not skipped, not moved to a later day), that task is the Now task and the eyebrow reads "Planned for 09:00–10:00". The engine's top task then leads Up next. Moving a task past today also drops its blocks from today's plan (`repo.updateTask`, `deferTask`).
- A planned block proposes no more than what is left of its slot: the fit, the strip and the Start label use `min(estimate, minutes until the block ends)`. *Erratum, round 2:* with under 15 minutes left the slot no longer leads: the eyebrow falls back to "Ranked for …", and the fit trims the session to the free window with its own 15-minute floor, so the primary never offers "Start 5 min" for a slot that is nearly over. *Erratum, round 3:* the fit's floor is now 10 minutes, and a window too short for it offers what fits (the Overrun row below); the slot's own 15 minutes is unchanged.
- Otherwise it is `snapshot.next`.
- *Erratum, audit Oct 10 (closed projects):* a task whose own project is archived or done (`shelved`, §5.1 Up next) never leads: not as `snapshot.next`, not from a plan slot made before the project closed, not after a Skip, and not as the shorter task a too-short window offers (What fits leaves it out too).

**Actions:**
- **Start** (primary, F): `POST /api/focus {action:'start', task_id, minutes}`. Label "Start 50 min", or the trimmed "Start 45 min" on overrun, or, in a window too short to trim to, "Start Reply to Dilnoza 5 min" (the Overrun row).
- **Done** (secondary, X): **one click, no confirmation.**
  - The title strikes through and the Done button becomes "Undo" for 1500ms.
  - Then the block crossfades (150ms) to the next task.
  - A toast "Completed "Study CSC — Chapter 5"" with Undo follows.
- **Not today ▾** (secondary split, T): the main click defers to tomorrow. The menu offers This weekend, Next week, Pick a date…. When `reschedule_count ≥ 2` a footnote in `text-meta text-fg-3` reads "This will be deferral 3." *Erratum, audit Oct 2026:* on Saturday and Sunday the first item reads **Next weekend** and moves the task to the Saturday after (on a Saturday "This weekend" was tomorrow, the main click again). Each item shows the day it moves to as its hint ("Sat Oct 17", "Mon Oct 12").
- **⋯** menu:
  - Edit (Inspector);
  - Break it down (the assistant, chat);
  - Why this one? (the assistant, mode `explain`; replaces "Ask the AI"). *Erratum, audit Oct 2026:* not mode `next`, whose instruction asks for a fresh recommendation: `explain` has the assistant explain the engine's pick from its score and reasons in the context, and say in one sentence if it would pick something else. *Audit Oct 10:* it is offered exactly `next`'s tools, and the system prompt is the same for every mode, so What next and Why this one? share one prompt-cache entry;
  - Skip and show the next one (client-side; falls back to `topTasks[1]`; cleared on refresh);
  - Start full 50 min (only when the primary is trimmed or, in a window too short to trim to, offers something shorter).
- **Focus and announcements:** after Start, Done, End session, Not today or Skip, when the control under focus goes away, focus moves to the block's new primary after a key press, or to the block itself after a click or tap (so no ring or tooltip appears where they didn't move). An sr-only `role="status"` line, silent until they act, says what the block shows now: "Focusing on "X".", "Now: Y.", "You're clear for today."
- **Law 3:** while an Inspector is open (it carries its own Start focus), the block's primary renders as secondary (`DemotePrimary`).

**Variants:**

| State | Changes |
|---|---|
| `in_progress`, not focusing | Primary "Resume 50 min" |
| **Focus running on the Now task** | Eyebrow: "Focusing, started 09:02". The fit label is replaced by "23:14" (`text-stat tabular`) + "of 50 min" (`--fg-3`), with "27 min left" right-aligned. The strip shows elapsed time solid. Actions: **Done** (primary, ⌘⇧↵, tooltip "Mark "X" done and end the session") and **End session** (⌘⇧.). The sidebar player collapses to one row. |
| Focus past plan | The segment beyond the planned end turns solid `--warn`, and the label reads "Over by 4 min" in `--warn`. If the session has run into the commitment: "CSC 263 lecture started at 10:00." in `--warn`. |
| **Avoidance** (`reschedule_count ≥ 3`) | A line under the reason, `text-ui text-fg-2` with `RotateCw` 14: "Deferred 4 times. Skip the planning and do 10 minutes." Primary: "Start 10 min" (`minutes: 10`). **This CTA appears only here**: on rows the avoidance count is neutral info, and "Start 10 min" lives in the row's `⋯` menu. |
| **Overrun** (estimate > gap) | Warn line "Runs N min into {event}." while the overrun ends inside that event; past its end, "Runs 1 h 10 min past 14:00, through MAT 223 tutorial and Lunch." (at most two names, then "and N more"). Primary is trimmed to `floor((gap − 2) / 5) × 5` minutes when that is ≥ 10 (*erratum, round 3:* was 15), so any window of 12 min or more offers a session that fits. In a shorter window the primary **never falls back to the full length**: it starts the first task that fits the window, as the FitsPopover lists it (ranked, open, estimated, not blocked, skipped or moved to a later day), for the session that row would start, `max(5, min(estimate, window − 2))`: "Start Reply to Dilnoza 5 min", the title truncating and the length never. With nothing that fits, it offers 5 minutes of the Now task ("Start 5 min"). Either way ⋯ keeps "Start full 30 min". |
| No commitment before workday end | Label "Free until 22:00, when your workday ends". The strip ends at the horizon. |
| After `workday_end` | Label "After your workday. Next: CSC 263 lecture tomorrow at 10:00." No strip. *Erratum, audit Oct 2026:* this lasts until the day rolls over (`lib/day`, 04:00 by default), so 03:00 is still the evening before, never a free morning; Start stays but steps down to secondary (no push to start a session at night). |
| Before `workday_start` (*audit Oct 2026*) | From the rollover until the workday starts. Label "Before your workday. It starts at 09:00. Next: CSC 263 lecture today at 10:00." The task is the first pick for when the day starts. No strip, no What fits (W). Start is secondary. The eyebrow ranks for the day's first window: "Ranked for 1 h free from 09:00". A plan slot running now outside working hours (an 08:00–08:45 block before a 09:00 start, or 22:30–23:15 after a 22:00 end) is working time, not off hours: the hours stretch to cover it (`coverSlot`, `slotHours` for the spine), so it is the planned state with its fit, strip and primary Start. Past the workday's end the slot ends the window: "Free until 23:15, when this slot ends". |
| Its own later slot shapes the window (*audit Oct 2026*) | The Now task has a later plan block today, and the ranking's window stops where that block starts (or starts where it ends). The server holds the slot, since for every other task it is taken, while the fit frees it (starting now is its slot), so the two figures would differ. The eyebrow names the slot instead of a second free time: "Planned for 10:30–11:30" over "4 h 45 min until CCT224 review at 14:00", one figure per card. Before the workday a task planned 09:00–10:00 reads "Planned for 09:00–10:00" over "Before your workday. It starts at 09:00.", and the spine, which holds that slot before the workday, starts its next free row at 10:00, as the Tasks page's "Ranked for 4 h free from 10:00" does. |
| All done | Title (in `text-title`, not display) "You're clear for today." Line: "Next hard date: Quiz 3 on Saturday at 13:00." Action: [Review today] (secondary). *Erratum, final re-verification:* while graded work of 5% or more is still due later today, the list is clear but the day isn't: the title reads "Nothing left on your list today." and the line "Still due today: Project 1 at 23:59, 20% of your CCT211 grade." |
| **Next graded item** (*audit Oct 2026*) | No task leads (none open for today, or all skipped, blocked or moved to a later day) and the snapshot has a `lead` (`lib/lead`): the upcoming graded item in the next 14 days with the most at stake, weight × urgency on the ranking's deadline curve, so a 20% project due Tuesday leads a 1.36% lab due Monday. It shows while the item has no prep plan, or while nothing is done today; otherwise All done. Eyebrow (plain text) "Ranked by grade weight and due date". Title: the item, display type, linking to its course on University. Reason line: "Due on Tuesday at 23:59, 20% of your CCT211 grade." (a provisional date: "Due between Oct 19 and Oct 23, date not confirmed"). Fit line: "About **17 h 30 min** of work. **36 h 30 min** free in your working hours before it's due." The need is its open tasks plus its waiting prep steps, or before any plan prep's budget for its weight and kind (`prepBudget`), in half hours; the free time is each day's free windows inside the workday around events, classes included (`lib/day`, `freeWindows`), until it's due, or until its day starts for a sitting with no time. A need over the free time adds a `text-meta text-warn` line: "That's more than the free time before it's due." Prep line: "No prep plan yet." or "Prep planned: 2 steps done, 1 on your list, 3 more to come, the next on Wednesday." Primary **Plan prep** (`ListChecks`): University's action for the item's course (`POST /api/prep {course_id}`, its toast), then [Add task] pre-linked to the course and the item. With a plan, or offline, Add task is the primary and Plan prep (offline) is disabled with the reason. The item leaves Coming up, and Worth a look counts only the other unplanned items. *Erratum, final re-verification (its due day):* the item still leads on the day it's due ("Due today at 23:59, 20% of your CCT211 grade."), and it shows whatever is done today while it is due today with work left and nothing on the list toward it (`leadOpenToday`). Plan prep no longer takes it (prep plans up to the day before), so the prep line reads "Too late for a prep plan. Add what's left as a task." (or "2 tasks toward it on your list."), Add task is the primary, and a ghost [Mark done] (`Check`) marks the item done as University's Done does, for work already handed in. |
| **The item outranks the top task** (*audit Oct 2026*) | With tasks open, the graded item still leads when nothing on the list moves it yet (no plan, no open task toward it) and a first prep task for it would score at least 10 above the task the block would show (`lead.points`: the ranking's points for its date, a prep task's priority, its weight, the course's difficulty and goal, priority.ts steps 1 to 4). That task then heads Up next. A running session or a plan slot spanning now keeps the block. *Erratum, final re-verification:* its due day included (the rule no longer needs Plan prep to take it), so a 0% to-do due tomorrow never stands in front of a 20% project due tonight that nothing tracks. The rule lives in `lib/lead-rule` and the free-window nudge reads it too. |
| **Goals, no tasks** (*audit Oct 2026*) | The first run with active goals (a setup that filed none): "Nothing on your list yet." over "“Sign 2 paying schools” has no next actions yet." (the top goal). Primary **Break into next actions** (`ListTree`, the assistant in chat: "Break my goal “X” into next actions I can start today, and add the first one as a task."), then [Add task] and the first run's other actions. Offline, Add task is the primary and Break into next actions stays as a disabled secondary with the reason, as Plan prep does in the Next graded item. |
| First run (no open tasks) | "Nothing on your list yet." Sentence: "Add a task, import a syllabus, or connect your calendar." Actions: [Add task C] (primary), [Import syllabus], [Load sample data] (only on a truly empty database: the snapshot's `sample.empty`, the same test `GET /api/seed` answers and `POST /api/seed` enforces with a 409; never on goals or open tasks alone, so a half-finished setup or imported syllabi don't get it). *Erratum, audit Oct 2026:* [Connect calendar] (ghost) opens Calendar's Add calendar (`/calendar?new=calendar`). With no key, [Import syllabus] is [Add course] (`/university?new=course`) and the sentence reads "Add a task or a course, or connect your calendar." *Erratum, audit Oct 2026 (wave 2):* [Import syllabus] shows only until there is dated work (`snapshot.setup.assessments` is 0) and [Add course] only until there is a course; without either the sentence reads "Add a task or connect your calendar." With graded work in the next two weeks the block is the Next graded item instead. |

#### FitStrip

A to-scale horizontal track, 8px tall, `rounded-xs bg-sunk inset-ring-1 inset-ring-line`, full inner width. Figure and ground: the free time is the lightest layer, a hairlined channel that recedes; commitments are heavier; the dashed accent block stays the most salient mark.

- **Horizon:** `now + clamp(reach + 15 min, 60 min, cap)`, rounded up to 15 minutes. *Erratum, round 3:* `reach` starts as `max(gap, estimate)`, and then takes in the end of every commitment that starts before that first horizon, so no commitment is cut at the edge (a class at 19:15–20:15 reads to 20:15, not 19:45). `cap` is 240 min, or more when a running session (elapsed + 15) or the proposed block itself (`windowStart + min(estimate, free) + 15`) reaches further, so the proposed block is always inside the strip.
- **Segments:**
  - **Proposed:** from 0 to the estimate. `--accent-subtle` fill plus a 1px dashed `--accent` outline.
  - **Commitment:** from the gap to the horizon. The area fill, a 1px inset ring in the area bar color at 50% (`inset-ring-area-{a}-bar/50`, so slate still reads against the track in dark), and a 2px left bar in the area color. Its name (the course code or title) shows beside its tick only when the segment is ≥64px wide and the whole name fits before the next tick: never cut off, since the fit label already names it.
  - **Overrun:** the part of the proposed block past the gap. Its outline turns 1px dashed `--warn`.
  - **Gap > 240 min:** the commitment is not drawn; the label carries the time.
  - **Overlapping commitments** (*erratum, round 3*): each commitment carries a `lane`, assigned in start order (the first lane free when it starts). When any two overlap, the track splits: lane 0 on its top half (`top-0 h-1/2`), lane 1 on its bottom half (`bottom-0 h-1/2`), so neither paints over the other. With no overlap every commitment fills the track (`inset-y-0`).
  - **Focus running:** solid `--accent` from session start to now, then an outline to the planned end. Beyond the planned end it is solid `--warn`.
- **Tick labels** (`text-meta text-fg-3 tabular`, absolutely positioned and collision-checked):

  | Width | Ticks |
  |---|---|
  | ≥1280 (inner width ≥640) | now, commitment start, horizon end |
  | 768–1279 | now, commitment start |
  | <768 | now, commitment start; the fit label may wrap to two lines |

  A `start` tick also marks where a proposed block that waits for a later window begins. *Erratum, round 3:* every commitment that starts inside the strip has a tick with its name. Priority when they collide: the next commitment's start, now, a waiting block's start, the later commitments' starts, then the horizon; a tick that would collide is dropped, and so is one past the horizon (no label shows a time the axis does not reach).

- **Interaction:** clicking the strip opens the FitsPopover for the current window.
- **Accessibility:** `role="img"` with `aria-label="Study CSC: 50 minutes. 47 minutes free until CSC 263 lecture at 10:00. Runs 3 minutes over."`
- **Gap source:** `snapshot.freeWindow`, shared with notify.ts (§8.3). What ends a gap: timed calendar events, the plan's breaks, classes and mirrored events (`planCommitments`), and (*erratum, round 2*) the plan's task blocks that start after now, as soft commitments (`planCommitments(blocks, day, now)`): with "Script first YouTube video" planned at 19:00, the label reads "45 min until Script first YouTube video at 19:00", not "free until your workday ends". A task block holds its time only while its task is open and still for today, and the Now task's own later block holds nothing (starting it now is its slot). The server (`currentFreeWindow`: ranking, the eyebrow, the free-window nudge) and the Now block build the same list, so they name the same end. *Erratum, audit Oct 2026:* every plan block that is not work or free time holds its time (`holdsTime`: a meal, the gym, a break, a class, a commute), and free time exists only inside the workday (`lib/day`): before it the first gap starts at `workday_start`, after it there is none, and a workday past midnight (10:00–01:00) ends on the next date. The eyebrow names what the ranking used, the server's window counted live (`rankingFree`), the same function as the Tasks page's ranking line. When the Now task's own later block shapes that window, the eyebrow names the slot instead (Variants), so the eyebrow and the fit never show two free times.

#### DaySpine (not to scale; capped)

**Grid:** `grid-cols-[64px_20px_minmax(0,1fr)]` on desktop, `[48px_16px_minmax(0,1fr)]` on mobile.
- The rail is a 1px `--line-strong` line at the left edge of the 20px column.
- **Every element in Today's main column starts at the content edge (x = 84px desktop)**: the Now block, spine items, Up next and Worth a look. This gives one left text edge. Only times hang into the gutter.

**Time labels:** `text-meta font-medium text-fg-3 tabular`, right-aligned with 12px padding, top-aligned to the item's first line.

**Rows, top to bottom:**
1. **Earlier:** "Earlier today: 1 event, 2 tasks done" with a chevron, 28px, `text-ui text-fg-3`. It counts events and plan blocks that ended, plus `shell.doneToday`. Expanding it shows those items in `--fg-3` with bars at 40%. On desktop it sits on the item grid: the chevron in the 20px glyph column, the text on the title edge. On phones it sits at the Now block's text edge (20px in), the chevron after the words.
2. **Happening now:** an event or plan block that started before now and is still running sits just above the Now line, its line 2 reading "Until 15:30" (a block: "Lunch, until 12:30"). It never sits under the line with what is still to come.
3. **Now line:** a 2px `--accent` rule from the gutter label to the content's right edge, an 8px accent dot centered on the rail, and the gutter label (the live time, `text-ui font-semibold text-accent tabular`, read as "Now, 09:13"). It updates every 30s (`useNow`). The Now block hangs 12px below it.
4. **The next items after now:** **4 on desktop, 3 on mobile**.
   - **Event:** 3px area bar (full item height, `rounded-xs`), title in `text-body font-medium`, line 2 "10:00–11:30, BA 1170" in `text-meta text-fg-3`. Clicking opens the event popover (shared with Calendar).
   - **Planned task** (plan block with `task_id`): StatusCircle plus title, with a dashed rail segment (proposed and flexible). Clicking opens the task Inspector; the circle completes the task. A planned task already done (`doneTaskIds`) shows checked and struck through. *Erratum, round 3:* a block that runs into a calendar event (a class added after the plan was made) says so under its time line, in `text-meta text-warn`: "Overlaps ECO 101 evening lecture, 19:15–20:15", and the row gets a ⋯ (`IconButton` sm) with **Re-plan from now** (the header verb's ask, mode `plan`; disabled offline) and Edit. Not on rows that ended or are done. The strip already ends the Now block's window at whichever starts first, so the plan itself is not cut.
   - The gutter time of an event or planned task is `aria-hidden`: the row's button already names its times.
   - **Non-task plan block:** a quiet `text-ui text-fg-3` line ("Gym", with a moss dot).
   - **Free window** (≥15 min only): a 28px row "Free, 2h 30m" in `text-ui font-medium text-fg-3`, with a dashed rail segment. Clicking opens the FitsPopover for that window.
5. **Cap row:** "Rest of day, 3 more" with a chevron in the glyph column and the text on the title edge, expanding inline on desktop. On mobile it reads "Full day" with `ChevronRight`, on the spine's title edge, and links to `/calendar?view=day`.
6. **Terminator:** "22:00  Workday ends" in `--fg-3` (*erratum, round 2:* was `--fg-4`, which is below text contrast and reserved for disabled and placeholder text), in its own list ("End of workday"), read like any row. Shown when expanded, or when every item fits inside the cap. *Erratum, round 3:* it sits in time order (`spineRows`): a block planned at or past the workday's end ("22:45 Stretch and read") lists after it, in its own list ("After your workday"), never above it, and when such a row is shown under the cap the terminator shows too (on phones, under the phone cap).

**Nothing left:** with no upcoming item the spine reads "No plan yet." (Plan my day is in the header). *Erratum, round 3:* when today has a plan whose blocks have all ended, it reads "Nothing else planned today." instead: the plan exists, it is just over.

**After workday_end:** the spine is a single line, "Your workday ended at 22:00. Tomorrow starts with CSC 263 lecture at 10:00.", on the title edge on desktop and at the Now block's text edge on phones. *Erratum, audit Oct 2026:* until the day rolls over (`lib/day`); the spine's day runs from one rollover to the next, so at 00:30 in a 10:00–01:00 workday the evening's items are still today's and the terminator reads "01:00 Workday ends". The Now task's plan block is never a row (the Now block carries it). Inside the workday its time reads as free (starting now is its slot); before the workday it holds its time, so a 09:00–10:00 slot puts the first free row at 10:00, as the ranking's window does.

**Fold budget at 1440×900** (verified by the audit in §7.3; must hold with a two-line Now title and an approval banner):

| Element | y |
|---|---|
| Header bar | 48 |
| Top padding | 72 |
| Approval banner (40 + 12) | 124 |
| Earlier row (28 + 8) | 160 |
| Now line (+ 12) | 174 |
| Now block (≈298 with a two-line title) | 472 |
| 4 spine items (≈176) | 660 |
| Cap row (28) | 688 |
| Section gap (40) | 728 |
| Up next header (24 + 12) | 764 |
| First two Up next rows | 868 |

So Up next is above the fold.

#### FitsPopover (instrument's Now popover)

Opened by `W`, a click on the strip, or a click on a free-window row. 320px.

- **Header:** "2 h 30 min free, 11:30–14:00" (`text-ui font-medium`, `fmtDuration(…, "sentence")`), counted from the current minute as the Now block's fit is, so both say "17 min".
- **List:** up to three ranked open tasks with `estimate ≤ window` (unestimated tasks excluded), as 40px rows with the title in `text-body` (`text-touch` on phones, clamped at two lines) and the estimate on the right. **The whole row is the action**, so titles get the width.
  - Current window: a tap starts focus for `min(estimate, window − 2)` minutes. The verb shows as a trailing `Play` glyph (on hover and focus with a mouse, always on a coarse pointer) and as the word "Start" on phones. The footer reads "F starts the first".
  - Future window: a tap opens the task (`ChevronRight`, "Open" on phones), plus the hint "Starts at 11:30".
- **Footer:** a "Plan this window" ghost button (the assistant, mode `plan`, prompt "Plan 11:30–14:00 today").
- **Empty:** "Nothing on your list fits in 20 min."

#### RankingPopover

Opened from the eyebrow on Today and from the ranking line on `/tasks`. 320px (*erratum, round 3*; was 300). Same API as before: `PUT /api/profile {day}`.

- **Free time:** a Segmented control with **Calendar** · 30m · 1h · 2h · 4h (`fit="content"`: each sized to its label, sharing the rest). *Erratum, round 3:* the calendar's figure sits on the heading row, right-aligned like Energy's "Not set" ("Calendar says 47m"), not inside the option, so all five options fit the track with nothing under the edge fade.
  - **Calendar is the default.** It means no manual value; the server uses `freeWindow.minutes` (§8.3).
  - A manual value shows "Set by you. Resets at 10:00." and **expires at the next event**: `available_until` is stored at set time, and the server ignores the value afterwards.
- **Energy:** an `allowUnset` Segmented control with Low · Medium · High · Not set.
  - Unset ranks neutrally and shows "Not set". It is never a prompt.
  - Hint in `text-meta text-fg-3`: "You usually do deep work in the morning." (from `profile.deep_work`).
- **Changes** re-rank optimistically. The Now block crossfades only if the Now task id changes. *Erratum, audit Oct 2026:* the popover stays open when a change moves the Now task, so the change and its result are seen side by side and the next combination is one click away: the eyebrow sits outside the block's keyed crossfade. A free time set with no window left shows when it resets at once, as the server stamps it (the workday's end, after it the rollover: "Resets at 04:00."), not "Resets tomorrow." until the dashboard revalidates.

### 4.19 AI surfaces: AgentRun, ApprovalRow, SignalRow, Markdown

**Naming.** The AI is "the assistant", and the nav label is "Assistant". Actions are named by outcome (§6). If an icon is needed, use the verb's icon (`CalendarClock` for plans, `MessageSquare` for asks). The fact that it is AI shows in the receipts, not in the trigger.

**AgentRun** (`src/components/assistant/AgentRun.tsx`) is one component for `/ai` turns, Inspector runs and capture toasts.

```
Plan my day                                         Working  4s     [Stop]
[ChevronRight] Read 14 open tasks, checked this week's calendar          trace, collapsed when done
<answer: text-reading, max 34em, answer first>
[Check]        Saved today's plan                                         Open
[Check]        Added task "Email Prof. Lee" for tomorrow                  Open
[CircleDashed] Delete "Learn Rust" needs your approval                See changes
[CircleX]      Couldn't update a project: it wasn't found         Open Projects
[CircleX]      Couldn't add a task: it's linked to something that no lo…   Retry
                                                     Continue in Assistant
```

- **Trace:**
  - Uses the stream's `readOnly` action events, which are currently dropped.
  - While running, it updates in place in the present tense ("Reading tasks…").
  - When finished, it collapses to one past-tense line, "Worked for 6s, read 4 sources", with a chevron that expands it.
  - No pulse anywhere. Send becomes **Stop**, which aborts the fetch.
  - *Erratum, Oct 2026 audit:* the answer streams in as it is written (`delta` events), not block by block. Stop ends the turn on the server too: no further model call or tool runs, and the reply is stored with what finished plus "Stopped before finishing." Once the thread re-syncs, a stopped run shows that stored reply (the note is dropped, since the trace says Stopped), or reads as done when the reply had finished before the Stop arrived. A tool that asks Claude itself (plan_prep) stops with the turn: its request in flight ends and no later one is sent. After a Stop the thread re-syncs at 1.5, 3, 5, 10, 20 and 40 seconds, and on every view, until it has read that reply back.
- **Receipts:** 32px rows with a status icon:

  | Status | Icon |
  |---|---|
  | ok | `Check` in `--fg-2` |
  | pending | `CircleDashed` in `--fg-2` |
  | kept, resolved elsewhere | `CircleMinus` in `--fg-3` (solid: dashed means proposed, law 9) |
  | approved | `Check` in `--fg-2` |
  | failed | `CircleX` in `--bad` |

  The trace's chevron sits in the receipts' 16px icon slot with their 10px gap, so the trace line and the receipts share one text edge.

  - The summary is humanized `text-ui text-fg-2`: curly-quoted entity names and formatted dates, never tool names or ids. Failures read "Couldn't {verb} "{name}": {reason}".
  - *Erratum, round 3:* a failure reads the same live and after a reload. A tool fails by throwing (ok false) or by returning `{ error }` (ok true), and the stored turn keeps that error (`orchestrator.ts` `storedAction`, trimmed to 300 characters), so a stored `{ error }` is never shown as a success. When what it changed no longer exists ("task not found"), the reason names it ("the task wasn't found") and the receipt offers **Open {area}** (a ghost link: Open Tasks, Open Projects, Open Goals & habits, Open University, Open Calendar, Open Memory, Open Content, Open Learning, Open Fitness) instead of Retry, which would fail the same way. Other failures keep Retry. Turns stored before this that only say "{tool} failed" give no reason.
  - Phase 2 persists `entity_href`, which adds an Open link to each receipt.
  - Pending receipts resolve live from the pending table to "Approved" or "Kept". *Erratum, Oct 2026 audit:* also "Undone" (an approved delete put back) and "Withdrawn" (the assistant took it back), both `CircleMinus` in `--fg-3`; the statuses are read by id (`GET /api/pending?ids=`), so they survive a reload instead of reading "Resolved". An approved delete's toast offers Undo. *Erratum, final re-verification:* an approved change that fails as it runs (what it changed was already gone) is stored as status `failed` (`POST /api/pending/:id`, beside the `action_failed` activity) and its receipt reads "Failed" with `CircleX` in `--bad`, live and after a reload, never "Approved"; its toast is the failure ("Couldn't delete task: it wasn't found"), with no Undo.
  - **There is no "Undo all."** Per-receipt Undo appears only where it reduces to an existing call (Phase 2: delete a created task).
- **Provenance:** assistant-created items show "Added by the assistant" (`text-meta text-fg-3`) in their Inspector. Assistant plan blocks are dashed until kept.

**ApprovalRow** (Inbox, the Today banner's Review target, the `/ai` tray):
- A 16px icon: `Trash` in `--bad` for delete or cancel; otherwise `Archive` or `PenLine` in `--fg-2`.
- Line 1 (`text-ui font-medium`) names the exact action: `Delete task "Learn Rust"`.
- Line 2 (`text-meta text-fg-3`): "Proposed by the assistant 2m ago."
- A "Details" disclosure shows the humanized tool input as PropertyRows. *Erratum, final re-verification:* they are `PropertyRow wrap`, so a label or value wraps instead of truncating (the person reads them in full before deciding, and a phone has no hover), and a delete's labels fit the 96px column: "Also deleted", "Stays, unlinked".
- Buttons:
  - [Keep it] (ghost);
  - a verb-specific action from `lib/format.ts toolVerb()`: "Delete task", "Archive goal", "Change priority"; fallback "Apply change"; never "Confirm". It is `danger-solid` only for delete or cancel, otherwise secondary. ⌘↵ approves the focused row.
- **States:** loading, then a toast ("Task deleted" / "Kept"). A 404 "not pending" response counts as already resolved. Double submits are blocked. *Erratum, round 4:* "already resolved" is read from the `ApiError`'s status 404, never its message (the data layer turns every failure into a sentence, so a message match never fires): the row resolves with the toast "Already resolved" and the subject. Any other failure toasts "Couldn't delete task." (the verb) or "Couldn't keep it." with the data layer's sentence as the detail, unchanged ("The server isn't responding. Check that Personal OS is running, then retry."), and Retry.

**SignalRow** (Today "Worth a look", Review "Worth a look"; one component):
- A 16px kind icon in `--fg-3`:

  | Signal | Icon |
  |---|---|
  | rescheduling | `RotateCw` |
  | untouched_big_task | `Hourglass` |
  | over_planning | `CalendarClock` |
  | task_hoarding | `ListTodo` |
  | priority_churn | `Repeat` |
  | passive_learning | `BookOpen` |
  | neglected goal | `Target` |
  | workout gap | `Dumbbell` |
  | grade risk | `GraduationCap` |
  | stale experiment | `FlaskConical` |
  | content behind | `Clapperboard` |

- Title in `text-ui text-fg`, detail in `text-meta text-fg-3`.
- At most two ghost actions, from the one action map `signalActions(kind, ctx)` (`assistant/signalActions.ts`), which Today, Review and the Inbox's pattern nudges share, so a signal does the same thing wherever it shows:

  | Signal | Actions |
  |---|---|
  | rescheduling | Start 10 min, Open (never an assistant action: Start 10 min is the call to action, §4.18) |
  | untouched_big_task | Open, Break it down (assistant) |
  | over_planning | Open Today (none on Today itself) |
  | task_hoarding, priority_churn | Open Tasks |
  | passive_learning | Turn learning into a build (assistant) |
  | neglected goal | Break into next actions (assistant) |
  | workout gap | Find a slot (assistant; the prompt is `FIND_WORKOUT_SLOT`, a chat run, never a plan run that rewrites today's plan) |
  | grade risk, stale experiment, content behind | Open |

  An assistant action puts its prompt in the Assistant composer, unsent. The Inbox shows a pattern nudge's first action as its verb. *Erratum, round 4:* the workout gap's prompt lives once, `FIND_WORKOUT_SLOT` (`assistant/prompts.ts`, re-exported by `signalActions`): Worth a look, the Fitness status line and Ask menu, the Inbox's fitness nudge (the workout gap's own action, so it drafts too) and the palette's "Find a 45-min workout slot" (the same message under a label that names the slot) all send the same words.
- Detail: a task signal states the task's facts ("2 h estimate, added Sep 29."); a pattern across tasks carries its nudge.
- No colored dots: ambient alarm stays low.

**Markdown** (`src/components/assistant/Markdown.tsx`): keeps the escape-first renderer and adds:
- links (http and https only, `rel="noopener noreferrer"`);
- fenced code (`font-mono text-meta bg-sunk rounded-md p-3`);
- inline code;
- tables (§4.8 table style);
- h2 at `text-heading` and h3 at `text-body font-semibold`;
- nested lists and blockquotes (`border-l-2 border-line-strong pl-3 text-fg-2`).

### 4.20 EntityForm (rebuilt, kept)

`src/components/EntityForm.tsx` stays the generic schema-driven form for every non-task entity:
- events, courses, assessments, goals, habits, skills, resources, content items (create), experiments, memories (create), workouts, nutrition, body metrics, projects.

It is rebuilt on `Dialog` + `Field` + `NativeSelect` and preserves:
- hidden-context passthrough;
- type coercion;
- conditional fields (habit "Target per week" only for weekly; content performance fields only at Scheduled or Published);
- autofocus on create;
- inline errors.

Delete becomes an in-dialog `danger` button that closes the dialog and fires the deferred-delete Undo toast. **`window.confirm` is removed.**

A create confirms with a toast and Undo (which deletes the new record): "Added "Quiz 2"", "Logged "Upper body", 50 min", "Weigh-in saved, 72.9 kg". `onSaved(saved, { editing, undo })` lets a page replace that toast (return `{ message, detail, action }`) or confirm it itself (return `false`). A workout also checks off the training habit linked to an active health goal on its date (`habits_logged`, which Undo takes back) and names the open task it stands for (`also_complete`): the toast then offers [Complete].

`date` fields are DateInputs and `datetime` fields a DateInput plus a 24-hour TimeField (§4.2). An `aria-invalid` field holds the save (§4.11).

*Erratum, round 3:* text the person typed elsewhere and carried in (the palette's "New idea" with its words, `?new=idea&title=…`) arrives as `draft`, not `initial`: the form opens with it, and it counts as an edit, so Esc, Cancel or the backdrop ask "Discard changes?" instead of dropping it. Pages open their forms from `?new=<kind>` through one `NewParam` (§3.5), Projects and the project workspace included.

*Erratum, Oct 2026 audit:* a save keeps the dialog open, its button spinning, until the server has the record; the list still shows the change at once. A failure keeps everything typed: an empty value the database refuses ("NOT NULL constraint failed: skills.level") is marked beside its field ("This can't be empty."), any other failure shows under the fields ("Couldn't create skill." plus the reason), never as a toast whose Retry re-sends the same body. A new record's blank fields stay out of the request, so a column with a default takes it (a skill's level 0). The optimistic row carries the stamps the server would add (`created_at`, `updated_at`, a memory's `last_confirmed`), so lists that read them render it; `parseUtc` and the date helpers return nothing for a missing stamp instead of throwing, and the route error page's Try again refreshes every cached list before it re-renders.

---

## 5. Page blueprints

Wireframe legend: `( )` StatusCircle, `▍` area bar, `●` area dot, `┊` dashed (proposed), `[Name]` a lucide icon, `▾` a menu trigger. All copy shown is final copy.

### 5.1 `/` Today

**Purpose:** answer "what now, and does it fit?" in one glance, start it in one action, and show the shape of the day so the answer is believable. Nothing hard-dated may slip silently.
**Template:** Board, `max-w-300`, grid `minmax(0,1fr) 48px 300px`. Below 1040px of content width it becomes a single column in this order: Now, spine, Up next, Habits, Worth a look, Coming up, Last 7 days. *Erratum, audit Oct 2026:* real content comes first (`sectionOrder` in `_components/Today.tsx`): with nothing in Up next, Coming up moves up under the spine, and Habits with no habits drops to just above Last 7 days. A syllabus-first phone reads Now (the graded item), Coming up, Worth a look, Habits, Last 7 days.
**Data:** `/api/dashboard` (cached), `/api/shell`, `/api/habits`.

```
┌ header bar ─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Today   Thursday, October 8   3 due today   2h 10m planned                               [Plan my day] [⋯]  │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
          ┌──────────────────────────────────────────────────────────────┐
          │ [CircleDashed] 2 changes need your approval       See changes │                (only when pending > 0)
          └──────────────────────────────────────────────────────────────┘
          Earlier today: 1 event, 2 tasks done [ChevronRight]                       Coming up            Calendar
   09:13 ━●━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━          Sat 10  [◇] Quiz 3        5%
         │ ╭──────────────────────────────────────────────────────────╮                    MAT 223
         │ │ Ranked for 47 min free [ChevronDown]                      │          Mon 12  [■] Midterm      30%
         │ │ Study CSC — Chapter 5 (BSTs)                              │                  CSC 263  need 80.2% average
         │ │ Due Monday, 30% of your CSC 263 grade, and it moves       │          Tue 13  Video publishes
         │ │ Graduate successfully.                                    │                  YouTube  still in Script
         │ │ 47 min until CSC 263 lecture at 10:00                     │          Fri 16  [●] Problem Set 2  6%
         │ │ ┊░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░┊▓▓▓▓▓▓▓▓▓▓▓▓          │                  No course
         │ │ 09:13                             10:00  CSC 263  11:45   │
         │ │ Runs 3 min into CSC 263 lecture.                          │          Habits     2 left    All habits
         │ │ [Play Start 45 min F] [Done X] [Not today ▾ T]       [⋯]  │          ( ) Read 20 minutes   3-day streak
         │ ╰──────────────────────────────────────────────────────────╯          ( ) Gym              0 of 3 this week
   10:00 │ ▍ CSC 263 lecture                                                     (●) Plan tomorrow    Done
         │   10:00–11:30, BA 1170
   11:30 ┊   Free, 2h 30m                                                        Last 7 days
   14:00 │ ▍ MAT 223 tutorial                                                    0 done, 11 added, 1 workout
         │   14:00–15:00                                                         Open Review
   15:00 ┊   Free, 7h
          Rest of day, 1 more [ChevronDown]

          Up next                                                  All 10 tasks
          Today
          ( ) Start startup validation: list 5 potential customers           20m
              ● ZamonPrep    [RotateCw] Deferred 4×
          ( ) Gym — upper body                                                1h
              ● Fitness
          Later
          ( ) Email Prof. Lee about midterm coverage               [Flag] Tomorrow
              ● CSC 263
          ( ) Review eigenvalue problems for MAT quiz                   [Flag] Sat
          ( ) CSC A2 — implement hash table                          [Flag] Oct 17
          ( ) Set up vLLM locally                                             1h
          [Plus] Add task

          Worth a look
          [Target] Build an online audience has had no progress in 12 days.  Break into next actions
          [Dumbbell] No workout in 6 days. Last: Upper body, Friday.          Find a slot
```

**Header:**
- Readouts: date, "N due today", "Xh Ym planned" (from the plan).
- The right action is **time-aware and secondary**:
  - before 12:00 with no plan: "Plan my day";
  - after 12:00 with a plan: "Re-plan from now";
  - from `workday_end − 3h`: "Review today";
  - Friday to Sunday, "Weekly review" takes the slot after the Review today window.
  - *Erratum, audit Oct 2026:* the clock is the day model's (`slotFor` in `_components/days.ts`, `lib/day`): before the workday it plans, after it (until the day rolls over) it reviews, and a workday past midnight counts from its own start and end, so 11:00 in a 10:00–01:00 workday reads "Plan my day".
- `⋯` holds the remaining verbs.
- There is no primary in the header. The page's only primary is the Now block's Start.

**Approval banner:**
- One line: `h-10 rounded-lg bg-sunk px-3`, icon `CircleDashed` in `--fg-3`.
- Copy: "2 changes need your approval" (no period, as on the /ai tray) with [See changes], which opens `?panel=inbox` scrolled to Needs approval. Approvals are phrased "N changes need your approval" everywhere (Today, the /ai tray on desktop and phone, receipts), and their call to action is always "See changes": "Review" only ever names the Review page and the review runs.
- It never stacks cards and never renders more than one line.

**Now block and spine:** see §4.18.

**Up next:**
- One deduplicated list, excluding the Now task.
- Groups: **Overdue** (if any; GroupHeader action "Reschedule ▾": All to today / All to tomorrow / Pick dates…), **Today** (due or scheduled on or before today), **Later** (the rest, ranked).
- At most 6 rows, then "All 10 tasks" (SectionHeader link to `/tasks`).
- Comfortable TaskRows.
- The "Add task" row is inline: it parses as you type and shows the readout chips beneath. ↵ creates, ⇧↵ opens the composer.
- *Erratum, audit Oct 10 (closed projects):* a task whose own project is archived or done is **shelved** (`priority.ts`): the person stopped that work, so what is left open in it is not what's next. Like a moot task it gets no credit for its goal, project, Do on day or deep work and sinks like a blocked one, it ranks after every task of live work whatever its score, and its hold says why ("Held back: “ZamonPrep” is archived.", or "… is done", in the Inspector). Up next leaves it out (`upNextGroups`), as do the Now block (§4.18), `snapshot.next` and the free-window nudge's "Highest-value task"; it stays on its project and in Tasks, last. A paused project is only a pause: its tasks stay in Up next with a mild demotion and the hold "“ZamonPrep” is paused". *Last gaps:* wherever it shows it is never offered as a focus session, the palette's Suggested "Start focus on …" included (§5.5).
- *Erratum, final re-verification (lapsed class to-dos):* a to-do the syllabus dated (`created_by = 'syllabus'`, no item, "Complete class SurveyMonkey survey" before noon Oct 14) that nobody started is moot once its time has passed: no goal, Do on or deep-work credit, the blocked task's sink, and the hold "its date from the syllabus has passed". It stays in Up next's Overdue group to reschedule, do or close, but never leads the Now block or the free-window nudge over graded work.

**Worth a look:** 0–3 SignalRows, hidden when empty. Sources: non-task patterns, neglected goals (`snapshot.neglected`), a workout gap of ≥5 days (*round 2:* unless today already holds a workout: a workout plan block or event, or an open workout task for today, `lib/workout.ts` `workoutPlannedToday`, the same check the fitness nudge and Fitness's status sentence make; *erratum, Oct 2026 audit:* a workout task is one whose title names a workout outright, such as "Gym", "Leg day" or "Run 5 km", or a task under a health goal whose title says training, such as "Squat program week 1" or "Legs". A training word alone ("Run payroll") or a health goal alone ("Book physio appointment") does not count), an experiment running >14 days with no result, a grade at risk, content behind schedule. Task-linked signals annotate their rows instead of appearing here. A neglected goal's title carries the days since its last done task ("has had no progress in 12 days", the same count as Goals' "Stalled, 12 days"). Each row's actions come from `signalActions` (§4.19): Break into next actions, Find a slot, Open Tasks, Turn learning into a build, Open. An assistant action opens the Assistant panel with its prompt in the composer, unsent. *Erratum, audit Oct 2026:* two sources come first. **Setup** (`MessageSquare`): an interview left with Finish later reads "Setup isn't finished." with "3 of 7 topics covered." and [Continue setup]; one never run, while there are no goals and the assistant is connected, reads "The assistant doesn't know what matters to you yet." with [Start setup] (both go to `/welcome`; skipped or done shows nothing). **Unplanned prep** (`ListChecks`): "4 items due in the next two weeks have no prep plan." with "In 2 courses." and [Open University], where Plan prep is; when the Now block leads with one of them it says "3 more items…".

**Rail:**
- **Coming up** (14 days): hard dates only, deduplicated against Up next (and, *audit Oct 2026*, against the Now block's graded item).
  - Row anatomy: a 52px date column (`text-ui tabular`; due today in `--bad`, ≤2 days in `--warn`, otherwise `--fg-2`), a KindGlyph, the title in `text-body`, and the weight on the right (`text-ui tabular`, 600 when ≥20%).
  - Line 2 (`text-meta text-fg-3`): course code or "No course", plus "need 80.2% average" (`--warn` only when `neededForTarget > current`), or the content stage when it is behind ("still in Script").
  - Titles are cleaned ("Quiz 3", not "Quiz: Quiz 3"). Rows open the item. At most 6 rows.
- **Habits:**
  - 32px rows with a 20px circle toggle (32px hit area): `POST /api/habits {habit_id, done}`, optimistic, with Undo. *Erratum, round 3:* it is the Goals toggle (`HabitToggle`, §5.7: a plus inside the ring for a weekly habit not yet logged today, `aria-pressed`), and Today, `/goals` and the goal Inspector share one write (`setHabitDay`), which updates both `/api/habits` and Today's snapshot and toasts "Marked "Read 20 minutes" done" or "Unmarked "Read 20 minutes"" with Undo (a backfilled day adds "for Tue Oct 6").
  - Name in `text-body`, plus "3-day streak" (hidden at 0), "0 of 3 this week" or "Done" in `text-meta text-fg-3`.
  - Header count "2 left" or "All done". Link "All habits" goes to `/goals#habits`.
  - Empty: "No habits yet.  Add one".
- **Last 7 days** (*erratum, round 2:* was "This week"): a StatLine plus "Open Review". The snapshot counts a rolling 7 days (`weeklyStats(7)`, `fitness.workoutsThisWeek`), so the section says so; "This week" is Monday to Sunday everywhere (§6.3). *Erratum, audit Oct 2026:* "added" counts tasks created and prep steps that became tasks (activity `prep_scheduled`), as Review's Added does; the busy-work signal still counts only tasks the person added.

**Mobile (390):**

```
┌──────────────────────────────────┐
│ Today              [⋯][Inbox 2][+]│  top bar 48
│ ┌ The assistant wants 2 changes  Review ┐ │  only if pending
│ 09:13 ━●━━━━━━━━━━━━━━━━━━━━━━━━━│  gutter 48
│ ╭────────────────────────────────╮│
│ │ Ranked for 47 min free ▾        ││
│ │ Study CSC — Chapter 5 (BSTs)   ││  text-title (20/26)
│ │ Due Monday, 30% of CSC 263.    ││
│ │ 47 min until CSC 263 at 10:00  ││
│ │ ┊░░░░░░░░░░░░░░░░┊▓▓▓▓▓        ││
│ │ Runs 3 min into the lecture.   ││
│ │ [     Start 45 min      ] 48px ││  xl, full width
│ │ [ Done ][ Not today ▾ ][ ⋯ ] 44││  lg row
│ ╰────────────────────────────────╯│
│ 10:00 ▍CSC 263 lecture  10:00–11:30│  next 3 items
│ 11:30 ┊ Free, 2h 30m               │
│ 14:00 ▍MAT 223 tutorial            │
│       Full day [ChevronRight]      │
│ Up next                    All 10  │  5 mobile TaskRows
│ Habits                     2 left  │  44px rows, never pills
│ ( ) Read 20 minutes   3-day streak │
│ Worth a look / Coming up (5) / Last 7 days │
├──────────────────────────────────┤
│ Today  Tasks  Calendar  Assistant  More │
└──────────────────────────────────┘
```

This is about two screens tall to the end of Habits (the current page is about four). There is no Free/Energy chip row: those live in the eyebrow's popover.

**Feature map (everything preserved):**

| Old | New |
|---|---|
| Greeting and live clock | Removed. The date is in the readouts. The clock drives the Now line. |
| Energy and Free toggles (click again clears) | RankingPopover ("Not set" and "Calendar" clear them). Same `PUT /api/profile {day}`. |
| QuickCapture (AI capture) | Palette: ↵ deterministic, ⌘↵ `sendChat('capture')`. Available on every page. |
| PendingActions Keep / Confirm | Approval banner, then Inbox ApprovalRows ("Keep it" / verb-specific) |
| Hero Start, Resume, focus Done, Mark done, Not today, Start 10-minute session | Now block variants (§4.18) |
| Hero reasons, context, due, estimate, energy | Reason sentence and fit strip. Energy is in the Inspector. |
| Empty state, `/ai` link, Load sample data (no goals) | First-run Now block |
| Ask the AI (mode next) | Now `⋯` "Why this one?" |
| Plan my day, Re-plan, Generate one | Time-aware header action plus `⋯`. Plans render into the spine. |
| End-of-day review (inline one-line form) | "Review today" Dialog (560): completed today (read-only list), a reflection Textarea, and carry-forward choices for each unfinished task due or scheduled today (Tomorrow / Leave / Done). Submit applies the choices, then `sendChat(text, 'review')`. The output streams in the Assistant panel. |
| Weekly review | Header slot Friday–Sunday, `⋯`, palette |
| AskResult | Assistant panel AgentRun |
| Needs attention: Start 10 min / Help | Now avoidance variant, row `⋯` "Start 10 min", Worth a look's per-signal verbs (§4.19) |
| Today card: plan blocks (current and past), events, Re-plan | DaySpine |
| Due & scheduled today, Then, All N tasks, + Task | Up next plus "Add task" |
| TaskRow checkbox, edit, Focus, Tomorrow | Comfortable TaskRow |
| Upcoming deadlines | Coming up |
| Goals bars and Manage | Moved to `/goals`. Neglected goals appear in Worth a look. |
| Habits toggle, streak, x of y, last-7 dots, Manage, Add one | Rail Habits (the 7-day grid lives on `/goals`) |
| Last 7 days tiles, Training, by-project | Last 7 days StatLine. Workout gap goes to Worth a look. By-project moves to Review. |

**States:**
- First load: a skeleton of the Now block (block outline plus three bars) and four spine rows.
- Error: an ErrorRow in place of the spine.
- Nothing due: "Nothing due today.  Add task" under Up next.

### 5.2 `/tasks` Tasks

**Purpose:** triage and maintain the whole backlog in the engine's order, see why each task sits where it does, act on any row without leaving the list, and keep the Logbook.
**Template:** List and Inspector.
**Data:** `/api/tasks/ranked` + `/api/data/tasks?status=done` (Logbook) + projects and courses for labels. It never fetches `/api/dashboard`.

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Tasks   10 open   8h 35m estimated                                     [Search /] [Display]  [New task  C] │
├ sub-bar ───────────────────────────────────────────────────────────────────────────────────────────────────┤
│ [ Up next | Today 3 | Upcoming | Projects | Logbook ]                       Ranked for 47 min free ▾       │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  [Plus] Add task   e.g. "Email TA tomorrow #CSC263 15m p2"                                               ↵
  In progress  1
  (◐) Study CSC — Chapter 5 (BSTs)          30% of CSC 263 grade        ● CSC 263     50m   [Flag] Mon
  Up next  8
  ( ) Email Prof. Lee about midterm cov…    Due tomorrow                ● CSC 263     10m   [Flag] Tomorrow
  ( ) Review eigenvalue problems for MAT…   Due in 2 days               ● MAT 223     40m   [Flag] Sat
  ( ) CSC A2 — implement hash table         30% of CSC 263 grade        ● CSC 263      2h   [Flag] Oct 17
  ( ) Start startup validation: list 5 …    [RotateCw] Deferred 4×      ● ZamonPrep   20m   [CalendarDays] Today
  ( ) Set up vLLM locally                   Unblocks 1 task             ● AI Eng       1h
  ( ) Gym — upper body                      Scheduled for today         ● Fitness      1h   [CalendarDays] Today
  ( ) Interview 3 churned ZamonPrep users                               ● ZamonPrep    1h
  ( ) Script first YouTube video                                        ● YouTube     45m
  Blocked  1   [ChevronRight]
      (┊) Build inference endpoint on vLLM  [Lock] Waiting on "Set up vLLM locally"   ● AI Eng   1h 30m
```

**Views** (`?view=`):

| View | Contents |
|---|---|
| Up next (default) | In progress, then Up next (ranked), then Blocked (collapsed) |
| Today | Scheduled on or before today, or due on or before today, unless moved to a later day (Not today on an overdue task sets its Do on day to tomorrow, so it waits for that day), ranked. The sidebar's Today count (`/api/shell`), Today's header and `snapshot.dueToday` apply the same rule. Today's events appear above the list as one `text-meta text-fg-3` line in a `bg-sunk rounded-lg px-3 h-8` strip: "10:00 CSC 263 lecture   14:00 MAT 223 tutorial". |
| Upcoming | Buckets keyed on min(scheduled_for, deadline): Overdue ("Reschedule ▾"), Tomorrow, This week, Next week, Later, No date. This week and Next week are calendar weeks, Monday to Sunday (§6.3): on a Thursday, This week runs to Sunday and Next week is the Monday to Sunday after it; on a Sunday, This week is today only (Tomorrow is Monday, under Tomorrow). A task moved past today files under its Do on day, not under Overdue. |
| Projects | Grouped by project. University splits by course code. GroupHeader shows dot, name, count and total estimate; the context column is hidden. |
| Logbook | Done tasks grouped by completion day ("Today", "Yesterday", "Mon Oct 5"). c6 shows the completion time; c5 shows minutes spent. Clicking the circle reopens. "Show cancelled" lives in Display. *Erratum, round 2:* it reads back four weeks (Monday to Sunday, this one included), then "Show older" adds four more; a search shows every match. A group of one task shows no count. Days before this week may group under their week ("Sep 28 – Oct 4", keeping Yesterday); rows in a week group pass `finishedDay`, so c6 and the phone's trailing value read "Fri 16:20" instead of the bare time. *Erratum, round 6 (audit Oct 10):* c5 is the focus time logged on the task, else the minutes its completion reported (`minutes_spent`); a task finished with no time tracked leaves c5 blank, never its estimate, which there would read as the time it took. |

**Other controls:**
- **Search (`/`):** an inline filter input that replaces the left side of the sub-bar. It filters every view by title, project and course code, with live counts. URL `?q=`.
- **Display popover** (300px): Ordering (Rank / Deadline / Created), Show blocked, Show cancelled, and a "How ranking works" disclosure holding the old explainer paragraph.
- **Ranking line:** the same RankingPopover as Today.
- **Inspector:** `?panel=task:id` (§4.9).
- *Erratum, round 6 (audit Oct 10):* a group over 60 rows shows its first 50 and a ghost "Show 50 more" under it (TaskList `more`); J or ↓ past the last row shown runs it, so the keyboard cursor walks the whole ranked list. Hundreds of rows would otherwise be tens of thousands of elements, kept mounted while the route stays alive.
- **Mobile:** sub-bar views become a scrollable full-width Segmented control. The ranking line is a tappable 13px row. Rows use the mobile TaskRow. `+` opens the palette sheet in New task mode.

**Feature map:** By priority / By project / Done → Up next / Projects / Logbook. The filter becomes search. The checkbox, row click, Focus and Tomorrow are kept in TaskRow. Indicators map as follows:
- in_progress → half pie;
- due urgency → DueLabel tone;
- project or course → context column;
- estimate → c5;
- P1/P2 → ring;
- deferred → reason override;
- blocked → Blocked group plus reason;
- score → Inspector only.

The 15-field editor becomes TaskComposer (create) plus TaskInspector (edit). Delete moves to `⋯` with a deferred Undo.

**Empty:**
- Up next: "Nothing open. Add a task, or ask the assistant to break down a goal." [Add task C]
- Logbook: "Finished tasks appear here, grouped by day."
- No match: "No tasks match "xyz"."  [Clear search]

### 5.3 `/calendar` Calendar

**Purpose:** one honest picture of the week: fixed commitments, the assistant's plan, scheduled tasks and hard deadlines. Everything on it is actionable, and external calendars stay healthy.
**Template:** Canvas, with a 240px in-pane rail at ≥1280. *Erratum, round 4:* the rail follows the page's width, not the window's: the page is a size container (`@container/cal`) and the rail shows from 64rem of it. That is a 1280 window with the sidebar open; beside a pushed Inspector at 1440 and 1512 the page is narrower, so the rail hides and Calendars moves into the header, as in a narrow window.
**Data:**
- `/api/calendar?from&to`;
- `/api/data/tasks?status=todo`, filtered client-side to `scheduled_for` in range (Phase 1);
- sources.

```
┌ header ─────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ October 2026   Week 41   [Today .] [‹] [›]                                   [ Day | Week ]  [New event  N] │
├─ rail 240 ──────────────┬───────────────────────────────────────────────────────────────────────────────────┤
│ October          ‹  ›   │       Mon 5    Tue 6    Wed 7    Thu (8)   Fri 9    Sat 10   Sun 11              │
│ M  T  W  T  F  S  S     │ Due                                       [Flag]   [Flag]                         │
│          1  2  3  4     │                                           Email P… Review e…                      │
│ 5  6  7 (8) 9 10 11     │                                                    [◇] Quiz 3  5%     +2 more     │
│ 12 13 14 15 16 17 18    │ ──────┬────────┬────────┬────────┬────────┬────────┬────────┬────────┤          │
│                         │   09  │        │        │        │        │        │▒▒▒▒▒▒▒▒│▒▒▒▒▒▒▒▒│  weekend   │
│ Coming up               │   10 ─│        │        │        │▍CSC 263│        │        │        │            │
│ Fri  [Flag] Email Prof… │ 10:18 ●━━━━━━━━━━━━━━━━━━━━━━━━━━▍lecture━━ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─     │ now
│ Sat  [◇] Quiz 3    5%   │   11 ─│        │        │        │▍10:00–11:30     │        │        │            │
│ Mon  [■] Midterm  30%   │   13 ─│        │        │        │        │▍MAT 223│[◇] Quiz 3, 13:00 ──         │
│                         │   14 ─│        │        │        │┊( ) Deep work: CSC A2  50m┊                   │ plan
│ Calendars               │       │        │        │        │        │        │        │        │            │
│ ■ Classes          [x]  │                                                                                   │
│ ■ Events           [x]  │                                                                                   │
│ ┊ Plan             [x]  │                                                                                   │
│ [Flag] Deadlines   [x]  │                                                                                   │
│ ■ UofT timetable   5m   │  (Sync failed badge plus tooltip when erroring; hover: Sync now, Remove)          │
│ [Plus] Add calendar     │                                                                                   │
│ Subscribe in Apple Cal… │                                                                                   │
└─────────────────────────┴───────────────────────────────────────────────────────────────────────────────────┘
```

**Grid:**
- **One template** for the header, Due lane and body: `grid-cols-[52px_repeat(7,minmax(0,1fr))]`. This fixes the all-day misalignment. `scrollbar-gutter: stable`.
- The header and Due lane are sticky.
- 24h at `HOUR_PX` 48. It auto-scrolls to now − 60 min (or 07:00 on other weeks).
- Hour lines `--grid-hour`. Half-hours and day separators `--grid-half`. Weekend columns `--weekend`. **No today-column wash.**
- Labels in `text-caption text-fg-3 tabular`, vertically centered on their line, with the first hidden.

**Day header:** 40px. Weekday in `text-meta text-fg-3`, date in `text-ui font-semibold text-fg`. Today's date sits in a 22px `--accent` circle with `--on-accent` text. Past days in `--fg-3`.

**Now:**
- A 2px `--accent` line plus an 8px dot across today's column.
- A 1px `--accent-faint` line across the other days.
- The line runs under event blocks; its dot sits on top of them.
- The gutter shows "10:18" in `text-caption font-semibold text-accent` and hides any hour label within 12px.
- The visible range always includes now.

**Blocks** (`rounded-sm`, 1px inset, 3px right gap):

| Kind | Rendering |
|---|---|
| Events and classes | Area fill plus a separate 3px bar. Title in `text-meta font-medium` area-text. Meta "10:00–11:30, BA 1170" at 80% opacity. ≤30 min: one line, "CSC 263 lecture 10:00". Past: fill and bar at 55%; title and meta in --fg-3 (text keeps full contrast). Ongoing: 1.5px ring in the bar color. |
| Scheduled tasks (new) | Transparent, 1px border in the area bar color at 45%, a 12px StatusCircle that completes in place, and the duration "50m". |
| Assistant plan blocks | Transparent, 1px dashed `--line-strong`, title in `--fg-2`, a StatusCircle when a `task_id` exists. Free and break blocks are not drawn. |

**Overlap:** laid out by transitive collision cluster. Width is 1/cols within the cluster, and the last column stretches. Multi-day and overnight events span correctly; a missing end time defaults to start + 60.

**Due lane:** "Due" label, then deadlines (`Flag` 12 plus title) and assessments (KindGlyph plus "Quiz 3  5%") in `text-meta`. **Exams use 600 weight, not red. Red means overdue only.** At most 2 rows, then "+N more". Timed assessments also draw a 2px area-colored marker line in the grid at their due time.
*Erratum, Oct 2026 audit:* the lane holds only what is due: assessments (upcoming before settled, the heaviest first), then hard deadlines, then all-day events. Tasks planned for a day with no time (a Do on day, prep steps included) sit in their own **Do on** lane under it, labelled "Do on" in the gutter, with the same chips and "+N more" (two rows when a day has more than one, else one), in the order they were made; it shows only for a range that has any, with a `--grid-half` line between the two lanes. The phone's agenda lists a day's due items, then its planned tasks, then the timed rows. A prep step (a task made for an assessment) is not a deadline: it shows on the day it is planned for, and its assessment's chip carries the real date. A task due on the day it is planned for shows once, as its deadline. Chips carry their whole title on hover, and below 112px of chip the weight steps aside so the title reads.
*Erratum, audit Oct 10 (provisional dates):* an assessment whose date is provisional (§5.4 date windows) has a 1px dashed `--line-strong` outline at any width (dashed means proposed, law 9; a pseudo-element draws it, so the title keeps its x). It carries ", Oct 19–23, not confirmed" on hover and to a screen reader, and says "not confirmed" in `fg-3` from 240px of chip (day view). Its timed marker reads "Quiz 3, 13:00, not confirmed". The rail's Coming up row outlines its day the same way, with the range on hover; the phone agenda's meta line reads "Oct 19–23, not confirmed".

**Interactions:**
- **Empty slot click** opens a 340px quick-create popover:
  - Title (autofocus);
  - "Thu, Oct 8, 14:00 to 15:00" using DateInput and time inputs; the end defaults to start + the last duration; end before start is blocked;
  - All-day switch;
  - Type Segmented: Event | Class | Meeting | Focus block;
  - Location, Notes;
  - [More options] (EntityForm) and [Save].
  - The old `+ Event` prefill bug is fixed: the default is the clicked slot or the next hour **in the viewed week**.
- **Local event** opens an edit popover with a Delete action (deferred, with Undo).
- **Synced event** opens a read-only popover with a `Lock` line: "From UofT timetable, synced 5 min ago."
- *Erratum, audit Oct 10 (classes):* a class made from its course's schedule (`origin = 'syllabus'`, §5.4) is a local event, and its popover (here and on Today's spine) adds a line under the notes in `text-meta fg-3`: "From the CCT211 schedule in University.", where "CCT211 schedule" is an inline link (`fg`, underlined) to the course's panel, `/university?panel=course:id`. Until the course list has loaded it reads "From the course schedule in University."
- **Plan block or scheduled task** opens the task Inspector.
- **Deadline** opens the task or `?panel=course:id`.
- Drag to create, move and resize is Phase 2.

**Calendars rail:**
- Toggles double as the legend; the legend row is deleted.
- Healthy sources show only "5m" (synced ago) in `--fg-3`. Errors show a `Sync failed` badge with the error in a tooltip, plus a one-line bar above the grid: "UofT timetable failed to sync.  Fix".
- *Erratum, round 3:* when only the task list fails to load, the grid would quietly drop scheduled tasks and the plan's done circles, so an ErrorRow "Couldn't load tasks.  Retry" sits above it, beside the sync bar. It is hidden while the rail shows, from 64rem of page width (`@min-[64rem]/cal:hidden`): the rail's Due soon already reads "Couldn't load deadlines." On phones it sits in the flow under the sub-bar.
- **Add calendar:** a Dialog with name and ICS URL (https or webcal) plus collapsed provider help. It syncs immediately and reports "Imported 42 events." or the inline error.
  - *Erratum, Oct 2026 audit:* a Segmented "Address | .ics file" at the top adds a downloaded calendar file (a timetable export) instead: Choose file…, then "Import calendar". The file's text is kept and read again at every sync, so the window moves on; its rail row shows the time since the import and an Upload button, "Import a new file for …", whose newer file replaces the events (ids kept where the UIDs are). Its synced events read "From …, imported 2 days ago."
- **Sync all** lives in the rail's `⋯`.
- **Subscribe in Apple Calendar…** opens a Dialog with the feed URL, [Copy], and collapsed caveats.
  - *Erratum, audit Oct 10 (private feed):* the URL is the feed's private address, `/api/calendar/feed/<token>` (`lib/feed-token`: 256 random bits, compared in constant time), under the line "Anyone with this address can read the feed." with a ghost [New address]. A new address stops the old one at once and toasts "Made a new feed address" ("The old one stopped working. Subscribe again with this one.") with Undo, which brings the old address back. In LAN mode it is the one path, besides the manifest and icons, served without the passcode, since a phone's calendar app has no unlock cookie: only a read of exactly that shape gets past the passcode, the route answers only to the current token, and host checks still apply. Every other path stays locked, the plain `/api/calendar/feed` included; without a passcode that plain path still works on this computer. The caveats say a phone can subscribe in LAN mode: open the dialog at this computer's network address and copy it there.
- **Disconnect:** "UofT timetable removed (42 events)." with Undo (deferred DELETE).

**Mobile:**

```
┌──────────────────────────────┐
│ October ▾          [8] [+]   │  [8] = today chip, + = quick create sheet
│  M   T   W  (T)  F   S   S   │  week strip, swipe weeks, 3px dots on busy days
│  5   6   7  (8)  9  10  11   │
│ [ Agenda | Day ]             │
│ Today, Thu Oct 8             │  sticky day headers; list starts at today
│ 10:00 ▍CSC 263 lecture       │  52px rows, 56px time column
│       10:00–11:30, BA 1170   │
│ 14:00 ┊( ) Deep work: CSC A2 │
│ Fri Oct 9                    │
│ [Flag] Email Prof. Lee       │
│ Sun Oct 11  Nothing planned  │  empty days collapse to one muted line
└──────────────────────────────┘
```

Day mode is a one-day grid at 64px per hour with the now-line. Items open bottom sheets. Calendars and Subscribe live under "October ▾".

**Feature map:**
- Week navigation and This week → Today plus chevrons.
- The Connected calendars panel (list, sync status, errors, disconnect, connect with immediate sync and message, Sync now, export feed URL) → rail plus dialogs.
- `+ Event` → New event plus slot click.
- Local event edit and delete → popover.
- Synced read-only → Lock popover.
- All-day row, overlap, dynamic range, now-line, mobile agenda → kept and fixed.

**Empty:** with no sources, the rail shows "Connect your timetable and classes appear automatically.  Add calendar". An empty week shows no message.

### 5.4 `/university` University

**Purpose:** stay ahead of every graded item and on pace for each course's target with the least data entry. A syllabus goes in; a term plan and an honest grade picture come out.
**Template:** List and Inspector (course detail is `?panel=course:id`; no new route).
**Data:** courses, assessments, tasks, `/api/syllabus`, memories. Grades are computed client-side with the pure `gradeSummary`, so there is no `/api/dashboard` fetch.

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ University   2 courses   7 assessments left                               [Add ▾]  [Import syllabus  N]    │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  Sep            Oct      │today        Nov                  Dec             term strip, 56px; KindGlyphs sized
     ◇              ◇ ◇   ■ ◇        ◇           ■            Final TBA        by weight (6–12px), fg-2; 1px accent today
  Up next
  This week
   Sat 10   in 2 days   MAT 223    Quiz 3                         Quiz          5%    No prep yet     Study plan
                                   Eigenvalues
  Next week
   Mon 12   in 4 days   CSC 263    Midterm                        Exam         30%    0 of 1 prep     Study plan
                                   Ch. 4–6: heaps, BSTs, hashing
   Fri 16   in 8 days   No course  Problem Set 2                  Assignment    6%                    Assign course
   Sat 17   in 9 days   CSC 263    A2: Hash tables                Assignment   10%    0 of 1 prep
  Later  3                                                                                             Show all
  Date TBA  2    Final exam 45%   Tutorial quizzes 6%                                                   Set dates

  Courses
   Course                                    So far   Target   To reach target                        Health
   (◔) CSC 263  Data Structures & Analysis     78%      80%    80.2% average on the remaining 90%     ● At risk
       Prof. Lee, Mon/Wed 10:00–11:30   ███░░░░░░░░░░░░░░░░░░░│░░░  10% graded, 50% not listed yet
   (○) MAT 223  Linear Algebra                   —      75%    75% average on the remaining 100%      ○ No grades yet
       Prof. Ahmed, Tue/Thu 13:00–14:00 ░░░░░░░░░░░░░░░░░░░░░░│░░░  0% graded, 95% not listed yet
   [Plus] Add course
```

**Up next columns:**

| Column | Width | Content |
|---|---|---|
| Date | 72px | `text-ui font-medium` |
| Relative | 72px | `text-meta`, colored only when ≤3 days |
| Course | 80px | `text-meta text-fg-3`, or "No course" |
| Title | flex | `text-body font-medium`, with topics as a `text-meta text-fg-3` second line |
| Kind | 88px | A word in `text-ui text-fg-2` |
| Weight | 48px | Right-aligned tabular, 600 when ≥20% |
| Prep | 96px | Links to the filtered tasks |
| Action | 96px | Reserved: the "Study plan" ghost for exams and quizzes, which opens the Assistant panel with the existing chat prompt |

- Rows open an assessment edit Dialog (EntityForm, all 8 fields plus notes).
- *Erratum, round 3:* This week and Next week are calendar weeks, Monday to Sunday (§6.3), as Tasks' Upcoming groups them, never a rolling 7 and 14 days. On Thursday Oct 8 This week holds only Sat 10; Mon 12, Fri 16 and Sat 17 are Next week (the sketch above had Mon 12 under This week).
- Undated items get their own group.
- "Later" collapses after 3 rows.

**Grade bar:** one 100-unit track. Earned in `--fg-2`, lost hatched in `--fg-4`, remaining as track, unlisted dotted, target as a 2px `--fg` tick.

**Health:**

| Condition | Health |
|---|---|
| need ≤ current | On track (good) |
| current < need ≤ 100 | At risk (warn) |
| need > 100 | Off track: "Target out of reach. Max possible 85%." (bad) |
| No grades | No grades yet (hollow ring) |

When less than 100% of the weight is listed, coverage is always stated ("50% not listed yet"). *Erratum, final re-verification:* stated in full, never cut short: beside the bar when it fits, otherwise on its own line under the bar. At 1440 the room beside the 160px bar is about 190px, less than "24.4% graded, 45.6% not listed yet" or "0% graded, weights add up to 102.3%" needs. With the Inspector open and the column under 16rem, the bar stays and the coverage moves to the row's label.

**Course Inspector** (`?panel=course:2`):
- Header: course title in `text-title`, plus [Edit course] and `⋯` (Delete with deferred Undo).
- Properties: professor, schedule, location, difficulty "4 of 5", open tasks, linked project.
- Grade sentence, bar, and the coverage warning: "Only 50% of the grade is listed. Import the syllabus or add the missing items."
- **What-if** switch: hypothetical scores typed into empty grade cells show "Projected final 81.4%", with [Revert].
- Assessments list: rows show title and weight, then line 2 with type and due date, then a 56px grade input. **Typing a grade sets `status = graded`.**
- [Add assessment], with the course preset.
- Prep: TaskRows grouped by assessment.
- **Course rules:** memories with this `course_id`, sorted by importance. Four are visible, then "Show all 11". Each is editable and deletable.
- **Files:** for each document: filename, date, "7 items, 11 rules, 4 warnings", [Open] (the original file), **[Undo import]** (available at any time). Failed imports show the error inline.
- [Import syllabus for this course].

**Syllabus import:**
- **Dialog** (480):
  - The dropzone is a focusable `<label>` for the file input; the whole page is also a drop target.
  - The file list has remove buttons, with client-side type and 25 MB checks.
  - The course picker appears only for a single file, with the hint "Leave on Detect to match or create the course from the syllabus."
  - With no key, Import is disabled with "Connect the assistant in Settings".
- **Import closes the dialog immediately.** An import tray under the header shows one row per file ("Reading CSC373-syllabus.pdf  0:24"); there is one request per file.
- **Toast:** "CSC 373 imported. 7 items, 11 rules, 2 undated." [Review] [Undo].
- **Review** opens `?panel=import:docId`: course changes (new vs updated), items added (undated items tagged "Date TBA" with [Set date]), rules remembered, warnings in `--warn` text, then [Undo import] and [Open course].

**Orphans:** assessments with a missing course show "No course" and [Assign course]. Their documents and rules show under "Unassigned" with [Re-link].

**Mobile:**
- The header becomes title, an Import IconButton, and `⋯` (New course, New assessment). The term strip is hidden.
- Up next rows have two lines: title and weight on the right, then "Sat 10, in 2 days, MAT 223, no prep". Study plan moves into the row's `⋯`.
- Courses become stacked rows with a full-width grade bar; tapping opens the course sheet.
- The what-if switch is sticky inside the sheet.

**Feature map:**
- `+ Assessment` (disabled with no courses; tooltip "Add a course first") and `+ Course` → Add ▾.
- Upload syllabus (header and per course) → Import syllabus.
- Study plan → reserved Action column.
- Prep progress → Prep column.
- Due chip → Date and Relative columns.
- Course edit and delete → Inspector.
- Grade tiles → sentence plus bar.
- CourseKnowledge files, failed-doc tooltip, "AI remembers N facts" → Files and Course rules.
- Undo per file → Files (permanent) plus the toast.
- Undated and warnings → Review panel plus the Date TBA group.

**Empty:** the page body is the drop zone: "Drop your syllabus here. Every deadline, weight and course rule is pulled out for you." [Import syllabus], or "add a course manually".

*Erratum, round 5 (prep plans):* after an import the assistant plans **prep steps** for every dated upcoming item (`src/lib/prep.ts`), sized to weight and kind: a real plan for exams and anything worth 15% or more, one short step or none for quizzes and small labs. Steps are kept relative to the due date (`prep_steps.days_before`) and become tasks (category study, linked to the course and assessment, scheduled on their day, deadline the item's) only when their day is within 14 days; the scheduler checks once a day. A plan made late squeezes its missed steps from today, at most two a day, dropping the earliest when there isn't room. Planned prep is logged as `prep_scheduled`, not `task_created`, so it never trips the busy-work detector. Undo of an import takes back its prep tasks unless already started.

*Erratum, audit Oct 2026 (prep follows its item):* a prep task is scheduled on **its planned day** (its Do on day) and has **no deadline** of its own: a step is a plan, not a due date, so it never shows as due or overdue (Today's Overdue group, the due-tomorrow nudge, Coming up, the calendar's Due lane). *Final re-verification:* nor in its reasons. A task with no deadline of its own that ranks by its item's date (a prep step, a study session) names the item wherever reasons are read (the Now block, the Inspector, the reason column, project sublines, the assistant's ranked list): "For “Midterm” on Wednesday, 20% of your CCT260 grade, and it's scheduled for today.", or for work to hand in "For “A2”, due Wednesday" (`priority.ts itemWhen`); "Due …" and "Overdue" only ever mean a task's own deadline. Ranking reads urgency and weight from the linked item (`priority.ts`), and stops counting both once the item is done, graded or past ("Held back: “Midterm” is past its date"); a provisional date inside a range is past only once the range is. Prep for an item that's over, and anything toward work handed in, graded or already sat, with no later date of its own, also gets nothing for its goal or Do on day and sinks like a blocked task, so it never leads the Now block; a task toward a submission whose date passed unmarked only loses its urgency, since it may still go in late. A new due date moves untouched prep tasks (never edited, started or deferred) to their new days, back to waiting when beyond 14 days; done, graded or over cancels them. Tasks the person touched stay. *Audit Oct 10:* un-marking the item done or graded, or moving a date that had passed to a later one, brings back the prep that retiring it took (`revivePrep`): its closed steps wait again, and the prep tasks it cancelled that nobody touched since are to do again, placed by the item's date as it is now; a task the person changed after it was cancelled stays as they left it. A late plan fills the days up to the day before the due date before today takes a third step. *Erratum, final re-verification:* a late plan drops no step while a day is left before the due date: when two a day can't hold them, they spread as evenly as the days allow (a project planned two days out keeps reading the brief and building the core loop, three a day). Plan prep asks for at most two steps per day left (an item due in three days: about 6 longer sittings, "keep the first steps the rest builds on"), so the model merges steps rather than sending more than the days hold. Plan prep sends each item's listed and finished work and a budget sized by weight and kind (a 20% project about 17 hours), allows up to 12 steps starting up to six weeks out for big items, never repeats a listed task, and leaves an item it didn't answer for unplanned. Rolling prep also runs on read (Today's ranking, University, the snapshot), at most once an hour, so it never depends on the scheduler. Course Inspector › Prep lists each group in do order with each task's Do on day, then the steps still waiting, with their days in `fg-3`.

- Page: when upcoming dated items have no plan (courses imported before prep plans, or a failed plan), one row above the term strip: `[ListChecks]` "12 upcoming items in 5 courses have no prep plan." [Plan prep] (secondary sm). A loading toast "Planning prep…" becomes "Planned prep for 5 courses" with "14 prep tasks scheduled now. The rest appear as their dates get close."
- Course Inspector › Prep: above the task groups, "4 upcoming items without a prep plan." with a ghost Plan prep, and in `text-meta fg-3` "9 more prep tasks appear as their dates get close." The section shows whenever the course has dated upcoming work ("No prep tasks open." when there is nothing else).
- The import toast's detail adds "6 prep tasks scheduled".

*Erratum, audit Oct 2026 (re-import, date windows, past work, grades):*
- **Re-import updates, never duplicates.** An extracted item is the same as an existing one when title (exact, one starting the other, or word overlap), kind, weight and date agree enough (`lib/syllabus-match.ts`); numbered titles that disagree ("Lab 5", "Lab 6") never match. The prompt carries the course's existing titles and rules when the course is known (picked, or its code in the file name). A course filed from its code alone ("CCT203") matches "CCT203H5 F" and takes the syllabus's name. Weights adding past 100% raise an import warning, and the Course Inspector says the same sentence the assistant gets (`health.ts gradeWeightNote`): "The listed weights add up to 120%, so each counts a little less. A dropped lowest grade often explains it."
- **The same file again** (same SHA-256, still imported in that course; imports from before hashes were kept are hashed from their stored file) is not read. What an import does after reading still runs: prep for the course's dated items that have none, with no assistant call when there are none. The toast says "cct260.pdf is already imported." with "It was imported into CCT260H5 F on Oct 10. Nothing changed." (or "…on Oct 10, so it wasn't read again. Planned prep for 2 items that had none: 6 prep tasks scheduled.") and [Review] [Import again] (which reads it anyway).
- **Date windows:** an item the syllabus places in a range ("in-class quiz in week 6, Oct 19–23") gets a provisional date, its first day for exams, quizzes and presentations and its last for work due, or the student's own day when the document pins it; `assessments.due_window` keeps the range. It plans and shows like any date, with "Oct 19–23, not confirmed" where the topics line goes (Up next, the Inspector row, the term strip label, Review). Setting a date (the edit dialog, whose Due hint says "Not confirmed: the syllabus gives Oct 19–23. Saving confirms the date.", or any change of date) confirms it.
- **Course rules** are only what the items don't hold (late, missed-work and drop-lowest rules, exam format, AI use, cancelled classes), at most 8, importance 0.6 or less, never the grading breakdown or an item's date: the §5.13 "Commitment: Midterm Wed Oct 28" example is no longer filed. A rephrasing of a kept rule is skipped (facts must agree, then two in five words). Re-import removes earlier syllabus rules that repeat an item's date (Review: "Removed 2 earlier rules that only repeated an item's date or weight. Undo import brings them back."). Rules filed before this are tidied once per database (`lib/syllabus-rules`, before the snapshot or an assessment edit reads them, so each is judged against the date it copied); the removed rows stay in the `syllabus_rules_tidied` setting and the activity log counts them. A course's syllabus notes block opens with "Dates and weights here are as the syllabus gave them. The course's assessments hold the current ones." Policies every syllabus repeats (regrades, special consideration) stay per course: their details differ by course, and the assistant's context keeps one per policy (`lib/memory`).
- **Past work:** an item already due at import stays upcoming. Up next's first group is **Past due** (was Overdue), heaviest first, three rows until Show all, each with a ghost [Done] (phone: ⋯ › Mark done). Done moves it to **Waiting for a grade**, the last group (done, weighted, ungraded, due in the last 120 days), where the row's action is the 64px grade cell. A provisional date inside a range is past only once the range is: until then the row reads the range's last day ("Fri 23, in 3 days"). The header's "assessments left" leaves Past due out. The assistant's context lists past-dated open items apart, "Assessments past their date, not marked done", to ask about, never as overdue, and marks a provisional date "provisional, not confirmed". *Erratum, final re-verification:* Past due says its question once, under its header in `text-meta text-fg-3`: "Handed in or sat already? Mark it done, then add the grade once it's back." Items an earlier import marked done only because their date had passed (rows a document's `assessments_created` holds, done, ungraded, due before the day they were made) go back to upcoming once per database (`reopenImportedPast`, setting `syllabus_past_reopened` with their ids, an activity row), so they are asked like any other: a Literature Review still accepted late is no longer filed under Waiting for a grade unasked. Both one-time tidies (`tidyImports`) run before the snapshot, an assessment edit, and the data API's lists of memories, assessments and courses, so Memory and University never show a count that moves once Today is opened. The assistant's context also lists "Items named here, as they stand now": the items the message names (in the courses it names, or by two title words when it names none) and the dated items a course memory in the context names beside a date of its own, up to 6, so a memory quoting the syllabus's date or window never answers alone after the date was moved.
- **Grades** are typed as "85", "85%" or "18/20". Over 100% or unreadable stays in the cell with a `FieldError` ("That's 105%, over 100%. Check the mark and type it again."); nothing is clamped. A grade is kept to one decimal and the over-100 check reads that value (*erratum, final re-verification*): "100.04" saves 100, as "99.96" does, and the sentence never says "That's 100%, over 100%". A graded item with no weight says so: "“A1” has a grade but no weight, so it doesn't count yet. Add its weight."
- **Copy:** everything graded reads "Final 70.8%. The 80% target was missed." (the Courses column: "Final 70.8%. Target missed." in `--bad`). What-if replaces "Projected final 81.4%" while work remains with "Projected: 87% average so far, with 60% still to come. You'd then need 75.3% on the rest to reach 80%."; "Projected final" only when nothing is left.
- **Up next actions:** Study plan for exams and quizzes of 5% or more and anything of 10% or more; once the item has prep (tasks, or planned steps still waiting), [Open plan] opens the course's Prep with no assistant call. The page's Plan prep, with more than one course, reads "Plan prep…" and asks first: "Plan prep for 5 courses?" "The assistant plans each course on its own, so this asks it 5 times, one course after another."
- **Empty, touch:** on a touch screen the empty state reads "Import your syllabus." (no drop). `/university?import=1` opens the import dialog, as `?new=syllabus` does.
- **Course titles:** the code, then the name only when it says more ("CCT203", never "CCT203 CCT203"; `lib/course-name`), here and in the palette, Setup and the assistant's context.

*Erratum, audit Oct 2026 (classes):* a course's meeting times are commitments. `lib/timetable` reads the schedule text ("Tue 15:00–17:00 (lecture LEC0101); Wed 09:00–10:00 (PRA0101) or Wed 10:00–11:00 (PRA0102)") into weekly meetings with their sections, and the syllabus notes into class dates. The term runs from the week of the first dated Schedule line to the week of the last, or between the "First class … last class …" line an import writes under **Class dates**. Reading week, holidays, "no tutorials", "no lectures or practicals" and "no in-person lecture" lines are days off for those meetings, and so is a week a dated weekly list leaves out (Thanksgiving Monday). "Tutorials start" moves their first week. `lib/classes` writes the classes for the whole term as local events: kind `class`, linked to the course, `origin = 'syllabus'`, keyed by uid. They count as busy everywhere events do: the free window, its nudge, ranking's free time, Plan my day, the spine and the calendar. Calendar sync never touches them, and a time a connected timetable already has for the course isn't added twice. They are brought up to date on read (the free window, the calendar, University) whenever the schedule, section or syllabus dates change. Without term dates there are no classes; the dates are never guessed.
- **Sections:** where a course offers several sections of a kind, only the student's own become classes. Until one is chosen, none of that kind do. The Inspector shows a row per such kind ("Tutorial", a Combobox of "TUT0102, Wed 16:00–17:00", placeholder "Choose a section"); its file name's code ("…_PRA_0103.pdf") is the default. The student is in one section of each kind: the newest file's, or the first the course names. A code of any shape counts ("TUT0102", "T0101", "Section B01"). The Schedule row, the Courses table and the assistant's context show only the student's own meetings ("Tue 18:00–21:00 practical"), never every section's.
- **Classes row:** "11 on the calendar, Sep 9 to Dec 2" (a link to Calendar), "From your calendar" when a connected timetable has them, or "Not on the calendar" with a line saying why and what to do ("Choose your tutorial section to put it on the calendar.", "Import the syllabus to put these classes on the calendar for the term.").
- **Import:** the extraction returns meetings per section and weekday, the student's section, first and last class, days without class and dated to-dos. Review gains **Classes and to-dos**: "12 classes on the calendar, Sep 15 to Dec 8. Choose your tutorial section on the course to put it on the calendar.", then the to-dos added. A dated to-do that isn't graded ("complete the class survey before noon Oct 14") becomes a course task due then (`created_by = 'syllabus'`). Past to-dos, and ones the course already has for that day, are skipped; Undo removes those not started. Syllabi imported before this have their notes' to-dos read once. A weekday the syllabus gives that doesn't match its date raises a warning: "The syllabus says Tuesday Oct 14 for “…”, but Oct 14, 2026 is a Wednesday. Check which is right."

### 5.5 `/projects` Projects

**Purpose:** portfolio triage: which project needs me, what is its next step, and is it moving.
**Template:** List.
**Data:** projects, goals, `/api/tasks/ranked`, `/api/data/tasks` (for completion counts in the last 7 days).

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Projects                                                                               [New project  N]    │
├ sub-bar ───────────────────────────────────────────────────────────────────────────────────────────────────┤
│ [ Active 4 | Paused | Done ]                                                                               │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
   Project                    Up next                                    Health           Last 7 days   Priority
   [GraduationCap] University  Study CSC — Chapter 5 (BSTs)              ● On track       0 done        Critical  ⋯
   Graduate successfully       Due Monday, 30% of CSC 263 grade                           4 open
   [BookOpen] AI Engineering   Set up vLLM locally              [Play]   ● On track       0 done        Critical  ⋯
   Become an AI engineer       Unblocks 1 task, 1h                                        2 open
   [FolderKanban] ZamonPrep    Start startup validation: list 5…         ● Stuck          0 done        High      ⋯
   Build a profitable startup  Deferred 4×, scheduled today                               Users 380, +9
   [Clapperboard] YouTube      Script first YouTube video                ● On track       0 done                  ⋯
   Build an online audience    1 video publishing Tue Oct 13                              1 open
```

**Row:** `min-h-16` (64px), two lines, `px-3 -mx-3 rounded-md hover:bg-hover`, no box, 2px gaps.

| Column | Width | Content |
|---|---|---|
| Project | 240px | 16px kind icon in `--fg-3` plus name in `text-body font-medium`. Line 2: the goal title in `text-meta text-fg-3`, linking to `?panel=goal:id` on `/goals`. |
| Up next | flex | **The top ranked task for the project** (`text-body`) plus its first two reasons as a sentence (`text-meta text-fg-3`). On hover or focus, a `[Play] Start` overlay appears that reserves no width. With no open tasks: "No next step" plus [Add next task]. The free-text `next_action` is the fallback, with "Turn into task". |
| Health | 128px | Dot plus word, from `lib/health.ts`: top task deferred ≥3 → Stuck (warn); deadline passed → Overdue (bad); open tasks but no completion in 7+ days → "Stalled, 9 days" (hollow, worded as on Goals); 0 open → No next step (warn); otherwise On track (good). *Erratum, Oct 2026 audit:* with nothing done yet a project is never On track, as on Goals: "New, nothing done yet" (hollow) for its first 7 days, whatever its open count (Up next already says No next step), then "Stalled" (detail "No task done yet.") or No next step. The column is 152px, not 128px, so that longest label (135px at `text-ui`) fits beside the dot; Goals' Health column is 152px for the same reason. |
| Last 7 days | 120px | "3 done", plus "4 open". Startups show their key metric ("Users 380, +9"). |
| Priority | 72px | Critical or High; blank for 3–5 |
| ⋯ | 32px | Edit (EntityForm, all fields), Change status ›, What matters this week (Assistant panel), Archive, Delete (deferred Undo) |

*Erratum, audit Oct 10 (project delete):* Delete takes the project off every list at once and toasts "Deleted “ZamonPrep”" with Undo; the DELETE waits for the toast to close. Once the workspace has counted what goes with it, the toast's detail says so: "and its 10 metric readings and 2 experiments. 3 open tasks moved to No project." (readings and experiments are deleted with it; its tasks stay, unlinked). With open tasks the toast adds **[Cancel tasks]**, which cancels them in every list at once and toasts "Deleted “ZamonPrep”" again, detail "and cancelled its 3 open tasks.". That follow-up's Undo restores the project and reopens the tasks, each to the status it had (to do or in progress); the delete still waits for it to close. The workspace's `⋯` Delete behaves the same.

*Erratum, final audit Oct 10 (the Done tab):* a done or archived project has a status, not a health (`isClosedProject` in `projects/_components/project.ts`). In the Done tab the columns read **Left open** and **Status**: the Status column says "Done" or "Archived" in `text-ui text-fg-3` with no dot (it replaces the name's Archived badge, which said it twice), never "On track". Left open names the task the project left open in `--fg-2` with its reasons, and never offers `[Play] Start`: that work is shelved (§5.1), not up next. With nothing open it reads "Nothing left open", with no Add next task and no Turn into task. On phones line 2 reads "Left open: …" and line 3 the status word plus the open count. *Confirmation pass:* its peek follows the same rule. The rest of what it left open shows as comfortable TaskRows in a `TaskList startable={false}` (§4.7), so no row offers Start focus: no hover `[Play]`, no F, no palette "Start focus", and no Start focus or Start 10 min in `⋯`. Complete, Not today, Cancel task and the rest stay. The peek has no [Add task].

*Erratum, last gaps (shelved work everywhere):* no door starts a focus session on shelved work. A row whose task is shelved (`isShelved` in `components/task/options`: its project, as the page knows it, is done or archived, else the ranked copy's `shelved`) drops the hover `[Play]`, F, the palette's "Start focus" and Start focus and Start 10 min in `⋯` in every list, not only in a `TaskList startable={false}`: Tasks, a goal's open tasks and the project's own page (§5.6) included. Likewise the task Inspector of a shelved task has no [Start 30 min] (nor Resume), no F and no Start items in `⋯` or the palette (§4.9), and the palette's Suggested "Start focus on …" never names it (§5.1). Complete, Not today, Schedule…, Cancel task and the rest stay everywhere.

**Interactions:**
- Row click opens `/projects/[id]`.
- Space, or a hover chevron with `aria-expanded`, expands an inline **peek**: the top 3 ranked tasks as comfortable TaskRows without the redundant project label, plus [Add task] (TaskComposer with `project_id`) and the project notes as one clamped line.

**Mobile:** rows have three lines (name plus `⋯`, "Next: …", health word plus open count). `⋯` is always visible at 44px. Long-press opens an action sheet. `+` is in the top bar.

**Feature map:**
- `+ Project` → New project.
- Edit and Delete → `⋯`.
- Open → row click.
- Inline expansion → peek (now discoverable).
- `✦ Most important?` → `⋯` "What matters this week".
- Status dimming → status tabs.
- Kind, priority and status chips → icon, Priority column, tabs.
- Goal line → line 2.
- Focus, Next and description → Up next (focus is in the workspace properties).
- Counts → Last 7 days.

**Empty:** "No projects yet. A project groups tasks, metrics and decisions around one outcome." [New project N]

### 5.6 `/projects/[id]` Project workspace

**Purpose:** run one project: know its state, start the next step, log evidence and keep decisions. This is also the context the assistant reads.
**Template:** List width, with tabs. The Content tab breaks out to full bleed.
**Data:** `/api/projects/[id]`, ranked tasks filtered by project, `/api/data/metrics?project_id=` (readings with notes).

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Projects / ZamonPrep                                                       [Ask ▾]  [⋯]  [New task  C]     │
├ sub-bar ───────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Overview   Tasks 2   Metrics 2   Experiments 2   Decisions 1                                               │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  Build a profitable startup                                                         description, text-reading fg-2
  Status ● Active ▾   Priority High ▾   Kind Startup ▾   Goal Build a profitable startup ▾   Focus User retention ▾

  Up next                                                  │ Metrics, last 4 weeks              Log reading
  ╭──────────────────────────────────────────────────────╮ │ Users      380   [ArrowUpRight] +2.4% vs Oct 1
  │ ( ) Start startup validation: list 5 potential       │ │ Revenue   $240   [ArrowUpRight] +33% vs Oct 1
  │     customers                    [Play Start 20 min] │ │
  │ [RotateCw] Deferred 4 times. Skip the planning and   │ │ Experiments                          View all
  │ do 10 minutes.                                        │ │ (◐) Running, day 3
  ╰──────────────────────────────────────────────────────╯ │     Churned users left because mock tests
  Open tasks  2                              Add task      │     didn't match the real exam format
  ( ) Start startup validation…        [CalendarDays] Today│     Success if 3 of 5 name a format mismatch
  ( ) Interview 3 churned users                         1h │ ( ) Planned
  All tasks                                                │     Free diagnostic converts at least 15%
  Last 7 days  0 done, 0 min focused                       │ Latest decision, Oct 8
                                                           │ Prioritise AI engineering over new startup
                                                           │ ideas. ZamonPrep stays in maintenance.
```

**Header and properties:**
- Header: breadcrumb plus title (no duplicate large title in the content).
- `Ask ▾`: What matters this week, Suggest an experiment.
- `⋯`: Edit details (EntityForm, including notes), Archive, Delete.
- "New task" is **secondary** here, because Up next holds the page's primary on Overview.
- Properties row: each property is a ghost Combobox trigger that saves on change. The project can be edited without leaving the page.

**Tabs** (`?tab=`) appear for **every kind**. Metrics and Experiments always show, with empty states. Kind tabs are added after them:
- content → **Content** (the `/content` board filtered by `project_id`);
- university → **Courses** (linked courses with their next assessment);
- learning → **Skills** (skills and resources with `project_id`).

| Tab | Spec |
|---|---|
| Overview | 7/12 + 5/12. **Up next** is the page's one raised block: the top ranked task, its reasons, and a primary [Start 20 min]. When the task is deferred ≥3, the avoidance line appears and the primary becomes "Start 10 min". `next_action` is the fallback, with "Turn into task". Open tasks: comfortable rows, first 5, then "All tasks". StatLine "Last 7 days" (rolling, the Projects table's column; *erratum, round 2:* was "This week"). Side: Metrics (sparkline rows, 24px tall), Experiments (running and planned), Latest decision. |
| Tasks | Things-style headings over a hairline. Startups: Unsorted (null category, first), Roadmap and features, Bugs, Growth and marketing, each with an inline [Plus] that presets the category. Other kinds: Open. Empty headings collapse to "No bugs.  Add". Ranked order everywhere. "Completed 12" collapsed, with Show more. Cancelled sits behind a toggle. |
| Metrics | Toolbar: `4 weeks ▾`, primary [Log reading]. Log reading opens a 300px popover: name (Combobox of existing plus common names), value, date (DateInput, default today, backfill allowed), note. *Erratum, final audit Oct 10:* one field per row at every width; beside the value the date had 158px, and a backfill from another year ("Wed, May 28, 2025" needs 173px with the calendar button) was clipped. Generic `POST /api/data/metrics`, name lowercased. Below: a KpiStrip whose selected cell drives one 240px LineChart, then a readings table (Date, Value, Note, ⋯ edit/delete). Units are formatted ("$240"). |
| Experiments | Groups: Running, Planned, Concluded. Row: StatusCircle-style glyph plus hypothesis (`text-body font-medium`). Meta in `text-meta text-fg-3` with separate items at 12px gaps: "Validation", "Telegram DMs", "started Oct 5", "day 3". Then "Success if …"; concluded rows add "Result …" and "Learned …". Inline [Start] sets `started_at`. [Conclude…] opens a Dialog asking for the result and learning, and sets `ended_at` and status. Primary [New experiment] (EntityForm). Rows open the edit Dialog. |
| Decisions (renamed from Strategy) | An inline composer: "Record a decision or lesson…", Type ▾, primary [Add] (no modal). Filter Segmented: All, Decisions, Lessons, Context, Commitments. A chronological log of rows: date, type word, content, and a 6px `--fg-2` dot when importance ≥0.8 (Memory's Always, `levelOf`; *erratum, round 2:* was ≥0.7). Click to edit inline. Notes is an editable long-form field below the log. |

*Erratum, last gaps (shelved work everywhere):* a done or archived project's open work is shelved (§5.5), so its Overview's raised block is headed **Left open**, not Up next. It holds the task the project left open, its reasons and its date, with no primary: no [Start 20 min], and no avoidance line offering ten minutes. A focus session already running on it keeps Complete and Stop. With nothing open it reads "Nothing left open." with no [Add task] and no Turn into task, as its row in the Done tab does. Its Open tasks and the Tasks tab's lists are `TaskList startable={false}` (§4.7): Not today, `⋯` and the rest, never Start focus.

**Errors:** not-found renders inside the shell: "Project not found." [Back to Projects].

**Mobile:**
- The top bar shows a back chevron plus "ZamonPrep". Ask and Edit move into `⋯`.
- The properties row wraps.
- Tabs scroll with an edge fade.
- Single column, with Up next at full width and an `lg` Start.

**Feature map:**
- Back link → breadcrumb.
- `✦ Most important this week?` → Ask.
- Tabs, including conditional metrics and experiments → all tabs for all kinds.
- Overview (description, focus, next action, open tasks, + Task, metric tiles, running experiments, progress counts) → Overview.
- Category groups with `+ Add` presets, and Done 15 → Tasks.
- Log reading (name datalist, value, date), chart, empty state → Metrics, adding date, note and edit/delete.
- `✦ Suggest an experiment`, `+ Experiment`, edit and delete → Experiments.
- `+ Decision / lesson`, by-type lists, edit, delete, notes → Decisions.
- TaskEditor defaults → TaskComposer defaults.

**Empty:**
- Overview with no tasks: "No next step. Add the smallest task that moves this forward." [Add task]
- Metrics: "No readings yet. Log the number this project is judged by, such as users or revenue." [Log reading]
- Experiments: "No experiments yet." [New experiment]
- Decisions: "Record key decisions and lessons. The assistant reads them when advising on this project."

### 5.7 `/goals` Goals & habits

**Purpose:** keep the few things that matter visible, show honestly whether time goes to them, and get habits done.
**Template:** List and Inspector. A Habits rail of 320px appears when content width ≥1100px; below that, Habits is a section with `id="habits"`.

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Goals & habits   2 need a next step                                        [Ask ▾]  [New goal ▾  N]        │
├ sub-bar ───────────────────────────────────────────────────────────────────────────────────────────────────┤
│ [ Active 5 | Paused 1 | Done 1 | All 8 ]          (md Segmented; no zero counts)                           │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  Goal                               Priority  Target     Health                 Progress        Activity  │ Habits         [Plus]
  ● Education                                                                                             │ Daily          Thu Oct 8
  Graduate successfully              Critical  —          ○ Stalled, 9 days      ▬▬▬▬▬▬░░  60%   4 open    │ ( ) Read 20 minutes
  ● Career                                                                                                │     3-day streak
  Become an AI engineer              Critical  Jun 2027   ○ Stalled, 9 days      ▬▬░░░░░░  25%   2 open    │     Become an AI engineer
  │└ Ship an inference demo          High      Dec 2026   ● On track, 3 done     ▬▬▬▬░░░░  50%             │     M T W T F S S   (28px cells)
  ● Business                                                                                              │     ■ □ ■ ■ ■ □ ▢
  Build a profitable startup         High      —          ● No next step         ▬░░░░░░░  15%   0 open    │ ( ) Plan tomorrow before bed
                                                          Break into next actions                         │ This week (Mon–Sun)
  ● Health                                                                                                │ [+1] Gym   0 of 3
  Reach fitness goal                           —          ○ Stalled              ▬░░░░░░░  10%   1 open    │     Reach fitness goal
                                                                                                          │ Show archived
```

**Table:**
- Area group rows: `text-ui font-semibold text-fg-2` with an area dot. Areas are ordered by the highest priority of any goal inside them, not hard-coded.
- **Tree:** the recursive, cycle-safe tree has 1px `--line-strong` indent guides at any depth. Each goal renders **exactly once**, under its parent, with an area word when the area differs. The parent picker excludes descendants (this fixes dropped grandchildren, duplicates and cycles).
- **Target:** "Jun 2027" (past dates in `--bad`), with "in 8 months" on hover.
- **Health** (computed):

  | Condition | Health |
  |---|---|
  | open == 0 | No next step (warn), with an inline ghost "Break into next actions" (existing prompt, Assistant panel) |
  | Something done in the last 7 days | "On track, N done" (good; every On track carries its count) |
  | Work done before that, however new the goal | "Stalled, N days" (hollow ring), N the days since it was done |
  | Nothing done yet, goal older than 7 days | "Stalled" (hollow ring), detail "No task done yet." |
  | Nothing done yet, goal of 7 days or less | "New, nothing done yet" (hollow ring; never "On track") |

  *Erratum, round 3:* first match wins, in this order, and the 7-day grace applies only to a goal with nothing done: a goal created today over a project last worked on 30 days ago is "Stalled, 30 days", and Today's Worth a look names it with the same count (`neglectedGoals` applies the grace only while nothing is done). The bare "On track" is gone.

  Goal rows carry no ProgressPie: the bar and % say it. A health goal counts a logged workout as progress, here, in the goal Inspector, on Today (`neglectedGoals`) and in Review's alignment (workout minutes go to the active health goal that ranks first). One rule in `lib/health.ts`: `countsWorkouts` (area health) and `workoutInstant` (a workout counts at local noon that day, never later than now; one dated after today is a plan, not progress).

  It uses `snapshot.neglected` plus a task roll-up through `goalOf`. *Erratum, Oct 2026 audit:* the roll-up runs through sub-goals too (`goalStats` in `goals/_components/goals.ts`): a goal's open count, "No next step" and Activity include the open tasks of its active sub-goals at any depth, and its done work includes theirs. So a parent whose next step lives in a sub-goal reads On track, its Inspector says "Next step is in “Squat 100 kg”." and lists those tasks under the sub-goal's name, and "Break into next actions" (a paid ask) leads only when nothing is open in the goal or under it. Today's `neglectedGoals` rolls up the same way (a task done under any sub-goal, or a workout when any goal below is a health goal, moves the parent), so Worth a look never calls a parent neglected that Goals reads On track. *Erratum, Oct 2026 audit (firstrun-2):* `goalOf` is the ranking's rule (`lib/alignment` `taskAlignment`): the task's goal, else its project's, else its course's project's, else for course work the one active education goal. Goals and the goal Inspector load courses for it, and `latest_done=goal` partitions by the same goal, so course work and prep steps count toward "Keep an A- average" here as on Today. *Erratum, final pass (performance):* `neglectedGoals` gives each done task that one goal too (it had also credited a task's project's goal when the task had its own), so its last done day is Goals' `lastDoneAt` exactly; it groups the done tasks by goal in one pass and walks the tree in code, rather than re-reading every done task once per goal on each snapshot.
- **Progress:** a 4px neutral bar plus a tabular %. Hover or focus reveals 24px `−` / `+` buttons (`aria-label="Increase Become an AI engineer progress"`); ←/→ also step by 5. Updates are **optimistic and functional** (latest value + 5), which fixes the race.
- **Activity:** "4 open", "1 project", "3 done" (pluralized).
- Row click opens `?panel=goal:id`.

**Goal Inspector:**
- Title in `text-title`.
- Properties: area, priority, target, status.
- "Why it matters" (description, editable).
- Progress slider (step 5).
- A health explanation: "Last task done 9 days ago." (the one wording on Goals, Projects and Today)
- Sub-goals.
- Linked projects (links).
- Supporting habits.
- Open tasks (TaskRows).
- [Break into next actions].
- Delete (deferred Undo).

**Habits:**
- Daily and This week (Mon–Sun) groups.
- Each row: a 20px circle toggle (32px hit), done styling as an inverted check with a 120ms fill; name in `text-body`; subline in `text-meta text-fg-3` ("3-day streak", or "2-week streak" for weekly; hidden at 0) and "1 of 3 this week"; the goal it supports.
- **HeatGrid:**
  - Phase 1 shows 7 days. Phase 3 shows 13 weeks × 7 on desktop. Cells are 28px (`size="lg"`) on desktop. *Erratum, round 2:* on phones the 7-day grid fills the row (`HeatGrid fill`, about 41px cells), as Fitness's grid does (§5.10, law 10).
  - The grid is one tab stop (roving tabindex, §4.15), and its cells are toggles (`aria-pressed`).
  - Empty cells are visible. Day initials sit above. Today is outlined.
  - **Cells are buttons that backfill** via `POST /api/habits {habit_id, date, done}`. *Erratum, round 3:* toggles and backfills here, in the goal Inspector and on Today go through one `setHabitDay`, with a toast and Undo (§5.1). *Erratum, final audit Oct 10 (two doors, one session):* a **training** habit (`HabitStatus.training`: one a logged workout checks off, `repo.workoutHabits`, a habit of an active health goal named for training, or its only habit) is a session Fitness doesn't know of yet. Marking it done toasts "Marked “Gym” done" with the detail "Also log the workout?" and **[Undo] [Log workout]**; Log workout opens Fitness's form dated the day ticked (`/fitness?new=workout&date=…`, `habitToast`). Unmarking, or any other habit, keeps Undo alone. A training habit ticked today also answers the workout gap (§5.10).
  - Weekly habits show the Mon–Sun week, matching their count, with a [+1] action.
- The habit name opens the EntityForm (weekly "Target per week" appears only for the weekly cadence).
- "Show archived" lists archived habits via `/api/data/habits?active=0`, with Restore.

**Mobile:**
- Goal rows have two lines (title in `text-touch`; "Critical, Jun 2027, Stalled") plus a full-width 4px bar.
- Area labels are sticky. Status tabs scroll.
- The Habits section follows the goals with 44px rows and a 7-day grid that fills the row (`HeatGrid fill`). **No pills.**

**Feature map:**
- `✦ Am I aligned?` → Ask ▾ "Check goal alignment".
- `+ Goal`, edit, delete, parent, status → New goal, Inspector.
- ±5 stepper → hover stepper plus slider.
- Area grouping, sub-goals, inactive dimming → groups, tree, status tabs.
- Meta (target, open, done this week, projects) → columns.
- `✦ Break into next actions` → Health cell plus Inspector.
- `+ Habit`, toggle, edit, streak, last-7 → New goal ▾ "New habit", rail.
- The `#habits` anchor is kept.

**Empty:**
- Goals: "No goals yet. Add the outcomes you're working toward. Tasks linked to them rank higher in Up next." [New goal N]
- Habits: "Small things you want to do daily or weekly." [New habit]

### 5.8 `/learning` Learning

**Purpose:** make sure learning turns into building.
**Template:** Board.
**Data:** `/api/learning`.

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Learning   1 active build   4 skills   2 resources                         [Ask ▾]  [New resource ▾  N]   │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  Last 14 days
  Building  0 min, 0 tasks   ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬░░░░░░░░░░░░░░░░░░░░░░   Consuming  0 min, 0 resources
  No learning activity in the last 14 days.
  (variant, text-warn: "3 h 20 min logged, nothing shipped. Build something small with it next session.")

  AI Engineering                                         Focus: LLM inference            0 of 2 tasks done
  ( ) Set up vLLM locally                                                         1h    High energy
      [Play Start 1 h  F] [Not today  T]
  (┊) Build inference endpoint on vLLM   1h 30m    [Lock] Waiting on "Set up vLLM locally"
  Paused build projects  1

  Skills  4                         By gap ▾  │ Library   [ Active 1 | Queue 1 | Done | Dropped ]
  AI engineering                              │ Docs   vLLM documentation, Quickstart
   LLM inference (vLLM)  ▰▱▱▱▫  1 → 4         │        docs.vllm.ai    LLM inference    Open  Done  ⋯
   Quantization          ▱▱▱▫▫  0 → 3         │ Book   The Mom Test
   Docker                ▰▰▱▱▫  2 → 4         │        Customer interviews               Start  ⋯
  Startups                                    │ [Plus] Add resource
   Customer interviews   ▰▱▱▫▫  1 → 3         │
  [Plus] Add skill                            │
```

**Balance:**
- One 8px ratio bar: building in `--fg-2`, consuming in `--line-strong`.
- A verdict sentence only for the quiet variant (no learning activity) and the warning variant (`--warn` text, never an amber box); a healthy balance needs no words.
- **Data fix (Phase 2, server):** focus minutes on build tasks count as building. Consuming is `time_logged` without a `task_id` plus resource activity, including resources with no project.

**Build block** (one per active learning project):
- The project name links to the workspace.
- Focus is shown on the right.
- The first unblocked open task is a full-width row; its **visible** [Start 1 h] (or "Start focus" without an estimate) and [Not today] buttons sit on their own line under it.
- The other tasks are comfortable TaskRows with `onEdit` wired.
- Blocked state is computed client-side from `depends_on`.
- No "Trains" line: the skills a build trains live in Skills.
- Paused learning projects collapse into "Paused build projects N" (hidden at 0).

**Skills:**
- Grouped by area and sorted by gap (`By gap ▾` / Name). The pips' "1 → 4" already says the gap: no "+3" column.
- Hover or focus reveals `−` / `+` (clamped 0–5, optimistic).
- Row click opens the edit Dialog (Delete is inside it).

**Library:**
- Status Segmented tabs replace the native select.
- Rows: the kind as a word (`text-meta text-fg-3`, 48px column), the title in `text-body font-medium`, line 2 with domain, skill and project as separate items at 12px gaps.
- Verbs: Start, Done (logs `resource_done`), Drop, Back to queue. Open is an `ExternalLink` link. `⋯` holds Edit and Delete.
- Notes and takeaways appear on expand.

**Layout:** 5/12 + 7/12, top-aligned (no equal-height boxes).

**Mobile:**
- The balance bar is full width with labels stacked.
- The build task has full-width 44px Start and Not today buttons.
- Skills come before Library.
- Library tabs scroll, and row actions open a sheet.
- This fixes the 435px overflow: every row gets `min-w-0`.

**Feature map:**
- `✦ Turn learning into a project` → Ask ▾ "Turn learning into a build".
- `+ Resource` and `+ Skill` → the primary SplitButton "New resource" (N), whose menu holds New skill and New learning project.
- The balance panel and its warning → bar plus sentence.
- Project link, focus, next action, tasks done/total, skill chips, up to 5 TaskRows → build block.
- Skills edit and level bar → LevelPips plus hover stepper.
- Resources edit, Open, and the inline status select → Library rows and tabs.

**Empty:**
- "No learning project yet. Turn a course or tutorial into something you build, and its tasks show here." [Turn learning into a build] [New learning project]
- Library: "No resources yet. Add the docs, books and courses you're working through."

### 5.9 `/content` Content

**Purpose:** keep the content machine moving, hit publish dates, capture ideas fast, and learn what performs.
**Template:** Canvas (Board view). The Published view uses List width.

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Content   1 published   1,240 views                                          [Ask ▾]  [New idea  N]        │
├ sub-bar ───────────────────────────────────────────────────────────────────────────────────────────────────┤
│ [ Board | Schedule | Published ]                                       Platform ▾   Project ▾               │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  Next to publish: 3 things I learned building an edtech startup, Tue Oct 13. Still in Script, with Film and Edit to go.
                                                                           (text-ui; --warn when behind for days left)
  [StagePie] Idea 2   [StagePie] Script 1   [StagePie] Film 0   [StagePie] Edit 0   [StagePie] Scheduled 0 │ Recently published
  ┌────────────────┐  ┌────────────────┐  ┊ Drop here ┊                                               │ Why I stopped watching
  │ Study system   │  │ 3 things I     │  (64px dashed placeholder; never full-height slabs)          │ tutorials
  │ for exam week  │  │ learned build… │                                                              │ 1,240 views, Sep 26
  │ This is how I  │  │ Nobody tells   │                                                              │ All published
  │ study for 3…   │  │ you students…  │                                                              │
  │ TikTok         │  │ YouTube Oct 13 │                                                              │
  └────────────────┘  └────────────────┘                                                              │
  [Plus] New idea
```

**Board:**
- Five working columns: Idea, Script, Film, Edit, Scheduled. Each is flex with a 240px minimum and scrolls horizontally if needed. *Erratum, round 3:* the column scroller carries 4px of padding cancelled by `-m-1` (`pb-3` for the 8px scrollbar room), so the headers' [Plus] and the cards' focus rings are never clipped and the board doesn't move.
- **Published is not a column.** It is a 240px "Recently published" rail (the last 3, with views and date) plus "All published".
- Display names map to the existing statuses (`idea`, `scripting`, `filming`, `editing`, `scheduled`, `published`).
- Column header: StagePie, name in `text-ui font-semibold`, count in `text-meta text-fg-3`, and a [Plus] on hover.

**Card** (the allowed raised exception):
- `rounded-lg bg-raised ring-1 ring-line p-3`.
- Title in `text-body font-medium` (3 lines max).
- Hook in `text-ui text-fg-3` (2 lines, no forced quotes).
- Footer in `text-meta text-fg-3`: the platform as a word ("YouTube", "TikTok") plus the date.
- **Stage-aware risk:** when days left < remaining stages × 1.5, the date is `--warn`; past the date, `--bad`.
- A `⋯` overlay (solid, reserves no space) appears on hover or focus and is always visible on touch: Move to ›, Develop hook and script (or Repurpose when published), Open, Delete.

**Moving cards:**
- Drag and drop.
- `[` / `]` with live-region announcements.
- Move to ›, on touch.
- Optimistic `PATCH status`.

**Quick add:** an inline "New idea" at the bottom of Idea. Enter creates; Tab moves to the hook.

**Card detail** (`?panel=content:id`):
- Editable title.
- A clickable stage stepper.
- Platform, Publish date and Project properties.
- Hook.
- Script: a Textarea in `text-reading`; [Expand] opens a 720px Dialog for writing.
- Notes. Linked tasks.
- URL, views, likes and comments appear only from Scheduled onward.
- The assistant action sits in the header; its output streams in the Assistant panel.

**Views:**
- **Schedule:** a month grid by `publish_date` with StagePies.
- **Published:** a KpiStrip (Published this month, Total views, Best performer), then a table: Title, Platform, Published, Views, Likes, Comments, Engagement % (tabular, `—` for null), and ⋯ (Repurpose, Open).

**Mobile:**
- A stage switcher: a scrollable Segmented control with counts, showing one stage list at a time.
- The "Next to publish" line.
- Rows: title, hook, platform.
- `⋯` opens an action sheet; detail opens as a full sheet.

**Feature map:**
- `✦ Ideas` and `✦ Plan this week` → Ask ▾ "Suggest ideas", "Plan this week".
- `+ Item` → New idea plus inline add.
- Platform filter → kept (plus a Project filter).
- Summary line → readouts plus the Published KPIs.
- Six columns with counts → five columns plus the rail.
- Card click edit and delete → Inspector, plus a deferred delete.
- ← / → moves → drag, keys, Move to.
- `✦ Hook & script` / `✦ Repurpose` → card `⋯` plus the Inspector header.
- Date chip urgency → stage-aware risk.

**Empty:** "Capture ideas as they come. Move them to Script when you're ready to commit." [New idea N] [Suggest ideas]

### 5.10 `/fitness` Fitness

**Purpose:** keep training consistent, see whether the body is moving the right way, log in seconds (often on a phone at the gym), and get one honest next step.
**Template:** Board.
**Data:** `/api/fitness` plus `/api/data/workouts`, `/api/data/body_metrics` and `/api/data/nutrition_logs` for full lists. The 12-week grid and the EMA are computed on the client. *Erratum, round 4:* `/api/fitness` (`FitnessSummary`) carries `workoutToday`, today's workout check run on the server (`lib/fitness.ts` `workoutOnToday`, the one the fitness nudge uses), so the status sentence needs no `/api/dashboard` snapshot for it.

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Fitness                                                                       [Ask ▾]  [Log workout ▾  N]  │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  6 days since your last session (Upper body, Fri Oct 2).   Find a slot
  Last 12 weeks                                                     avg 2.3 sessions a week
   M ▢ ■ ▢ ▢ ■ ▢ ▢ ▢ ▢ ■ ▢ ▢          7 × 12 HeatGrid, 14px cells, neutral ink by minutes, today outlined,
   T ■ ▢ ▢ ■ ▢ ▢ ▢ ■ ▢ ▢ ▢ ·          hover or focus shows the session title
  ────────────────────────────────────────────────────────────────────────────────────────────────────────
  Training                   │ Body weight                     │ Nutrition, last 7 days
  1 session   55 min         │ 73.3 kg   −0.2 kg a week        │ 108 g protein a day   2,225 kcal a day
  this week                  │ −0.9 kg in 30 days              │ 2 of 7 days logged
  (0 this week: last week's volume, "last week")
  ────────────────────────────────────────────────────────────────────────────────────────────────────────
  Sessions                                     │ Weight                        [ 30 days | 90 days | All ]
  Sep 29 – Oct 5   1 session, 55 min           │  74 ┤ ·                     raw weigh-ins as 3px dots at 40%,
   Fri Oct 2   Upper body                  55m │  73 ┤    ·────╮             1.5px 7-day EMA line, date x-axis,
               Strength   Moderate             │     ┤         ╰───·         240px
               Bench 3×8 @ 60kg, Rows 3×10,    │ Measurements                                  Weigh-in
               Pull-ups 3×6                    │  Date      Weight, kg
  Sep 22 – 28   1 session, 32 min              │  Oct 7     73.3                                 (rows edit/delete)
   Mon Sep 28  5k run                      32m │            Waist 81 cm, body fat 18%            (tape: a second line)
                                               │ Nutrition                                     Log meals
               Cardio   Moderate               │       Mon  Tue   Wed   Thu  Fri  Sat  Sun
  Show older sessions                          │ kcal   —   2100  2350   —    —    —    —      (empty cells clickable)
                                               │ g      —     95   120   —    —    —    —
```

**Status sentence:** `text-ui text-fg-2`, neutral, with no banner and no "No guilt" copy. "Find a slot" (ghost, the existing prompt; *erratum, round 2:* was "Find a 45-min slot", now the same words as Today's Worth a look and the Inbox) appears when the gap is ≥5 days and today holds no workout yet (`lib/workout.ts` `workoutPlannedToday`, §5.1). *Erratum, final audit Oct 10:* a training habit ticked today (Gym, §5.7) holds a workout too, logged as a session or not, so neither this action, Today's Worth a look nor the gap nudge asks for a slot beside a ticked Gym (`WorkoutDay.habits`; the server's `workoutOnToday` reads `habitStatuses`).

*Erratum, final audit Oct 10 (the day rolls over at night):* Fitness's today is the habit day (`fitnessDay`, lib/day `dayKey` with the profile's hours from `/api/profile`), so until the rollover (04:00) a late session is the evening's: Log workout, Weigh-in and Log meals open dated that day, and the grid, the week and the status sentence count from it. A workout given no day at all (the assistant's `log_workout`, `createEntity`) is dated the habit day too, so a 01:30 session checks off the Gym that Goals shows for that evening, never the next day's. *Confirmation pass:* so is a weigh-in or a meal log given no day (the assistant's `log_body_metrics` and `log_nutrition`, `createEntity` for `body_metrics` and `nutrition_logs`), and the server's `fitnessSummary` (`/api/fitness`, the assistant's `get_fitness_summary`, Today's fitness line) counts from the habit day, as the page does: days since the last session, the rolling 7 days, the 30-day weight change and the nutrition week. A 01:30 snack the assistant logs lands in the "Nutrition, last 7 days" card at once, not at 04:00. `?new=workout&date=YYYY-MM-DD` opens the form on that day (a day up to today; `NewParam` drops `date` with `new`).

**Consistency:** Mon–Sun weeks everywhere, labeled. The HeatGrid uses the neutral ink ramp (the moss ramp is rejected).

**Header:** no readouts; the Training column says the week's numbers.

**Stat columns:** `text-stat` values with `--fg-3` units and honest denominators ("2 of 7 days logged"). When this week has no session yet, Training shows last week's volume, labelled "last week", instead of zeros.

**Sessions:**
- Grouped by week with totals.
- A 88px date column, title in `text-body font-medium`, kind and intensity as separate `text-meta text-fg-3` items, exercises split on commas into one `text-ui text-fg-2` line, and the duration right-aligned and tabular.
- Notes show on expand. A row click opens the edit Dialog.

**Weight:** the range is `[ 30 days | 90 days | All ]`.

**Measurements:** now shown and editable (they were write-only before). Columns "Date" and "Weight, kg"; tape measurements, when there are any, sit on a second line. The "Weigh-in" and "Log meals" links beside the section headers carry no icons.

**Nutrition:** a week table with empty days visible and clickable to log. A water row appears when present.

**Mobile:**
- Order: the status sentence, then one 44px primary, "Log" (a sheet: Workout, Weigh-in, Meals), then the 6-week grid, which fills the width (`HeatGrid fill`), stacked stat rows, and a Segmented control for Sessions | Body | Nutrition.
- A logged workout also checks off the Gym habit for its day, and offers to complete the planned gym task (§4.20).

**Feature map:**
- `+ Workout`, `+ Body`, `+ Nutrition` → Log workout ▾ (Weigh-in, Log meals).
- Workout and nutrition edit/delete → kept. Body edit and delete → added.
- `✦ Plan my training week` → Ask ▾. The result streams in the Assistant panel and collapses to "Added 3 sessions to your calendar."
- Find a slot (≥5 days) → status sentence action.
- Days-since tone → the sentence, plus Worth a look on Today.
- Weight chart tooltip → rebuilt chart.
- The natural-language empty hint → kept.

**Empty:** "Log your first session, or tell the assistant "did 40 min upper body" and it files it." [Log workout N]

### 5.11 `/ai` Assistant

**Purpose:** talk to a chief of staff. Ask for a decision or say what changed, trust what it did, and approve what is high-impact. `/ai` is the full view of the same thread as `?panel=assistant`.
**Template:** Document 720. The shell grid is three rows: header bar (48px), thread (the only scroller, bottom-anchored with `overflow-anchor`, plus a "Latest" pill when scrolled up), and a composer dock. Composer and thread share the 720px Document column; replies keep a 34em measure inside it (Markdown).
**First fix:** `ai/page.tsx:34` must use a block-bodied effect. It currently returns `scrollIntoView`'s Promise and crashes the route.

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Assistant   Claude Sonnet 5.5                                                             [Context ▾] [⋯]  │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
            ┌ 2 changes need your approval ─────────────────────────────────────── Hide ┐   sticky, only if pending
            │ [Trash] Delete task "Learn Rust"                  [Keep it] [Delete task] │
            │ [Archive] Archive project "Side project"   [Keep it] [Archive project]    │
            └───────────────────────────────────────────────────────────────────────────┘
                                   Today                                                  text-meta fg-3 divider
            [CalendarClock] Morning plan, ran automatically at 07:00             Open Today
            Top priority: CSC 373 PS2. Read all problems and attempt Q1 (60 min).
            [Check] Saved today's plan    [Check] Added 3 tasks [ChevronRight]
                                                   ┌──────────────────────────────────┐
                                                   │ Clean up: delete the old Rust…   │  user turn: bg-selected,
                                                   └──────────────────────────────────┘  rounded-xl, max 80%
            [ChevronRight] Checked tasks and projects. 4 changes. 6s
            Done what I could. Two changes need your approval.                (text-reading, max 68ch)
            [Check]        Logged 45 min reading
            [CircleDashed] Delete task "Learn Rust" needs your approval       See changes
            [CircleX]      Couldn't update a project: it wasn't found       Open Projects
            ┌───────────────────────────────────────────────────────────────────────────┐
            │ Ask, decide, or tell it what changed                                      │  autosize 44 → 200px
            │                                                                           │
            │ [ What next ] [ Plan my day ] [ Review today ] [ Weekly review ]   ⌘↵ (↑) │  ↑ = ArrowUp send → Stop
            └───────────────────────────────────────────────────────────────────────────┘
```

**Turns:**
- Assistant prose has no bubble and no avatar: `text-reading`, max 68ch.
- A hover row under each answer offers Copy (14px, `--fg-3`). *Erratum, round 4:* on touch nothing hovers, so the row is always shown and labeled, a ghost "Copy reply" with its icon, never a bare glyph under the receipts; the hover icon is named "Copy reply" too.
- User turns are right-aligned, `bg-selected rounded-xl px-3.5 py-2.5 text-reading`, max 80%, with the time on hover. Never accent.
- **System turns** (scheduler, quick capture, page buttons) render as event rows: an icon, "Morning plan, ran automatically at 07:00", and a link.
  - Phase 1 detects the `⏱ (automatic) ` prefix and strips it.
  - Phase 2 uses the `origin` column.
  - Fake user bubbles are never shown.
- Day dividers appear when turns are more than 30 minutes apart.
- "Earlier messages" appears at the top when history hits the 100-message cap.

**Composer:**
- `rounded-xl bg-field ring-1 ring-inset ring-edge`, `text-reading` (`text-input-touch` on mobile). *Erratum, round 4:* the accent ring replaces the edge ring only when focus arrives by keyboard (Tab, ⌘J, a key on an ask): a text field matches `:focus-visible` on any focus, so the focus `/ai` gives the composer on arrival, or a click into it, shows no ring (`lastInput()`, `ui/utils`).
- *Erratum, confirmation pass 4 (audit Oct 10):* a focus request (`/ai` or `/welcome` arriving on a desktop, ⌘J, a starter) waits, unclaimed, until `/api/shell` has said whether there is a key (`useAssistantKeyKnown`, `focusAction`). The field still renders before then, so the composer never flashes the offline line. Focusing it that early, though, let it turn into the offline line under the cursor: focus dropped to the body with the browser's Tab starting point still in the composer, and with no key the first Tab skipped "Skip to content" and the sidebar for the line's Settings link. Once the answer is in, the request is claimed whether or not there is a field. One that waited leaves focus wherever the person has moved it since (a Tab while a slow shell loads).
- ↵ sends, ⇧↵ adds a newline, `isComposing` is respected, and ↑ in an empty composer edits the last message. On mobile, Return inserts a newline and the button sends.
- **It stays editable while streaming.** Send becomes Stop.
- Mode chips are small secondary buttons mapped to the server modes `next`, `plan`, `review` and `weekly`. They are actions, not tags. *Erratum, round 3:* their scroller carries 4px of padding cancelled by `-m-1` (`max-md:pr-3` for the 8px end room), so a chip's focus ring is never clipped and the row doesn't move.

**Announcements** (*erratum, round 3*; WCAG 4.1.3): focus stays in the composer, so a reply would arrive silently. The thread holds one persistent sr-only `role="status"` line, rendered in every state (loading, error, the thread) so it is never re-created. It speaks the newest live run once per transition, never per streamed word: "Working on it." while it runs; "Replied: {its first sentence, markdown stripped}." plus "2 changes need your approval." and the failed receipt's own text (or "N changes didn't go through.") when it is done; the error row's words plus its detail on error; "Stopped." Stored turns are never announced. While `/ai` is on screen its thread speaks for the Assistant panel too (`humanize.ts` `runAnnouncement`, `firstSentence`).

**Empty:**
- Left-aligned: "Here's what's on your plate", followed by 3–4 contextual starters from `/api/dashboard`.
- Each starter is a full-width 52px row with an icon, a label line and a muted second line. Clicking one fills the composer.
- Examples: "PS2 is due Friday" / "Plan the first session"; "You've deferred startup validation 4 times" / "Make it 10 minutes"; "47 min until CSC 263" / "What should I do?".
- *Erratum, round 6 (audit Oct 10, law 5):* beside Today (the panel docked, pushed or over its edge; not a phone sheet, which covers the page) the empty thread is only the one line, "Ask for a decision, or say what changed.": every starter is a fact Today already lays out, the Now task and its deferrals, the fit line, Up next and Coming up. On every other page the starters show as above.

**Errors:** an inline row, "Couldn't reach the assistant.  Retry", which keeps any partial text.

**No key:** the composer is disabled with one row: "The assistant isn't connected. Add your API key in Settings."

**Clear history:** `⋯` → Confirm Dialog (§4.11): "Clear 142 messages? Memories are kept."

**Mobile:**
- Full screen at `100dvh`.
- The approval tray collapses to "2 changes need your approval  See changes", which opens a sheet.
- The composer is sticky above the keyboard with the safe-area inset.
- Mode chips scroll horizontally.

**Feature map:**
- History, send, Enter / ⇧Enter, suggestions (now contextual), optimistic streaming, receipts (ok, pending, failed), errors, `refreshAll`, auto-scroll (fixed), Clear chat → kept.
- PendingActions → tray.
- Markdown → extended (§4.19).
- ApiKeyBanner → offline state.

### 5.12 `/analytics` Review

**Purpose:** a weekly mirror. Did time go to what matters, what is going wrong, and what is one change for next week?
**Template:** Board.
**Data:** `/api/analytics?days=N` and `?days=2N` for previous-period deltas (Phase 1, client subtraction; the API clamps to 7..365).

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Review   Sep 8 – Oct 8   compared with Aug 9 – Sep 7               [ 7 days | 30 days | 90 days ]  [Ask ▾] │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  Worth a look                                                                          last 14 days
  [RotateCw] "Start startup validation: list 5 potential customers" deferred 4×
             20 min estimate, added Sep 29.                                  [Start 10 min] [Open]

  Time against what matters                     18h 24m tracked   3h 12m not linked to a goal   Fix
                                   actual          target       hours   share   vs target
  Become an AI engineer            ████████░░░░░░│░░░░░          4h 6m    22%      −4 pts
  Graduate successfully            █████████████████████│       7h 54m    43%     +17 pts
  Build a profitable startup       ██░░░░░░░░░░░░│                 54m     5%     −16 pts   Biggest gap
  Reach fitness goal               ███░░░░░│                    1h 30m     8%      −8 pts

  Output                                                                                   vs previous 30 days
  Tracked  18h 24m  ↗ +12%  │ Done  23  ↗ +4  │ Added  31  │ Deferred  6  ↘ −2  │ Focus  9 sessions, 6h 30m, 78% finished
  Tasks take 1.4× your estimate (12 tasks). Pad estimates or split tasks.

  Tasks done each week, last 8 weeks                   │ Time by project
  (columns: done per week, one series, the current     │  ● ZamonPrep        ▬▬▬▬▬▬▬▬▬▬  9h 12m
   week at 40% "so far"; no overlay line; 240px)        │  ● AI Engineering   ▬▬▬▬▬       4h 6m
  Show table                                            │  ● University       ▬▬▬         2h 36m
  When you work, 00–23                  peak 22:00      │  ● Fitness          ▬▬          1h 30m

  Reviews                                       Weekly, Sundays at 18:00        [Run weekly review]
   Mon Oct 6   Weekly   You spent 43% on university while the startup got 5%…                    [ChevronRight]
   Sun Oct 5   Daily    3 of 5 planned tasks done; deep work slipped to the evening…              [ChevronRight]
```

(The `│` in the Output row stands for the KpiStrip's 1px vertical rules, and the arrows stand for `ArrowUpRight` / `ArrowDownRight` icons.)

**Sections:**
- Every section names its window. Range is in the URL (`?range=30`). On a range change, the old data dims to 60% with a 14px spinner in the header.
- **Worth a look** uses the same SignalRow as Today, with the same actions (`signalActions`, §4.19). A task signal's detail is the task's facts ("20 min estimate, added Sep 29."); a pattern across tasks carries its nudge. Durations here and everywhere on Review go through `fmtDuration` ("18h 24m"), never decimal hours.
- **Time against what matters:** BulletBars. The label column is 240px and wraps instead of truncating. Columns: hours, share, delta. The methodology lives in an `Info` popover. Rows drill down to `/tasks?q=` filtered by the goal. "Fix" opens Tasks filtered to unlinked work. "Biggest gap" is shown only when the gap is ≥10 pts **and** tracked time > 0. *Erratum, round 3:* workout minutes count toward the active health goal that ranks first (`lib/analytics.ts`, the goal Goals and Today credit with workouts), so fitness time is never "not linked to a goal" while such a goal exists; workouts carrying their own goal id is still Phase 2. *Erratum, Oct 2026 audit:* one row per top-level active goal (`alignmentRows`): a sub-goal takes no target share of its own, and its minutes count in its parent's row, so breaking a goal down never makes it look under-served. *Erratum, Oct 2026 audit (firstrun-2):* a task's minutes reach a goal the way ranking reads it (`taskAlignment`): through its course's project, or for course work the one active education goal, so prep steps and "#CCT203" captures are not "not linked to a goal".
- **Output:** a KpiStrip with meaningful deltas, plus the estimate-accuracy sentence with n. *Erratum, Oct 2026 audit:* the sentence needs at least 3 finished tasks with both an estimate and tracked time (`ESTIMATE_MIN_TASKS`), and a ratio under 0.1 reads "under a tenth of your estimate", never "0×".
- **Tasks done each week:** a ColumnChart with one series and no overlay line. "Show table" toggles an 8-row table with the weeks as "Sep 28 – Oct 4" (`weekRange`, which the chart's tooltip and hidden table share through `fmtBucket`).
- **Time by project:** a BarList with area colors. Rows link to the project.
- **When you work:** all 24 hours (the 00–05 drop is fixed). The peak is computed over the drawn hours. Phase 3 switches the source to focus-session start hours.
- **Reviews:** a one-line preview per review. Clicking opens `?panel=review:id` (reading view). "Run weekly review" (secondary) streams into the Assistant panel; the new review then appears in the list.

**Zero-data state** (tracked = 0 and done = 0): sections 2–4 are replaced by "Not enough activity yet. Review fills in as you finish tasks, run focus sessions and log time." [Start focus] [Tasks]. Review **never** claims a gap from zero data.

**Mobile:**
- The range control is a full-width 44px Segmented control.
- Goals become two-line rows.
- Output becomes a 2-column definition list.
- Charts are full width with ≥11px labels.
- Reviews open as sheets.

**Feature map:**
- Range toggle → Segmented.
- `✦ What's wrong?` → Ask ▾ "Assess last 30 days" (range-aware prompt).
- Run weekly review now → "Run weekly review".
- Reviews accordion → reading panel.
- Signals → Worth a look (now with actions).
- Alignment, biggest gap, unlinked note → BulletBars plus Fix.
- Time by project, weekly chart and table, hour chart and peak, estimate ratio, focus stats → kept and rebuilt.

### 5.13 `/memory` Memory

**Purpose:** audit and correct what the assistant believes.
**Template:** Document 720 plus Inspector.
**Data:** memories, courses, projects.

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Memory   14 memories   3 always considered                                    [Search /]  [Add memory  N]  │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  Type: All ▾    Sort: Most important ▾
  You  3
   Preference   Best deep work in the morning; prefers 45–90 min sessions     ● Always    You, Oct 8       ⋯
   Pattern      Postpones startup validation; drifts into passive learning    ● Always    You, Oct 8       ⋯
  ZamonPrep  1
   Decision     AI engineering over new startup ideas this semester           ● Always    You, Oct 8       ⋯
  CSC 373   Course removed   Re-link   Forget all 9                                                        9
   Commitment   Midterm Wed Oct 28, 15:00–16:50, EX 100, one aid sheet        ◐ Often     Syllabus, Oct 8  ⋯
   Fact         Generative AI not permitted on problem sets                   ◐ Often     Syllabus, Oct 8  ⋯
   Show 7 more
```

**Row grid:** `grid-cols-[104px_minmax(0,1fr)_88px_132px_32px]`. There is one left edge, which fixes the ragged layout.

| Column | Content |
|---|---|
| Type | A word in `text-ui text-fg-3` (no chip) |
| Content | `text-body`, 2-line clamp |
| Weight | Dot plus "Always" for the memories read on every turn (`alwaysIds`, lib/memory-rules: about you, not a course, importance ≥0.8 or type preference, the 10 most important), "Useful" (≥0.5, and a course fact or one past the 10 at ≥0.8), or "Minor". The header readout counts the Always rows. |
| Meta | Right-aligned `text-meta text-fg-3`: source word plus the relative `last_confirmed` |
| ⋯ | Edit, **Still true** (PATCH `last_confirmed` = now), Forget (deferred Undo) |

- Rows are `<button>` elements.
- Groups: You (no course or project), each project, each course. Orphaned references show "Course removed" with [Re-link] and [Forget all N].
- The Type menu lists only non-empty types, with counts. Search is client-side.
- *Erratum, audit Oct 10 (second person):* memory text shown read-only is in the second person (`memoryText`, `lib/voice` `secondPerson`), so a row saved as "User does their best deep work in the morning" reads "You do your best deep work in the morning": Memory's rows, its search and toasts, a project's Decisions and Overview, and Setup's What it knows. Text it isn't sure about stays as written. The Inspector's Content field keeps the stored words, Decisions' inline edit saves only when the person changes the text, and the assistant writes new memories in the second person. *Erratum, final re-verification:* the editable fields read the same way, so one memory never says "You prefer…" in the list and "User prefers…" when opened: the memory Inspector's Content field and Settings › About you (and Setup's Profile line) show the text through `secondPerson`, and, like Decisions, save only an edit the person makes, never the rewrite on its own.

**Memory Inspector:**
- Content (Textarea, `text-reading`).
- Type (human labels).
- Weight Segmented: Minor / Useful / Always considered = 0.3 / 0.6 / 0.9. A course memory offers Minor / Useful only, with the hint "Read when its course, a day it mentions or its topic comes up, not on every turn."; an Always memory past the 10 says why it is not on every turn.
- Linked to: a course or project Combobox.
- Read-only: "Added Oct 8. Confirmed Oct 8. From the syllabus."
- Forget. Autosave on blur.

**Mobile:** single column. Each row is a type-and-meta line above the content. Search expands from an icon. The Inspector is a sheet.

**Feature map:**
- Type filter chips with counts → Type ▾.
- Edit modal → Inspector.
- Delete confirm → deferred Forget.
- `+ Memory` → Add memory (EntityForm Dialog: type, importance, content; defaults preference / Useful (0.6) / source user, as Record decision does; *erratum, round 2:* was 0.7).
- Course labels → groups, now including projects.
- Importance and source → Weight and Meta.

**Empty:**
- "Nothing remembered yet. The assistant saves preferences, decisions and lessons as you talk. You can add one too." [Add memory N]
- Filtered: "No lessons yet. Lessons are saved when you reflect on something that went wrong."

### 5.14 `/settings` Settings

**Purpose:** tell the OS who you are and how your days run, choose what the assistant does on its own, and trust that it saved.
**Template:** Document 720.
**Every control autosaves** on change or blur, shows an inline `Check` "Saved" (1.5s), and shows inline errors. The explicit Save button is removed.

```
┌ header ────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Settings                                                                                                   │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  Profile
   Name                 The assistant calls you by this name.                    [ Najmiddin                 ]
   About you            What you study, build and aim for. The assistant reads this every time.
   [ University CS student. Wants to become an AI engineer…                                                 ]
  ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  Your day
   Working hours        Inbox suggestions and the morning plan stay inside these hours.   [09:00] to [22:00]
   New day starts       Until then the night still counts as the day before, for habits, workouts and Today.   [04:00]
   Deep work            When you do your hardest work               [ Morning | Afternoon | Evening ]
   Focus session        Default timer length                        [ 25 | 45 | 60 | 90 | Custom ]
   Single-key shortcuts Letters such as C, F and X act on their own. Turn this off if you  (switch)
                        use speech input or press keys by accident. Saved on this device.
  ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  Assistant
   Status               ● Connected to Claude Sonnet 5.5                                [Test connection]
  ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  Automation            Runs in the background, even with no tab open.
   Morning plan         Drafts today's plan when your day starts, if you haven't.             (switch)
                        Skipped after two days without opening the app.
   Weekly review        Reviews your week and saves it to Review.                             (switch)
                        Every [Sunday ▾] at [18:00]
  ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  Notifications
   Inbox suggestions    Graded work with nothing started, free windows, deferred tasks.       (switch)
                        At most 8 a day, inside working hours.
   System notifications Shows new Inbox items as system notifications. Saved on this device.  (switch)
                        Blocked in this browser [Info]
  ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  Data
   Conversation history 142 messages                                                   [Clear…]
   Memory               14 memories                                                    [Open Memory]
   Sample data          Fake data for exploring                                        [Load]
```

**Rows:**
- `min-h-14`, with hairlines between sections.
- Left: the label in `text-body font-medium` plus the description in `text-ui text-fg-3`.
- Right: the control (max 240px).
- Section headings in `text-heading` with `mt-8`.
- Every control has a wired `<label htmlFor>`.

**Validation:**
- **Overnight working hours** are allowed (end < start shows "Overnight, 22:00 to 02:00"). The server comparison in `notify.ts` and `scheduler.ts` wraps around (Phase 1).
- Focus length must be 5–180.
- An empty number field is an error, not 0.

**Assistant status:**
- Connected: "Connected to Claude Sonnet 5.5" (the model in use) plus [Test connection], which pings the server.
- *Erratum, Oct 2026 audit:* a "Spend this month" row follows: the estimate on the right ("$1.24"), and "Estimated at list prices from 38 requests. 62% of the input came from the cache. Today $0.12." below the label. It reads `GET /api/usage`, which sums every Claude call's token counts (`ai_usage`: chat and scheduler steps, prep plans, syllabus reads).
- With no key: "Not connected. Add ANTHROPIC_API_KEY to .env.local, then restart." with [Copy]. This is the only place developer instructions appear. Automation rows are disabled with "Needs the assistant".

**Single-key shortcuts** (WCAG 2.1.4): the `SingleKeyShortcutsSetting` row from `shell/ShortcutSheet` (the `?` sheet shows the same switch). Saved per device; see §3.10.

**Quiet hours:** outside working hours the Inbox reads "Quiet hours. Suggestions resume at 09:00." Approvals still show.

**System notifications** (was Desktop notifications; a phone is not a desktop): the permission-aware flow is kept, saved per device through `lib/systemNotifications` (§3.6). The switch reflects this device's choice, and the permission state, or "Not supported in this browser.", is shown separately in the description.

**Theme:** there is no Theme row. The app follows the system appearance (§2.12).

**Mobile:** the label and description stack above a full-width control. Switches stay inline on the right. Inputs are 16px. The time range stays on one line.

**Feature map:**
- Name, about, workday start and end, deep work, session minutes → autosave.
- Saved indicator → per field.
- AI status → Assistant (plus Test connection).
- Morning plan, Weekly review with day and time, Inbox suggestions (was Smart nudges), Desktop notifications with the permission flow, the background-jobs footnote → kept.
- New: the Data section absorbs Clear history (it also stays in `/ai` `⋯`), Load sample data (also on the Today first run), and a Memory link.
- Sample data (`src/lib/seed.ts`): Load shows only on a truly empty database (no row in any table the person fills, a default profile, setup new or skipped) and never touches the profile. Every row it adds is tagged in `sample_rows`. Its toast offers Undo; once loaded, the row reads "Loaded for exploring. Removing it keeps anything you added." with [Remove sample data…] (Confirm: "Remove the sample data? Anything you added yourself stays."). Removal takes the tagged rows and what belongs to them; the person's own rows stay, unlinked, and a sample row they built on (a real metric on the sample project) stays as theirs.

---

### 5.15 `/welcome` Setup

**Purpose:** let the assistant get to know the person in one conversation, so every later answer fits their life. Not in the nav: a fresh system (no goals, projects, tasks or assessments, interview never run) redirects Today here once; Settings › Profile › Setup interview starts, continues or re-runs it.
**Template:** header bar ("Setup", readout "3 of 7 topics" while it runs), then the 720px thread column with the composer docked under it, and at ≥1024 a 280px "What it knows" column beside it (sticky). Below 1024 that column is a ghost header button opening the same content in a Dialog.

- **Before it starts:** h2 "Let the assistant get to know you", one paragraph (about ten minutes; stop any time), the seven topics as a numbered list (label, then its hint in `fg-3`), [Start setup] (primary) and [Skip for now] (ghost, first run only). A finished interview reads "Run setup again". No key: the button is disabled and one line links to Settings.
- **Running:** the shared thread (§5.11) in mode `onboarding`; the first run is an ask labeled "Setup interview", so no fake user bubble. The composer has no mode chips; placeholder "Answer in your own words". The header offers Finish later (ghost, back to Today; it resumes where it stopped). *Erratum, Oct 2026 audit:* while it is unfinished, the palette's Suggested group offers Continue setup with "3 of 7 topics" on the right (from `/api/shell`'s `setup`); otherwise Start setup or Run setup again is a General command. Offline it is disabled with "Assistant offline".
- **What it knows:** Topics (CircleCheck in `fg-2` or Circle in `fg-4`, label), Profile (name, about, hours, deep work, session length), then Goals (AreaDot and title), Projects, Courses and Remembered (memories filed since the interview started, eight shown, Open Memory), each only once it has something. It refreshes after every run.
- **Done:** when the assistant marks it finished, the header's primary becomes Go to Today, a line above the composer says "Setup is done. Keep talking here, or correct anything on the Memory page.", and the composer returns to normal chat.
- **Server:** `src/lib/onboarding.ts` keeps `settings.intake` (`new | active | done | skipped`, topics covered). The mode's instructions (one question per message, file as you go with `update_profile`, `create_goal`, `create_project`, `create_course`, `create_memory`, then `update_intake`) list what's covered and what's left on every turn. `update_intake` is silent: never a receipt.
- *Erratum, audit Oct 2026:*
  - **Once.** A fresh system is one with no goals, projects, tasks or assessments (an imported syllabus counts: Today opens on its graded work) and an interview never run. The redirect is recorded (`settings.intake_prompted_at`), so Today, the sidebar's or the phone's back arrow on Setup, opens Today afterwards. Today's Worth a look is the way back: [Start setup] while it never ran and there are no goals, [Continue setup] after Finish later (§5.1).
  - **Linked, with a first task.** The instructions ask for the name first when the profile has none (the About you hint reads "Your name, what you study or do, …"), an "about" in the second person, and every project linked to the goal it serves (`goal_id` on create, `update_project` for one filed before its goal); courses reach a goal through one university project. The wrap-up sets each project's `next_action` and files the single first step as a linked task (`create_task` with goal and project or course, an estimate and a Do on day), so Today opens on it. Finishing also links what's unambiguous (`linkSetup`): a project with no goal joins the one active goal its kind serves (startup → business, learning → career, content → brand, university → education), a course with no project joins the one university project; with two candidates nothing is guessed. Course work counts toward a goal through its course's project, or the one education goal, alike in ranking (`taskAlignment`), in Today's neglect (`neglectedGoals`) on Goals and the goal Inspector (`goalOfTask`, and the last done task `latest_done=goal` adds back) and in Review's alignment, so a "#CCT203" capture or a prep step moves "Keep an A- average" everywhere it's read.
  - **Run setup again** is a re-run (`intake.rerun`): the topics start uncovered and, instead of skipping what the context answers, the assistant restates what's on file for each topic and asks what changed, marking a topic only once the person confirms or corrects it, and changes records in place rather than filing duplicates. The turn that starts any interview never finishes it (`update_intake` refuses with a note to the assistant), and a re-run's first turn covers nothing. *Final re-verification:* a first run's first turn covers only what was on file when it started (`intake.on_file`, `topicsOnFile`: a name and an about, an active goal, a project, course or commitment memory, hours or focus changed from the defaults, a behavior_pattern memory, a preference memory), so a model that tries to finish on turn 1 of a fresh setup leaves 0 of 7 covered, not 7 of 7 with nothing asked; the instructions name those topics ("On file before setup: …") and say hours and focus still at the defaults answer nothing. With all seven on file, it asks them to confirm the summary and finishes on their answer.
  - **What it knows** shows hours and focus as facts only once the interview asked (Your week, Focus and energy) or they differ from the defaults; until then one `fg-3` line reads "Defaults until it asks: works 09:00–22:00, deep work in the morning, 60 min sessions." The links inside its sentences (Memory, Settings) are `fg` with an underline at rest (§2.2).

## 6. Copy and voice

**Rules:**

1. **Sentence case** everywhere: nav, headings, buttons, menus, tabs and table headers. Nothing is uppercase.
2. **Buttons are verb + object:** "Start 50 min", "Log workout", "Import syllabus", "Delete task", "Archive goal". Never "Confirm", "Submit", "Keep" or "OK". Follow-up actions end with `…` ("Schedule…", "Clear history…").
3. **One term per concept**, changed at the source:

   | Concept | Term | Never |
   |---|---|---|
   | Repeated deferral | **Deferred 4×** (compact) / **Deferred 4 times** (sentences) | moved, postponed, pushed |
   | The defer action | **Not today** | |
   | The AI | **the assistant** / **Assistant** (nav) | AI, ✦ |
   | Notifications | **Inbox** | Nudges |
   | `/analytics` | **Review** | Analytics |
   | Non-task patterns | **Worth a look** | |
   | Hard dates | **Coming up** | |
   | Ranked tasks | **Up next** | |
   | Monday to Sunday, the current one | **This week** | a rolling 7 days |
   | A rolling window ending now | **Last 7 days** | This week |
   | P1–P5 | **Critical, High, Normal, Low, Someday** (`priorityLabel`, `lib/format`) everywhere, approval lines included | Medium, Lowest |

   Source changes: `patterns.ts:32` "moved" → "deferred"; `notify.ts:99` "postponed … times" → "deferred … times". `priority.ts:92` already says "deferred N×".
4. **State facts and stop.** No greetings, taglines, cheerleading or guilt ("No guilt"). Explanations live in empty states, the Display popover or Info popovers, never under titles.
5. **Numbers:** numerals, `pluralize()`, `—` for unknown, curly quotes around entity names, the `…` character, and a non-breaking space between a number and its unit. Formats follow §2.5.
6. **No separator strings:** no `·` or `|` meta strings, no em-dash labels, no trailing arrows, no glyph prefixes. Use columns, sentences or icons.
7. **Errors say what happened and how to fix it:** "Couldn't import syllabus.pdf: it's over 25 MB. Split it or export a smaller PDF."
8. **The assistant is described by what it did**, in the past tense ("Added task "Email TA""). Tool names, enum values, ids, raw floats and env vars never reach the UI (env vars appear only in Settings › Assistant). *Erratum, Oct 2026 final audit:* that includes the pages the request guard serves before the app loads (`lib/guard`). A refused host name gets a page in the unlock page's tokens, a heading and one line, with the same two sentences as the API's error: "Personal OS doesn't answer to this name" and "Open it by the address your computer showed when LAN mode started, which also says how to allow another name." The setting itself is named only in the README and in the terminal `npm run start:lan` runs in. Without LAN mode the page reads "Personal OS only answers on this computer" and "To open it from another device, start it in LAN mode."

**Rewrites:**

| Before | After |
|---|---|
| Good morning. (+ clock) | Header "Today" with the readout "Thursday, October 8" |
| what matters now (tagline) | (deleted) |
| YOUR NEXT BEST ACTION | Ranked for 47 min free |
| Why: due in 4 days · moves … · 30% of … | Due Monday, 30% of your CSC 263 grade, and it moves Graduate successfully. |
| ▶ Start · 50m / Mark done / Not today | Start 50 min / Done / Not today |
| Done — what's next? | Complete |
| NEEDS ATTENTION / "…moved 4×. Spend 10 minutes on the very first step of "…"" | Deferred 4 times. Skip the planning and do 10 minutes. [Start 10 min] |
| ✦ Help | The signal's own verb: Break it down, Break into next actions (§4.19) |
| Quick capture — "Exam Oct 19", … / Capture / Filing… | New task (palette) / Let the assistant file it / Filing with the assistant… |
| ✦ Ask the AI | Why this one? |
| ✦ Plan my day / Re-plan / Generate one | Plan my day / Re-plan from now |
| ✦ End-of-day review / ✦ Weekly review | Review today / Weekly review |
| ✦ TODAY'S PLAN / Thinking through your context… | Plan my day / Working 4s, then "Read 14 open tasks" |
| TODAY / No plan yet. Generate one… | (spine) "No plan yet." with Plan my day in the header |
| DUE & SCHEDULED TODAY / THEN / All 10 tasks → | Up next (Overdue, Today, Later) / All 10 tasks |
| UPCOMING DEADLINES / Quiz: Quiz 3 | Coming up / Quiz 3 |
| LAST 7 DAYS / 1 sessions · last 6d ago | Last 7 days / "No workout in 6 days." (Worth a look) |
| 🔔 Nudges / NUDGES / Nothing needs your attention. | Inbox / All clear. |
| NEEDS YOUR CONFIRMATION / Keep / Confirm | Needs approval / Keep it / Delete task (verb-specific) |
| AI (nav) / What's on your mind? / Clear chat | Assistant / Here's what's on your plate / Clear history… |
| ⚠️ error text | Couldn't reach the assistant.  Retry |
| AI features are off — add ANTHROPIC_API_KEY… (banner) | Sidebar "Offline", which links to Settings › Assistant |
| By priority (10) / By project / Done (0) | Up next / Projects / Logbook (plus Today, Upcoming) |
| Ranked by urgency, importance, goal alignment… (paragraph) | Display › How ranking works |
| deferred 4× (pill) / moved 4× / postponed 4 times | Deferred 4× (neutral text) |
| blocked (pill) | Waiting on "Set up vLLM locally" |
| 76.9 (score pill) | (Inspector only) Score 76.9 |
| Mon (4d) / Oct 17 (9d) / tomorrow / ~50 min / 120m | Mon / Oct 17 / Tomorrow / 50 min (prose), 50m (columns) / 2h |
| + New task / + Task / + Add | New task / Add task |
| ← This week → / Connected calendars (3) / + Event | Today with chevrons / Calendars (rail) / New event |
| IMPORT (READ) / EXPORT (WRITE) | Add calendar / Subscribe in Apple Calendar… |
| Due: Email Prof. Lee | [Flag] Email Prof. Lee |
| Events / Classes / AI plan blocks (legend) | Calendar toggles: Classes, Events, Plan, Deadlines |
| block (event type) | Focus block |
| ⇪ Upload syllabus / Syllabus / Academic calendar | Import syllabus / Up next |
| needed on rest | need 80.2% average on the remaining 90% |
| 1 open tasks / 1 projects / 1 sessions / 1 decisions | 1 open task / 1 project / 1 session / 1 decision |
| ✦ Study plan | Study plan |
| ✦ Am I aligned? / + Goal | Check goal alignment / New goal |
| ✦ Break into next actions | Break into next actions |
| ✦ Turn learning into a project | Turn learning into a build |
| ✦ Most important? / ✦ Most important this week? | What matters this week |
| Strategy / + Decision / lesson / Decides on: | Decisions / Record decision / Success if |
| Log reading / Value today | Log reading / Value (plus Date and Note) |
| ✦ Ideas / ✦ Plan this week / + Item | Suggest ideas / Plan this week / New idea |
| Ideas · Scripting · Filming · Editing | Idea, Script, Film, Edit, Scheduled, Published |
| youtube / tiktok / x | YouTube / TikTok / X |
| ✦ Hook & script / ✦ Repurpose | Develop hook and script / Repurpose |
| + Workout / + Body / + Nutrition | Log workout / Weigh-in / Log meals |
| ✦ Plan my training week / Find a slot / No guilt — just pick a 30–45 minute slot | Plan my training week / Find a slot / (deleted) |
| Log body metrics | Weigh-in |
| Analytics / ✦ What's wrong? / Behaviour signals | Review / Assess last 30 days / Worth a look |
| Am I spending time on what matters? | Time against what matters |
| Run weekly review now | Run weekly review |
| + Memory / Long-term context the AI retrieves… | Add memory / readouts "14 memories   3 always considered" |
| importance 0.90 / ai / syllabus / behavior pattern | Always / Assistant / Syllabus / Pattern |
| syllabus · course (dangling) | CSC 373  Course removed  Re-link |
| Load sample data (fake — for exploring only) | Load sample data (description: "Fake data for exploring") |
| Delete permanently? (native confirm) | Deferred delete with "Deleted "X"  Undo" |
| Loading… | Skeleton (no text) |
| Personal OS (every tab) | "Tasks – Personal OS"; while focusing: "23:14 Study CSC — Chapter 5" |

---

## 7. Anti-slop checklist and verification

### 7.1 Generated-design defaults

| Default | Verdict | How |
|---|---|---|
| 1. Cream bg + serif display + terracotta | **Absent** | Neutral `#F3F3F1` (R−B = 2) and `#141413`, the system sans, a blue accent that means now. No serif anywhere. |
| 2. Near-black + single acid accent | **Defended** | Two warm-graphite planes (`#141413` / `#1A1A19`), not `#0B0B0B`, with full light-theme parity and system-following. The accent `#5CA4F5` is calm (not acid), carries one meaning, and covers <3% of viewport pixels (audited). |
| 3. Broadsheet hairline zero-radius | **Absent** | Radii tiered 2/4/6/8/12. Hairlines only in tables, sticky headers and the spine rail, which itself encodes time. |
| 4. SaaS card kit | **Absent** | No section boxes. One raised in-flow element per page. Cards only where the object is a card (the content board). Shadows only on floating layers. **No gradients anywhere**, including chart fills and hover masks. |
| 5a. ALL-CAPS tracked eyebrows | **Absent** | `.section-title` deleted. `uppercase` and `tracking-wide*` lint-banned. Sentence-case 13–15px headings. |
| 5b. `A · B · C` meta strings | **Absent** | Columns, icon-separated context lines, sentences, and readouts separated by space. Lint-banned in JSX text and string literals, and checked in rendered DOM text. |
| 5c. `WORD — fragment` labels | **Absent** | Em dashes appear only inside user data. |
| 5d. Monospace data labels | **Absent** | Mono only for code in assistant replies. Tabular sans for numbers. |
| 5e. Appended `→` | **Absent** | Plain text links. Chevrons only for disclosure. |
| 5f. Sparkle for AI | **Absent** | Twenty ✦ removed. A named assistant, outcome verbs, receipts. `Sparkles`, `Bot`, `Wand`, `Zap` banned. |
| 5g. Emoji icons | **Absent** | lucide plus six in-house glyphs. The unicode icon list is lint-banned. |
| 5h. Purple/indigo accent | **Absent** | `#4f46e5` / `#8b87ff` deleted. Violet survives only as the Learning area color (data, not chrome). |
| 5i. Inter/Geist by default | **Defended** | Geist removed. The system stack (SF Pro) is chosen because this is a Mac-native OS: zero bytes, zero CLS, verified weights. Identity comes from the spine. |
| Boldness in one place | **Yes** | The Now line + Now block: the only 28px type, the only raised in-flow surface on Today, nearly all the accent. |
| Structure encodes information | **Yes** | Spine = time. Fit strip = proportional fit. Column = property. Ring = status and P1/P2. Dashed = proposed. Area color = life area. Accent = now. |

### 7.2 Greppable lint: `tests/design-lint.test.ts` (runs in `npm test`)

There must be zero matches in `src/` for each of the following. Each pattern lists its file allowlist.

| Pattern | Allowlist |
|---|---|
| Unicode icon glyphs: `✦ ✨ 🔔 ◉ ☐ ▦ ▤ ◫ ◎ ◭ ♥ ⚙ ◔ ◈ ⇪ 📄 🚀 🧠 🎬 🎓 ⏱ ⏸ ⚠ ✓ ✗ ✕ ▶ ▲ ▼ ↗`, and `→ ←` in JSX text and string literals | `ui/Kbd.tsx` |
| `·` (U+00B7), `│` (U+2502), `" | "` in JSX text and string literals | none |
| `\buppercase\b`, `tracking-wide`, `tracking-wider`, `tracking-widest` | none |
| `(indigo\|violet\|purple)-\d{2,3}`, `#4f46e5`, `#8b87ff` | none |
| `gradient` (any) | `src/components/ui/scrollFade.ts` only: the §4.3 edge fade is a transparency mask, not a color fill |
| `transition-all`, `\btransition\b(?!-)`, `animate-(ping\|pulse\|bounce)` | none |
| `text-(xs\|sm\|base\|lg\|xl\|[2-9]xl)\b`, `text-\[` | none |
| `font-mono` | `assistant/Markdown.tsx` |
| `(^\|[\s"'\`])![a-z]` (important utilities) | none |
| `100vh`, `h-screen` | none |
| `window\.confirm`, `\bconfirm\(` | none |
| `Good morning`, `Geist`, `next/font` | none |
| `\b(Sparkles\|Wand\|Bot\|Zap)\b` imports from lucide-react | none |
| `<select` | `ui/Field.tsx` |
| `\.\.\.` inside JSX text | none |
| `shadow-(sm\|md\|lg\|xl\|2xl)\b` | none |
| Decimal hours (*round 2*, `decimal-hours`): `/ 60) * 10`, or `min… / 60 … toFixed` (case-insensitive). Durations go through `fmtDuration` (§2.5). A bare `toFixed` is fine: Fitness writes kilograms with it. | none |
| Legacy classes `className=.*\b(card\|chip\|section-title\|btn\|btn-primary\|btn-ghost\|input\|label)\b` | Files listed in `tests/legacy-allowlist.json`. The list shrinks per migrated route and must be empty at release. |

### 7.3 Rendered audit: `scripts/design-audit.mjs` (Chrome DevTools Protocol, no npm deps)

**Matrix:** 14 routes × {1440×900 desktop, 390×844 with `Emulation.setDeviceMetricsOverride` mobile + touch} × {light, dark} = 112 captures, run against a sample-data server (`npm run dev` on a scratch DB, port 3200).

**Assertions per capture** (any failure blocks release):

- `document.documentElement.scrollWidth <= innerWidth`.
- *Erratum, round 4:* `root-scroll`: `document.scrollingElement.scrollHeight <= innerHeight` at every viewport, and again at 390×508 (`root-scroll-keyboard`, the room left with the on-screen keyboard up). Samples name absolutely positioned elements that reach below the viewport with no positioned ancestor.
- Exactly one `h1`. At most one visible `[data-variant="primary"]` (excluding the Inspector). At most one `[data-raised]` in flow.
- No DOM text node matches `/[·│✦→]|\bAI\b/`. No element has computed `text-transform: uppercase`. No computed `font-size < 11px`. No computed `font-family` contains "Geist".
- Every `button`, `a` and `[role]` control has an accessible name.
- At 390: every `[data-touch]` target is ≥44×44 and every `input` and `textarea` has `font-size >= 16px`.
- Accent pixel share < 3%. The screenshot is scanned for pixels within ΔRGB ≤ 24 of the theme's `--accent`.
- `document.title` ends with "– Personal OS" (or matches the focus pattern).
- **Today at 1440×900**, seeded with 8 plan blocks plus an approval pending: the first Up next row's `getBoundingClientRect().bottom <= 900`.
- Global no-key run: no element opens a 503. All `[data-ask]` controls are `disabled`.
- *Erratum, round 6 (audit Oct 10), desktop widths:* `dock-room`: a docked Assistant leaves `#content` at least 1136px. `today-rail`: at 1440×900 Today's "Coming up" heading starts above the fold. `tasks-reasons`: every visible `/tasks` row whose ranked task has a positive reason (or is deferred 3×+ or blocked) shows a `[data-reason]`. Without `--panel`: `focus-on-load` (focus doesn't start in the Inspector) and `first-tab` (one Tab from a fresh load focuses "Skip to content"). *Erratum, final re-verification:* `today-rail` holds with nothing pushed beside the page. With `--panel` at 1440 the pushed 400px panel leaves Today about 736px, under 1040px, so the board is one column with Coming up after Up next (§5.1), and the gate only reports where Coming up sits. The docked Assistant still counts, since `dock-room` keeps the rail beside it.
- *Erratum, final re-verification, every viewport:* `text-contrast`: WCAG 1.4.3 over the rendered page, the §2.1 tables checked where they land. Every visible text run (SVG text by its fill) and every placeholder on show is ≥4.5:1, or ≥3:1 at 24px or 18.66px bold, against the element's and its ancestors' backgrounds composited to the first opaque one, with alpha and opacity applied. Exempt, as WCAG exempts them: inactive controls (`:disabled`, `aria-disabled`, `inert`), decoration (`aria-hidden` text in `--fg-4` or with no letter or digit, such as a breadcrumb's "/" or a future day's initial), visually hidden and transparent text. `--fg-4` text anywhere else fails, since it is information in the decoration color. Text over an image or a gradient is counted in the detail as not measured.

### 7.4 Principles checklist

| Principle | How it is met |
|---|---|
| Don't compete for attention you haven't earned | Sidebar on the dimmer canvas plane; nav labels in `--fg-2`; neutral active state; one primary per view; accent only for now |
| Structure felt, not seen | Spine, 40px section rhythm, one text edge on Today, two planes; no card borders |
| One focal element | Now block: raised, 28px, the only Start |
| Gentle states | Neutral deferral copy; CTA once; no red counts; overdue grouped, not shouted; no guilt copy |
| Contrast | Info text ≥4.5 on every plane including selected and nav-selected (worst cases: `--fg-3` 4.90 dark on menu-selected, 4.66 light on nav-selected). Control boundaries ≥3.12. Primary 15.71 / 17.07. Old failures fixed: white on `#8b87ff` 3.0, `#4ade80` 1.74, `#f87171` 2.77. |
| Focus | `:focus-visible` ring with a per-plane gap color; hover actions also show on focus-within; dialogs trap and return focus |
| Forced colors | The focus ring is an outline; data fills (heat cells, progress, the Now line) opt out with `forced-color-adjust-none`; selected Segmented items a 1px outline, the Tabs underline `CanvasText`, input edges an outline; only struck titles carry `line-through` |
| Hit targets | ≥28px desktop controls, 32px StatusCircle hit area, ≥44px touch |
| Layout stability | No weight change on state; hover actions reserve no width; skeletons at final size; system font, so no swap; fixed chart heights |
| Speed | SWR cache; skeletons only on a cache miss; optimistic mutations; palette has no animation; hover-in 0ms |
| URL state | `?panel`, `?view`, `?tab`, `?q`, `?range`, calendar week, content platform and project filters |
| Keyboard | One registry and scope stack; no letter does two things; every action also reachable by click and ⌘K |
| AI trust | Trace (including reads), human receipts, verb-specific approvals, provenance, Stop, no "Undo all" |

### 7.5 Must-fix coverage

| Must-fix (judge) | Closed in |
|---|---|
| Answer dominant; one display element; weekday demoted; nothing colorful above the Now block (J1.1, J2.1) | §1 law 1, §2.5, §4.18, §5.1 |
| Fit check, overrun warning, trimmed primary; geometric to-scale strip (J1.2, J2.2) | §4.18 NowBlock + FitStrip |
| Desktop spine cap, Up next above the fold, verified (J1.3) | §4.18 DaySpine fold budget, §7.3 |
| Deterministic capture with parse preview; ⌘↵ assistant; identical entry points; works with no key; one parser; palette mode (J1.4, J3.2) | §3.5 |
| One-action complete and focus; one-click Done with Undo; 32/44 ring hit areas; visible touch ⋯ (J1.5) | §4.6, §4.7, §4.18 |
| Unified shortcuts; scope stack; disabled in text fields (J1.6, J3.13) | §3.10 |
| Low ambient alarm; neutral deferral; CTA once (J1.7) | §1 law 8, §3.2 counts, §4.7, §4.18 |
| Focus timer everywhere, doc title, no 00:00, 30s poll (J1.8) | §3.7 |
| Instant return: SWR cache, stable header and Now block (J1.9) | §3.11 |
| 390 acceptance (J1.10, J3.15) | §3.9, §5.1 mobile, §7.3 |
| Free time and energy never stale or nagging (J1.11) | §4.18 RankingPopover, §8.3 Phase 1 |
| Approvals as a single one-line banner (J1.12) | §5.1 |
| No gradient hover mask; solid overlay on focus-within (J1.13, J2.9) | §4.7 |
| Accent has exactly one meaning (J2.3) | §2.2 |
| Solid per-plane state tokens (J2.4) | §2.1 |
| Control boundaries ≥3:1 (`--edge`) (J2.5) | §2.1, §4.2, §4.3 |
| Ban separator strings, linted on JSX text and DOM (J2.6) | §4.5, §6, §7.2, §7.3 |
| ≤7 type sizes; 13 vs 14 rule (J2.7) | §2.5 |
| One neutral ink ramp (J2.8) | §2.4 |
| Priority nothing for P3–P5; ring encoding (J2.10) | §4.6 |
| Bold element out of chrome (J2.11, J3.10) | §2.2, §3.2 |
| Header budget of 48px (J2.12) | §3.3 |
| No mobile pills (J2.13) | §5.1 mobile, §5.7 mobile, §4.18 RankingPopover |
| `devIndicators: false` (J2.14, J3.4) | §8.2 |
| Self-checks on rendered output (J2.15) | §7.3 |
| One Inspector host, URL-driven, precedence, push/overlay/sheet (J3.1) | §3.4 |
| No new deps; in-house positioning, focus trap, fuzzy, toasts (J3.3) | §3.5, §4.10–4.12, §8.1 |
| One deferral term at the source (J3.5) | §6 rule 3, §8.3 |
| Closed primitive list; delete legacy; lint against reinvention (J3.6) | §8.1, §7.2 |
| Native select in dialogs and EntityForm (J3.7) | §4.2, §4.20 |
| Phased backend appendix with fallbacks; no "Undo all" (J3.8) | §8.3, §4.19 |
| One shell endpoint; ErrorRow on all pages (J3.9) | §3.11, §8.3 |
| Template table consistent; one scroll region and width per route (J3.11) | §2.11 |
| Theme follows system only (J3.12) | §2.12 |
| Page-by-page migration gated by lint (J3.14) | §8.4, §8.5 |

---

## 8. Implementation plan

### 8.1 Primitive and shared components (build first; closed list)

**`src/components/ui/`** (owner: Engineer B). Page code may **only** compose these; reinventing them in a page is a lint and review failure.

| File | Exports |
|---|---|
| `Button.tsx` | `Button`, `IconButton`, `SplitButton` |
| `Kbd.tsx` | `Kbd`, `KbdSequence` |
| `Field.tsx` | `Field`, `Input`, `Textarea`, `NativeSelect` |
| `Combobox.tsx` | `Combobox` |
| `DateInput.tsx` | `DateInput`, `MiniMonth` |
| `Segmented.tsx` | `Segmented` |
| `Tabs.tsx` | `Tabs` |
| `Switch.tsx` | `Switch` |
| `Menu.tsx` | `Menu`, `MenuItem`, `MenuSeparator`, `MenuLabel` |
| `Popover.tsx` | `Popover` |
| `Tooltip.tsx` | `Tooltip` |
| `Dialog.tsx` | `Dialog`, `ConfirmDialog` |
| `Toast.tsx` | `Toaster`, `toast()` |
| `Badge.tsx` | `Badge` (4 variants only) |
| `PageHeader.tsx` | `HeaderBar`, `SubBar`, `Readout` |
| `SectionHeader.tsx` | `SectionHeader`, `GroupHeader` |
| `PropertyRow.tsx` | `PropertyRow` |
| `States.tsx` | `Skeleton`, `EmptyState`, `ErrorRow` |
| `Progress.tsx` | `ProgressBar`, `ProgressPie`, `BulletBar`, `LevelPips` |
| `HeatGrid.tsx` | `HeatGrid` |
| `Stats.tsx` | `StatLine`, `KpiStrip` |
| `glyphs.tsx` | `StatusCircle`, `StagePie`, `KindGlyph`, `HealthDot`, `AreaDot`, `Mark` |

**Shared composites:**

| Folder | Files | Owner |
|---|---|---|
| `src/components/shell/` | `AppShell.tsx`, `Sidebar.tsx`, `TopBar.tsx`, `MobileTabBar.tsx`, `MoreSheet.tsx`, `FocusPlayer.tsx`, `Inspector.tsx` (+ `usePanel`), `CommandPalette.tsx`, `InboxPanel.tsx`, `InboxSync.tsx`, `ShortcutSheet.tsx` | A |
| `src/components/task/` | `TaskRow.tsx`, `TaskInspector.tsx`, `TaskComposer.tsx`, `AddTaskRow.tsx` | C |
| `src/components/today/` | `NowBlock.tsx`, `FitStrip.tsx`, `DaySpine.tsx`, `FitsPopover.tsx`, `RankingPopover.tsx`, `ApprovalBanner.tsx` | B |
| `src/components/assistant/` | `AgentRun.tsx`, `ApprovalRow.tsx`, `AssistantPanel.tsx`, `Thread.tsx`, `Composer.tsx`, `Markdown.tsx`, `SignalRow.tsx` | D |
| `src/components/charts/` | `ChartFrame.tsx`, `LineChart.tsx`, `ColumnChart.tsx`, `BarList.tsx`, `scale.ts` (nice ticks, date scale) | D |
| `src/components/` | `EntityForm.tsx` (rebuilt) | C |

**`src/lib/`:**

| File | Contents | Owner |
|---|---|---|
| `client.ts` | Rewritten: SWR cache, dedupe, optimistic `mutate`, deferred commits | C |
| `format.ts` | DueLabel, durations, times, ranges, relative dates, `pluralize`, `parseUtc`, `reasonSentence`, `toolVerb` | C |
| `parse.ts` | Capture parser | C |
| `fuzzy.ts` | Palette matcher with synonyms | C |
| `area.ts` | Area mapping | C |
| `health.ts` | Project, goal and course health; grade coverage | C |
| `freewindow.ts` | Shared client and server | C |
| `keys.ts` | Shortcut registry and scope stack | A |
| `ui/position.ts` | Popover placement | A |

### 8.2 Token, CSS and config changes

**`next.config.ts`:** add `devIndicators: false`. Keep `distDir`, `cacheComponents`, `partialPrefetching` and `turbopack` unchanged.

**`src/app/layout.tsx`:**
- Remove the Geist imports and classes.
- Export `viewport` with `themeColor` (§2.12).
- Set `metadata.title.template = "%s – Personal OS"`.
- Render `<AppShell>` around `children` (Wave 2).
- Delete the `max-w-5xl` wrapper, `ApiKeyBanner`, `FocusBar` and `pb-24`.

**`src/app/error.tsx`** (new) and **`src/app/icon.svg`** (new). Delete `favicon.ico` and the `public/*.svg` boilerplate.

**`src/app/globals.css`** (final; pasteable):

```css
@import "tailwindcss";
@import "./legacy.css"; /* migration only; deleted in Wave 4 */

@theme {
  /* Wave 4 (strict): uncomment both resets once tests/legacy-allowlist.json is empty */
  /* --color-*: initial;  --text-*: initial; */
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI",
               system-ui, Roboto, "Helvetica Neue", Arial, sans-serif;
  --font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;

  --text-caption: 11px; --text-caption--line-height: 14px; --text-caption--font-weight: 500; --text-caption--letter-spacing: 0.01em;
  --text-meta: 12px;    --text-meta--line-height: 16px;
  --text-ui: 13px;      --text-ui--line-height: 18px;
  --text-body: 14px;    --text-body--line-height: 20px;
  --text-heading: 15px; --text-heading--line-height: 20px; --text-heading--font-weight: 600; --text-heading--letter-spacing: -0.005em;
  --text-reading: 15px; --text-reading--line-height: 24px;
  --text-touch: 15px;   --text-touch--line-height: 22px;
  --text-input-touch: 16px; --text-input-touch--line-height: 22px;
  --text-title: 20px;   --text-title--line-height: 26px; --text-title--font-weight: 600; --text-title--letter-spacing: -0.012em;
  --text-stat: 20px;    --text-stat--line-height: 24px;  --text-stat--font-weight: 500;  --text-stat--letter-spacing: -0.01em;
  --text-display: 28px; --text-display--line-height: 34px; --text-display--font-weight: 600; --text-display--letter-spacing: -0.02em;

  --ease-out: cubic-bezier(.23,1,.32,1);
  --ease-in-out: cubic-bezier(.77,0,.175,1);
  --ease-drawer: cubic-bezier(.32,.72,0,1);
}

:root {
  color-scheme: light dark;
  --canvas:#F3F3F1; --surface:#FFFFFF; --sunk:#F6F6F4; --field:#FFFFFF; --raised:#FFFFFF;
  --hover:#F4F4F2; --selected:#ECECE9; --nav-hover:#EEEEEB; --nav-selected:#E4E4E1; --menu-selected:#ECECE9;
  --token:#ECECE9;
  --line:rgba(0,0,0,.08); --line-strong:#D9D9D7; --edge:#8A8983;
  --fg:#1C1C1A; --fg-2:#4A4944; --fg-3:#65645E; --fg-4:#9C9B95;
  --accent:#1C66C9; --accent-subtle:#E8EFFA; --accent-faint:#B0C9EC; --on-accent:#FFFFFF;
  --good:#1C7A44; --good-subtle:#E9F4EC; --warn:#965A06; --warn-subtle:#FBF1E1;
  --bad:#C1352B; --bad-subtle:#FCEBE9; --danger:#B4302A; --on-danger:#FFFFFF;
  --primary:#1C1C1A; --on-primary:#FFFFFF;
  --area-sea-bar:#1A8582;    --area-sea-fill:#E2F2F1;    --area-sea-text:#0B5250;
  --area-copper-bar:#BE6716; --area-copper-fill:#FBEDDF; --area-copper-text:#743C08;
  --area-violet-bar:#7A5BC1; --area-violet-fill:#EFEAF9; --area-violet-text:#46307F;
  --area-rose-bar:#BF4470;   --area-rose-fill:#FAE7EE;   --area-rose-text:#782140;
  --area-moss-bar:#5B8628;   --area-moss-fill:#ECF3E2;   --area-moss-text:#375415;
  --area-slate-bar:#787772;  --area-slate-fill:#EFEFED;  --area-slate-text:#474641;
  --chart-ink:#3A3936; --heat-1:#E3E3E0; --heat-2:#BDBCB7; --heat-3:#8A8984; --heat-4:#4A4944;
  --grid-hour:#ECECEA; --grid-half:#F5F5F3; --weekend:#FAFAF9;
  --sh-now:0 0 0 1px rgba(0,0,0,.06),0 1px 2px rgba(0,0,0,.04);
  --sh-pop:0 0 0 1px rgba(0,0,0,.06),0 8px 24px rgba(0,0,0,.08),0 2px 6px rgba(0,0,0,.05);
  --sh-dialog:0 0 0 1px rgba(0,0,0,.06),0 24px 64px rgba(0,0,0,.14);
  --scrim:rgba(20,20,18,.28);
  --ring-gap: var(--surface);
}

@media (prefers-color-scheme: dark) {
  :root {
    --canvas:#141413; --surface:#1A1A19; --sunk:#1F1F1E; --field:#1F1F1E; --raised:#232322;
    --hover:#222221; --selected:#2A2A28; --nav-hover:#1C1C1B; --nav-selected:#252523; --menu-selected:#2C2C2A;
    --token:#3A3A39;
    --line:rgba(255,255,255,.08); --line-strong:#3A3A39; --edge:#706F69;
    --fg:#EDEDEA; --fg-2:#B4B3AD; --fg-3:#9A9993; --fg-4:#6B6A64;
    --accent:#5CA4F5; --accent-subtle:#232D38; --accent-faint:#314A66; --on-accent:#141413;
    --good:#5DBE83; --good-subtle:#233128; --warn:#E3A646; --warn-subtle:#362E1F;
    --bad:#F06C64; --bad-subtle:#382524; --danger:#B4302A; --on-danger:#FFFFFF;
    --primary:#EDEDEA; --on-primary:#141413;
    --area-sea-bar:#46B3B0;    --area-sea-fill:#1D3332;    --area-sea-text:#A3DBD8;
    --area-copper-bar:#E0954E; --area-copper-fill:#3A2C1F; --area-copper-text:#F2C69D;
    --area-violet-bar:#A68DE2; --area-violet-fill:#2D283C; --area-violet-text:#D3C6F2;
    --area-rose-bar:#E07396;   --area-rose-fill:#3B2530;   --area-rose-text:#F2B6C8;
    --area-moss-bar:#8FB357;   --area-moss-fill:#283120;   --area-moss-text:#C8DEA2;
    --area-slate-bar:#8F8E88;  --area-slate-fill:#2A2A28;  --area-slate-text:#C6C5BF;
    --chart-ink:#CFCEC8; --heat-1:#3A3A38; --heat-2:#5E5E5B; --heat-3:#8E8D88; --heat-4:#C9C8C3;
    --grid-hour:#2A2A29; --grid-half:#222221; --weekend:#1D1D1C;
    --sh-now:0 0 #0000; /* no lift in dark; not "none", which would void the ring it composes with */
    --sh-pop:0 0 0 1px rgba(255,255,255,.10),0 8px 24px rgba(0,0,0,.45),0 2px 6px rgba(0,0,0,.30);
    --sh-dialog:0 0 0 1px rgba(255,255,255,.10),0 24px 64px rgba(0,0,0,.55);
    --scrim:rgba(0,0,0,.55);
  }
}

@theme inline {
  --color-canvas:var(--canvas); --color-surface:var(--surface); --color-sunk:var(--sunk);
  --color-field:var(--field); --color-raised:var(--raised);
  --color-hover:var(--hover); --color-selected:var(--selected); --color-nav-hover:var(--nav-hover);
  --color-nav-selected:var(--nav-selected); --color-menu-selected:var(--menu-selected);
  --color-token:var(--token);
  --color-line:var(--line); --color-line-strong:var(--line-strong); --color-edge:var(--edge);
  --color-fg:var(--fg); --color-fg-2:var(--fg-2); --color-fg-3:var(--fg-3); --color-fg-4:var(--fg-4);
  --color-accent:var(--accent); --color-accent-subtle:var(--accent-subtle);
  --color-accent-faint:var(--accent-faint); --color-on-accent:var(--on-accent);
  --color-good:var(--good); --color-good-subtle:var(--good-subtle);
  --color-warn:var(--warn); --color-warn-subtle:var(--warn-subtle);
  --color-bad:var(--bad); --color-bad-subtle:var(--bad-subtle);
  --color-danger:var(--danger); --color-on-danger:var(--on-danger);
  --color-primary:var(--primary); --color-on-primary:var(--on-primary);
  --color-area-sea-bar:var(--area-sea-bar); --color-area-sea-fill:var(--area-sea-fill); --color-area-sea-text:var(--area-sea-text);
  --color-area-copper-bar:var(--area-copper-bar); --color-area-copper-fill:var(--area-copper-fill); --color-area-copper-text:var(--area-copper-text);
  --color-area-violet-bar:var(--area-violet-bar); --color-area-violet-fill:var(--area-violet-fill); --color-area-violet-text:var(--area-violet-text);
  --color-area-rose-bar:var(--area-rose-bar); --color-area-rose-fill:var(--area-rose-fill); --color-area-rose-text:var(--area-rose-text);
  --color-area-moss-bar:var(--area-moss-bar); --color-area-moss-fill:var(--area-moss-fill); --color-area-moss-text:var(--area-moss-text);
  --color-area-slate-bar:var(--area-slate-bar); --color-area-slate-fill:var(--area-slate-fill); --color-area-slate-text:var(--area-slate-text);
  --color-chart-ink:var(--chart-ink);
  --color-heat-1:var(--heat-1); --color-heat-2:var(--heat-2); --color-heat-3:var(--heat-3); --color-heat-4:var(--heat-4);
  --color-grid-hour:var(--grid-hour); --color-grid-half:var(--grid-half); --color-weekend:var(--weekend);
  --shadow-now:var(--sh-now); --shadow-pop:var(--sh-pop); --shadow-dialog:var(--sh-dialog);
}

@layer base {
  html { -webkit-text-size-adjust: 100%; }
  body {
    background: var(--canvas); color: var(--fg); font-family: var(--font-sans);
    font-size: 13px; line-height: 18px; font-synthesis: none;
    -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
  }
  ::selection { background: var(--accent-subtle); color: var(--fg); }
  input, textarea { caret-color: var(--accent); }
  time, td, [data-num] { font-variant-numeric: tabular-nums lining-nums; }
}

@utility tabular { font-variant-numeric: tabular-nums lining-nums; }
/* The focus ring (§2.2 item 5) is an outline, so it sits beside a control's ring, inset ring
   and shadow instead of replacing them, and survives forced-colors mode. The 2px offset gap
   shows whatever plane is behind the control. */
@utility focus-ring {
  outline: none;
  &:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
}
@utility focus-ring-inset {
  outline: none;
  &:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
}
@utility scroll-region {
  overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable;
  scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent;
}
```

**`src/app/legacy.css`** (temporary; deleted in Wave 4). It maps the old alias names onto the new tokens so unmigrated pages keep rendering, and it holds the old `.card`, `.btn`, `.btn-primary`, `.btn-ghost`, `.input`, `.label`, `.chip`, `.section-title` and `.prose-chat` rules verbatim (with `--color-white: #fff`):

```css
@theme inline {
  --color-bg:var(--canvas); --color-panel:var(--surface); --color-panel-2:var(--sunk);
  --color-muted:var(--fg-2); --color-faint:var(--fg-3);
  --color-accent-soft:var(--accent-subtle); --color-accent-text:var(--accent);
  --color-good-soft:var(--good-subtle); --color-warn-soft:var(--warn-subtle); --color-bad-soft:var(--bad-subtle);
  --color-series-1:var(--chart-ink); --color-series-2:var(--fg-4); --color-grid:var(--line);
  --color-white:#fff;
}
```

### 8.3 Server changes by phase (each with its client fallback)

**Phase 1** ships with the UI pass. It has no schema changes and no change to mutation semantics; only read-path and additive code.

| Change | File | Notes |
|---|---|---|
| `devIndicators: false` | `next.config.ts` | |
| Extract the free-window logic into a shared module | `src/lib/freewindow.ts` (from `notify.ts:70-90`) | Returns `{start, end, minutes, nextEvent}` |
| Add `freeWindow` to the snapshot. Effective availableMin = manual value (if set and not expired) else `freeWindow.minutes` | `snapshot.ts`, `api/tasks/ranked/route.ts` | Ranking follows the calendar by default |
| Day state `available_until` (ISO), set on PUT to the next event start; ignored after it passes | `profile.ts` (JSON setting) | Manual free time auto-expires |
| `GET /api/shell` | `src/app/api/shell/route.ts` | Counts, unread and pending inbox, focus with task title, `doneToday`, `hasApiKey`, `model`. Must not run the nudge rules. |
| Deferral copy at the source | `patterns.ts:32`, `notify.ts:99` | "deferred" |
| Overnight working-hours comparison | `notify.ts:39`, `scheduler.ts:48` | Wrap-around when end < start |
| Fix the `/ai` crash | `src/app/ai/page.tsx` | Block-bodied effect |

**Client-only Phase 1 fallbacks:**
- Inbox read state from the localStorage read set.
- Blocked-by titles and unblock counts resolved from the ranked list.
- Scheduled tasks on Calendar from `/api/data/tasks`.
- Previous-period deltas via `?days=2N`.
- Metric date and note via the generic CRUD.
- Habit backfill via the existing `{date}` parameter.
- The `⏱ (automatic)` prefix detected for system turns.

**Phase 2** (small persistence additions):

| Change | Fallback until it ships |
|---|---|
| `POST /api/notifications {action:'read', id}` | localStorage read set |
| `chat_messages.origin` column (chat, capture, button label, automatic) | Prefix detection |
| `entity_href` and `entity_id` persisted in the actions JSON, enabling receipt Open links and a single per-receipt Undo for created tasks (delete) | Receipts without links |
| Workout activity carries the health goal id and the workout date (`repo.ts:156`) | Alignment undercounts fitness |
| Learning balance: focus on build tasks counts as building; consuming = `time_logged` without a task plus resource activity | Current semantics, labeled honestly |
| EntityForm date fields swap to `DateInput` | Native inputs with `color-scheme` |
| Calendar drag to create, move and resize | Click to create, edit popover |

**Phase 3** (history and analytics):

| Change | Fallback |
|---|---|
| `GET /api/habits?days=91` history plus the archived listing | 7-day grid; archived via `/api/data/habits?active=0` |
| Analytics hour histogram by focus-session start hour | Completion-hour histogram over all 24 hours |
| `GET /api/analytics?days=N&compare=1` | Client-side `2N` subtraction |

There is **no "Undo all" of assistant changes in any phase.**

### 8.4 Parallel work split (no file conflicts)

Each engineer owns files exclusively. Others never edit them; they file a request to the owner, and owners batch changes daily. Page-local subcomponents live in `src/app/<route>/_components/`, owned by that page's engineer. `src/lib/types.ts` is owned by C.

| Wave | Engineer | Owns (exclusive) | Depends on |
|---|---|---|---|
| **0** (1 day, serial) | A | `globals.css`, `legacy.css`, `layout.tsx` (fonts and metadata only), `next.config.ts`, `src/app/error.tsx`, `src/app/icon.svg`, `public/` cleanup, the `/ai` crash fix, `tests/design-lint.test.ts` + `tests/legacy-allowlist.json` (all routes allowlisted) | nothing |
| **1** (parallel) | B | `src/components/ui/*` | Wave 0 |
| | C | `src/lib/{client,format,parse,fuzzy,area,health,freewindow,types}.ts`, `snapshot.ts`, `profile.ts`, `api/tasks/ranked/route.ts`, `patterns.ts`, `notify.ts`, `scheduler.ts` (Phase 1 lines) | Wave 0 |
| | A | `src/lib/keys.ts`, `src/lib/ui/position.ts`, `src/app/api/shell/route.ts`, `scripts/design-audit.mjs` | Wave 0 |
| | D | `src/components/charts/*` | Wave 0 |
| **2** (parallel) | A | `src/components/shell/*`, `layout.tsx` (AppShell mount). Deletes `Sidebar.tsx`, `FocusBar.tsx`, `NotificationBell.tsx`, `QuickCapture.tsx`, `ApiKeyBanner.tsx`, `Modal.tsx` once nothing imports them. | ui, keys, client |
| | B | `src/components/today/*` | ui, client, format |
| | C | `src/components/task/*`, `src/components/EntityForm.tsx` | ui, client, format, parse |
| | D | `src/components/assistant/*` (moves `Markdown.tsx` here). Deletes `AskPanel.tsx`, `PendingActions.tsx`. | ui, client |
| **3** (parallel, route folders) | A | `src/app/page.tsx` (Today), `src/app/tasks/**` | shell, today, task |
| | B | `src/app/calendar/**`, `src/app/university/**` (moves `SyllabusUpload.tsx` to `university/_components/`) | shell, task, ui |
| | C | `src/app/projects/**` (list and `[id]`), `src/app/content/**` | shell, task, charts |
| | D | `src/app/ai/**`, `src/app/analytics/**`, `src/app/memory/**` | shell, assistant, charts |
| | E | `src/app/goals/**`, `src/app/learning/**`, `src/app/fitness/**`, `src/app/settings/**` | shell, task, charts |
| **4** (A + B) | A, B | Delete the old `TaskRow.tsx` and `charts.tsx`, `legacy.css` and its import; enable `--color-*: initial` and `--text-*: initial`; empty the allowlist; run the full §7.3 audit and fix findings | all |

Phase 2 server work is assigned after Wave 3: C takes notifications, chat origin and actions; E takes the workout activity link; D takes learning balance and analytics.

### 8.5 Build order and gates

1. **Wave 0 gate:** the app renders on the new tokens through the legacy aliases, `/ai` loads, and `npm test` passes with the full allowlist.
2. **Wave 1 gate:** each primitive has a story route at `src/app/(dev)/kit/page.tsx` (dev-only, owned by B) showing every variant in both themes. `client.ts` cache tests are in `tests/client.test.ts`. Parser tests in `tests/parse.test.ts` cover every token example in §3.5.
3. **Wave 2 gate:**
   - The shell, Inspector precedence, palette capture with and without a key, keyboard scopes (no single-letter shortcut fires inside an input), the focus player's first paint showing no `00:00`, and Inbox read-on-act all work on the legacy pages.
   - `/api/dashboard` is no longer requested by the shell.
4. **Wave 3: migrate one route at a time to completion, in this order:** Today, Tasks, Calendar, then the rest in parallel.
   - Each route PR removes its folder from `tests/legacy-allowlist.json`.
   - **No route may mix legacy classes with new primitives at merge.**
   - Every route PR attaches its eight `design-audit` captures (1440 and 390, light and dark) and passes the per-route assertions.
5. **Wave 4 gate (release):**
   - The allowlist is empty and the strict theme resets are on.
   - All 112 audit captures pass, including the Today fold check with 8 plan blocks plus a pending approval.
   - `scrollWidth ≤ innerWidth` holds on all 14 routes at a true 390px.
   - The accent pixel share is under 3% everywhere.
   - `npm test` is green.
