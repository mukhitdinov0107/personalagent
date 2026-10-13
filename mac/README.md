# Personal OS for Mac

A native SwiftUI app around the Personal OS server in the folder above. The web app stays the one
place where everything lives. The Mac app adds what a browser tab can't do: a notch island,
a menu bar, capture from anywhere, nudges that notice what you're doing, and a server that runs
itself.

```bash
cd mac
./build.sh --install --open      # builds "Personal OS.app" into ~/Applications and opens it
swift test                       # logic, wire-format and island tests
```

It needs macOS 14 or later and Xcode's command-line tools (Swift 5.10+). There is no Xcode project
to open: it's a Swift package, and `build.sh` assembles, icons and signs the `.app` (ad hoc, for
this Mac).

## What it does

| Surface | What you get |
|---|---|
| **Notch island** | A black shape that grows out of the MacBook notch (top center on other displays). **Resting:** while you focus, the session's ring on the left and the time left on the right; a break counts down; a class or meeting counts down for its last 10 minutes. **Hover or ⌥⇧Space:** today at a glance with three rings (Focus, Tasks, Habits), the Now task with Start, the streak and the next event; while focusing, the session with Done and End session. **Moments:** completion with a check that draws itself, a closed ring, a streak extended, time up (Done / Take a 5 min break / Keep going), an event about to start ("wrap up" if you're focusing), a drift nudge, an idle check-in, Added "…" with Undo, a morning brief and an evening wrap-up. Springs for size, a blur hand-off for content, a tap on the trackpad, optional sounds. Reduce Motion is respected. |
| **Menu bar** | The mark fills with the session's progress and shows the clock. The popover has the Now task (Start, Done, Not today), the rings, what's next on the calendar, today's habits as checkboxes, and a New task field. |
| **Quick capture** | ⌥Space anywhere opens a Spotlight-style field. It parses as you type, like the web palette (`tomorrow`, `!fri`, `25m`, `#CSC263`, `p1`, `@low`); the server runs the same parser. Return adds the task without leaving your app, and the island offers Undo. |
| **Staying on track** | **Drift guard:** if a chat app or game (your list, in Settings › Focus) stays in front for 8 seconds during a session, the island offers Back to focus or Allow 5 min. **Idle check-in:** after 15 minutes with no input during a session. **Breaks:** after time up. **Shortcuts:** run one when a session starts and another when it ends, for example to turn a Focus mode on and off. |
| **Momentum** (⌘⇧M) | Today's rings, the streak (a day counts with one task done, 25 min of focus or a habit), 12 weeks as a heat map, this week against last, personal bests and the daily goals. |
| **Main window** | The full web app in a native window, with a toolbar showing the session timer, Momentum and New task. Links to other sites open in your browser. Syllabus import (file picker) and calendar export (download) both work. ⌘1–9 go to Today, Tasks, Calendar and the rest. |
| **The server** | The app finds your server on port 3100. If none is running, it starts one: it builds first when the source is newer than the last build, it stops that server when you quit, and its log is in Settings › Server. Settings › Server can also install a login agent, which keeps the server running even when the app is closed, so your phone always reaches it. |

## How it talks to the server

- **Endpoints:** `/api/glance` (the Now task, events, habits), `/api/momentum` (rings, streak, heat map), `/api/capture` (parse and add), plus the existing `/api/shell`, `/api/focus`, `/api/tasks/:id/action`, `/api/habits` and `/api/notifications`.
- **Auth in LAN mode:** the server writes a 256-bit key to `data/app-token`, readable by your user only (`src/lib/app-token.ts`). The app sends it as `Authorization: Bearer …`, and its web view sends it as the `pos_app` cookie. The server accepts the key only on a loopback host name (`src/lib/guard.ts`, step 4), so it never opens the server to the network. Cross-site writes are refused before the key is checked.
- **Keeping the window and the island in step:**
  - When the page changes something, a small fetch bridge in the web view tells the app, and the island updates at once.
  - When the island or the menu bar changes something, the app sends `pos:refresh` to the page (`src/lib/client.ts`).
  - Everything else follows by polling: the shell every 10 s, the glance and momentum every minute, and the Inbox every 5 minutes, which also posts notifications.
- **Links:** `personalos://open/calendar`, `personalos://capture?text=…` and `personalos://momentum` only open things. None of them changes data, so a web page can't act through them.

## Layout

```
Sources/PersonalOS/
  App/        entry point, AppModel (wiring), menu commands
  Core/       API client, wire models, LiveStore (polling, diffing, actions), server supervisor, login agent
  Island/     notch geometry and panel, director (state and moment queue), views
  Coach/      events → moments, rituals, drift guard, notifications, Shortcuts
  Capture/    global hot keys (Carbon, no Accessibility permission), capture panel
  MenuBar/    menu bar label and popover
  Main/       web view host and router, connection screen
  Momentum/   rings, streak, heat map
  Settings/   General, Island, Focus, Server
Tests/        unit tests; SnapshotTests (SNAPSHOT_DIR=… renders the island offscreen);
              IntegrationTests (POS_E2E_PORT / POS_E2E_TOKEN_FILE, against a scratch server only)
```
