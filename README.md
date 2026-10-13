# Personal OS

A personal operating system that answers one question: **"Given everything I have going on, what should I do right now?"**

Tasks, calendar, university, projects/startups, goals, habits, learning, content, fitness and long-term memory live in one local SQLite database. A deterministic priority engine ranks your work; Claude sits on top as an operator that reads a compact snapshot of your situation, decides, and updates the system through structured tools. A background scheduler plans your morning, runs a weekly review, syncs calendars and sends a few well-timed nudges.

## Run it

```bash
npm install
cp .env.example .env.local   # add your ANTHROPIC_API_KEY
npm run dev                  # http://localhost:3000 (or PORT=3100 npm run dev)
```

On an empty database, Today offers **Load sample data**. Everything except the AI works without an API key. Data lives in `data/personal-os.db` (git-ignored).

```bash
npm test          # core logic: ICS parsing, recurrence, habits, focus time, priority, grades, patterns, nudges, syllabus import
npm run build && npm start   # production
```

## Use it from your phone

`npm run dev` and `npm start` listen on 127.0.0.1 only. To open Personal OS on your phone over your home Wi-Fi, give it a passcode and start it in LAN mode:

```bash
echo 'PERSONAL_OS_PASSCODE=pick-something-long' >> .env.local   # 8 characters or more
npm run build && PORT=3100 npm run start:lan                     # prints the address to open
```

`start:lan` refuses to start without the passcode. Each device (this computer included) asks for it once at `/unlock`, then stays unlocked for 90 days through an httpOnly, SameSite=Strict cookie; changing the passcode signs every device out. After unlocking it goes back only to a page of this app. On the phone, use Share › Add to Home Screen (Safari) or Install app (Chrome): the app has a web manifest and opens full screen. On iPhone the Home Screen app keeps its own cookies, so it asks for the passcode once more.

Open it by the address `start:lan` prints, or by this computer's `.local` name. Any other name is refused, so a website can't point its own name at your computer (DNS rebinding) and reach even the unlock form; to use another name, such as a Tailscale one, list it in `PERSONAL_OS_LAN_HOSTS` (comma-separated).

A calendar app on the phone can't unlock, so the calendar export also has a private address, `/api/calendar/feed/<token>` (Calendar › Subscribe in Apple Calendar shows it, with New address to replace it). It is the one path LAN mode serves without the passcode: anyone with the address can read the feed, and nothing else.

Five wrong tries lock the form for a minute, for every device at once. Only devices on your network can reach the form, so a device on the same Wi-Fi could keep it locked, and nothing else can.

LAN mode is plain http, so the passcode and cookie cross your Wi-Fi unencrypted: use it on a network you trust, not on café or campus Wi-Fi.

## Mac app

`mac/` is a native SwiftUI app for this server ([mac/README.md](mac/README.md)). It adds a notch island with live focus timers, celebrations and nudges, a menu bar, ⌥Space capture from anywhere, a Momentum window with streaks and rings, and a server that starts itself.

```bash
npm run build                          # once, so the server has the endpoints the app uses
cd mac && ./build.sh --install --open  # builds ~/Applications/Personal OS.app
```

In LAN mode the app reaches the server with the key in `data/app-token`, which the server writes at start. That key is accepted from this computer only, and the passcode still guards every other device.

## Modules

| Page | What it does |
|---|---|
| **Today** (`/`) | The day as a timeline. The **Now block** shows the one task to do now, why it ranks first, and a to-scale **fit strip** against your next commitment (it offers a trimmed session when the task would overrun). **Start** opens a focus timer, **Done** shows the next one. Free time follows your calendar by default; energy and free time can be overridden from the "Ranked for…" line. Plus the rest of the day, Up next, Coming up (hard dates), habits, *Worth a look* signals and pending approvals |
| **Tasks** | Rich metadata (project, goal, course, exam, deadline, do-on date, estimate, energy, difficulty, dependency, category, **repeats**), views: Up next (ranked, with the reason for each task), Today, Upcoming, Projects, Logbook; search, keyboard navigation, a task Inspector with every field and "why it's ranked here" |
| **Calendar** | Week grid (agenda on mobile) of events, classes, AI plan blocks, deadlines and exams. **Import** any calendar by its secret iCal/ICS URL (Google, Outlook, Apple, university timetables — recurring events, time zones, exceptions handled; syncs every 30 min). **Export** feed `/api/calendar/feed` for subscribing to the AI's plan blocks |
| **University** | **Upload syllabi** (PDF, Word, photo or text — several at once): the AI creates/updates the course, every graded item with date and weight, the weekly schedule and policies in the course notes, and remembers the important rules as course facts (with Undo). Plus grades, % needed on the rest to hit target, academic calendar, one-click AI study plans |
| **Projects** | Workspace per project. Startups get **Tasks** (features / bugs / growth), **Metrics** (revenue, users, conversion… with trend charts), **Experiments** (hypothesis → result → learning) and **Strategy** (decisions & lessons) |
| **Goals & habits** | Life-area hierarchy with sub-goals, progress, linked work, "Am I aligned?", **Habits** (daily or N×/week) with streaks |
| **Learning** | Learning projects with focus/next action, skills (level vs target), resources, and a building-vs-consuming balance that flags passive learning |
| **Content** | Pipeline board idea → scripting → filming → editing → scheduled → published, hooks, scripts, metrics; AI ideas, weekly plan, hook & script, repurposing |
| **Fitness** | Workouts, days since last session, weight trend, body measurements, nutrition; AI training-week plan and "find a slot" |
| **Assistant** (`/ai`, or ⌘J anywhere) | Chat with full context and 50+ tools; each reply lists what it read and the changes it made. High-impact changes wait for your approval in the Inbox |
| **Review** (`/analytics`) | Tracked time, intended vs actual time per goal, time by project, weekly trend, when you get things done, estimate accuracy, behaviour signals, past reviews |
| **Memory** | Typed long-term memories (preference, decision, lesson, behaviour pattern…). Yours weighted Always reach every turn (the 10 most important, marked Always on the Memory page); syllabus facts come in when a message or the next two weeks touch their course (`src/lib/memory.ts`) |
| **Settings** | Profile & working hours; automation: morning plan, weekly review day/time, smart nudges, desktop notifications |
| **Inbox** | Pending approvals plus suggestions: exam approaching with no prep, a free window before your next event + the best task for it, repeatedly postponed tasks, training gaps on light days, open habits in the evening, behaviour patterns. Deduplicated, ≤8/day, never outside working hours |
| **⌘K** | Command palette everywhere: go to any page, project or course, run any action, or capture. Typing a task with `tomorrow`, `!fri`, `15m`, `#CSC263`, `p1` creates it instantly with those fields parsed; ⌘↵ lets the assistant file free text instead |

