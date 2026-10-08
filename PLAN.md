# Personal OS — Build Plan

Goal: answer "Given everything I have going on, what should I do right now?"

## Stack (MVP)
- **Next.js 16** (App Router, TypeScript, Tailwind v4) — single-user local app, no auth.
- **SQLite** via `better-sqlite3` (`data/personal-os.db`, created + migrated on first run).
- **Claude API** (`@anthropic-ai/sdk`, model `claude-sonnet-5-5`, overridable) as the orchestration layer, with structured tools.

## Architecture
```
UI (client pages) ──► /api/* route handlers ──► lib/repo.ts (typed data access) ──► SQLite
                          │
                          └─► /api/chat ─► lib/ai/orchestrator.ts
                                              ├─ context.ts   (compact context: now, scored tasks,
                                              │                deadlines, goals, ranked memories, behaviour)
                                              ├─ tools.ts     (structured tools → repo; validated with zod)
                                              └─ Claude tool loop → actions → DB → reply
```
- The LLM never sees the whole DB: `context.ts` builds a compact snapshot; tools fetch more on demand.
- **Deterministic priority engine** (`lib/priority.ts`) scores tasks on urgency, importance, goal
  alignment, unblocking value, effort fit, energy fit and avoidance. Dashboard "Next best action"
  works without the AI; the AI uses the same scores as input.
- **Safety:** low-risk tools act immediately (create/update/complete task, plans, memory). High-impact
  tools (delete project/goal/task, change goal status) create a *pending action* that the user must
  confirm in the UI.
- **Memory:** typed records (`preference | goal | decision | fact | lesson | project_context |
  behavior_pattern | commitment`) with importance + recency; retrieval ranks by
  importance × recency decay × keyword overlap.
- **Anti-procrastination:** every deferral increments `reschedule_count`; ≥3 triggers an intervention
  card with a tiny first step.

## Status

The MVP and the full spec are built — see README for the module list. Remaining gaps are deliberate
scope limits of a single-user local app: OAuth calendar write-back (ICS import + export feed instead),
mobile/email push (in-app + browser notifications instead), semantic memory search, platform/wearable
integrations, and multi-user auth.
