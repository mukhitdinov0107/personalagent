import {
  BookBookmark,
  BookOpen,
  Calendar,
  ChartColumn,
  CircleCheck,
  Clapperboard,
  Dumbbell,
  FolderKanban,
  GraduationCap,
  Inbox,
  MessageSquare,
  Settings,
  Sun,
  Target,
  type LucideIcon,
} from "lucide-react";

/*
 * The app's places (docs/DESIGN.md §3.2), shared by the sidebar, the mobile tab bar and More
 * sheet, the top bar title, the palette's Go to group and the G chords (§3.10).
 */

export type NavCount = "today" | "inbox" | "tasks";

export type NavItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Route. Inbox has none: it opens the Inspector (?panel=inbox). */
  href: string | null;
  /** The G chord in keys.ts syntax ("g t"). */
  chord: string;
  count?: NavCount;
  /** Extra palette keywords (old names: Home, Nudges, AI, Analytics). */
  keywords?: string[];
};

export const TODAY: NavItem = { id: "today", label: "Today", icon: Sun, href: "/", chord: "g h", count: "today", keywords: ["home"] };
export const INBOX: NavItem = { id: "inbox", label: "Inbox", icon: Inbox, href: null, chord: "g i", count: "inbox", keywords: ["nudges", "notifications", "approvals"] };
export const TASKS: NavItem = { id: "tasks", label: "Tasks", icon: CircleCheck, href: "/tasks", chord: "g t", count: "tasks" };
export const CALENDAR: NavItem = { id: "calendar", label: "Calendar", icon: Calendar, href: "/calendar", chord: "g c", keywords: ["events", "week"] };
export const UNIVERSITY: NavItem = { id: "university", label: "University", icon: GraduationCap, href: "/university", chord: "g u", keywords: ["courses"] };
export const PROJECTS: NavItem = { id: "projects", label: "Projects", icon: FolderKanban, href: "/projects", chord: "g p" };
export const LEARNING: NavItem = { id: "learning", label: "Learning", icon: BookOpen, href: "/learning", chord: "g l", keywords: ["skills"] };
export const CONTENT: NavItem = { id: "content", label: "Content", icon: Clapperboard, href: "/content", chord: "g o", keywords: ["videos"] };
export const FITNESS: NavItem = { id: "fitness", label: "Fitness", icon: Dumbbell, href: "/fitness", chord: "g f", keywords: ["workouts", "gym"] };
export const GOALS: NavItem = { id: "goals", label: "Goals & habits", icon: Target, href: "/goals", chord: "g g", keywords: ["habits"] };
export const REVIEW: NavItem = { id: "review", label: "Review", icon: ChartColumn, href: "/analytics", chord: "g r", keywords: ["analytics", "stats"] };
export const ASSISTANT: NavItem = { id: "assistant", label: "Assistant", icon: MessageSquare, href: "/ai", chord: "g a", keywords: ["chat"] };
export const MEMORY: NavItem = { id: "memory", label: "Memory", icon: BookBookmark, href: "/memory", chord: "g m" };
export const SETTINGS: NavItem = { id: "settings", label: "Settings", icon: Settings, href: "/settings", chord: "g s", keywords: ["preferences"] };

export type NavGroup = { id: string; label: string | null; items: NavItem[] };

/** Sidebar groups in order. The footer (Assistant, Memory, Settings) sits under the focus player. */
export const NAV_GROUPS: NavGroup[] = [
  { id: "top", label: null, items: [TODAY, INBOX, TASKS, CALENDAR] },
  { id: "areas", label: "Areas", items: [UNIVERSITY, PROJECTS, LEARNING, CONTENT, FITNESS] },
  { id: "direction", label: "Direction", items: [GOALS, REVIEW] },
];
export const NAV_FOOTER: NavItem[] = [ASSISTANT, MEMORY, SETTINGS];

/** All fourteen destinations, in sidebar order. */
export const ALL_NAV: NavItem[] = [...NAV_GROUPS.flatMap((g) => g.items), ...NAV_FOOTER];

/** Where the Assistant row points when there is no API key (§3.12). */
export const ASSISTANT_SETTINGS_HREF = "/settings#assistant";

/** The nav item a pathname belongs to ("/projects/3" is Projects). */
export function navFor(pathname: string | null): NavItem | null {
  if (!pathname) return null;
  if (pathname === "/") return TODAY;
  return ALL_NAV.find((n) => n.href && n.href !== "/" && (pathname === n.href || pathname.startsWith(`${n.href}/`))) ?? null;
}

/** True when `href` is the current route (or a child of it). */
export function isCurrent(href: string, pathname: string | null): boolean {
  if (!pathname) return false;
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