## Design

The interface follows [`docs/DESIGN.md`](docs/DESIGN.md), the design of record: the day is the spine, one focal Now block, blue reserved for "now", system font, no pills, uppercase labels or decorative chrome. Primitives live in `src/components/ui/`, shared composites in `src/components/{shell,task,today,assistant,charts,calendar}/`. `npm test` includes a design lint (`tests/design-lint.test.ts`), and `node scripts/design-audit.mjs` renders every route at desktop and phone widths in both themes and checks layout, contrast, targets and copy rules. Dev-only specimen pages: `/kit` and `/kit/composites`.

## How the AI works

```
message ─► /api/chat ─► context.ts     compact snapshot: now, profile, ranked tasks + reasons, deadlines,
                                       grades, calendar, plan, habits, fitness, running experiments,
                                       content pipeline, skills, behaviour signals, ranked memories
                     └► orchestrator    Claude tool loop (lib/ai/tools.ts, zod-validated)
                                         └► low-risk actions run immediately
                                         └► deletes / cancelling events / archiving / goal changes
                                            become pending actions you confirm in the UI
scheduler (instrumentation.ts) ─► every 5 min: calendar sync · morning plan · weekly review · nudges
```

- **Priority engine** (`src/lib/priority.ts`): urgency, importance, goal alignment, grade weight, unblocking value, do-on date, momentum, fit with free time and energy, avoidance, blocked dependencies — not a deadline sort.
- **Procrastination detector** (`src/lib/patterns.ts`): repeated rescheduling, untouched big tasks, over-planning, task hoarding, priority churn, passive learning.
- **Model**: `claude-sonnet-5-5` (half the price of Opus) with server-side refusal fallbacks (`fallbacks: "default"`); override with `PERSONAL_OS_MODEL` (for example `claude-opus-5-5`). Effort is per mode: low for quick capture, high for plans and weekly reviews, medium otherwise. Set `PERSONAL_OS_SCHEDULER=off` to disable background jobs.
- **Setup interview** (`/welcome`, `src/lib/onboarding.ts`): on a fresh system Today sends you here once. The assistant interviews you one question at a time (about you, priorities, commitments, your week, focus and energy, where you get stuck, how to push you) and files the answers as profile, goals, projects, courses and memories as it goes. Re-run it from Settings › Profile.
- **Prep plans** (`src/lib/prep.ts`): after a syllabus import the assistant plans the prep steps toward every dated exam and assignment, sized to its weight. Steps are stored relative to the due date (`prep_steps`) and become tasks only once their day is within 14 days (the scheduler checks daily), so a term of syllabi never floods the list. Courses imported earlier get a Plan prep action on University; the assistant can run it too (`plan_prep`).

## Security

- **Every request passes `src/proxy.ts`** (`src/lib/guard.ts`). Without a passcode only loopback host names are served, and in LAN mode only IP addresses, `.local` names and the names you list, so a DNS-rebinding page gets nothing. A POST, PUT, PATCH or DELETE to `/api` must carry the app's own `Origin`, so another site can't create tasks, approve changes or spend assistant credits with a form or text/plain post. Scripts on this computer can still call the API without an `Origin` when they send JSON.
- **Headers** (`next.config.ts`): a Content Security Policy that allows nothing third-party and no framing, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`, and same-origin COOP and CORP.
- **Uploaded syllabi** come back typed by their bytes, never by what the uploader claimed: PDFs and photos open in the browser, anything else (HTML, SVG, text, Word) downloads inside a sandbox. A file of a type the importer can't read isn't kept.
- **Calendar feeds** are fetched only from public http(s) addresses, checked when each connection is made and on every redirect, up to 5 MB and 20 seconds. Set `PERSONAL_OS_ALLOW_PRIVATE_FEEDS=1` for a calendar server on your own network.
- **`npm audit --omit=dev`** reports 3 moderate advisories: sprintf-js, through argparse, through mammoth (the Word reader). No fixed sprintf-js exists, and argparse is loaded only by mammoth's command-line tool, never by the `extractRawText` call the importer makes, so the vulnerable code can't run here.

## Limits worth knowing

- Single-user and local: no login. `npm run dev` / `npm start` listen on 127.0.0.1 only, so other devices on your network can't reach it; LAN mode (above) adds a passcode. Don't expose it to the internet.
- Calendar import is read-only via ICS feeds; the AI's blocks reach Google/Outlook through the export feed, which those services can only fetch if the app is reachable from the internet. No OAuth write-back.
- Background jobs and nudges run only while the server is running; desktop notifications need the app open in a browser tab.
- Memory retrieval is keyword-based (no embeddings). Content and fitness numbers are entered manually or via the AI — no platform/wearable integrations.

See [PLAN.md](PLAN.md) for the architecture notes.

