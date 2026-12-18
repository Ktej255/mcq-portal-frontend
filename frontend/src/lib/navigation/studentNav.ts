import {
  Activity,
  BadgeIndianRupee,
  BarChart3,
  CalendarCheck,
  ClipboardCheck,
  Compass,
  Database,
  FileInput,
  FileSearch,
  FolderTree,
  Gauge,
  GitBranch,
  GraduationCap,
  LayoutDashboard,
  LibraryBig,
  ListChecks,
  Newspaper,
  RefreshCcw,
  Route,
  ShieldAlert,
  UploadCloud,
  type LucideIcon,
} from "lucide-react";

export const CANONICAL_STUDENT_HOME = "/upsc";

export type StudentNavItem = {
  name: string;
  href: string;
  icon: LucideIcon;
  locked?: boolean;
  match?: (pathname: string, tab: string | null) => boolean;
};

export type StudentNavSection = {
  label: string;
  items: StudentNavItem[];
};

export const operatorRoutes = new Set<string>([
  "/upsc/prelims-2026-audit",
  "/upsc/prelims-2026-audit-v2",
  "/upsc/prelims-2026-showcase",
  "/upsc/prelims-review-command",
  "/upsc/prelims-2027-strategy",
  "/upsc/readiness-audit",
  "/upsc/mcq-command",
  "/upsc/content-command",
  "/upsc/content-coverage",
  "/upsc/revision-command",
  "/upsc/geography/testing",
  "/upsc/geography/animation-studio",
  "/upsc/geography/continue",
  "/upsc/geography/intro",
  "/upsc/geography/pilot",
  "/upsc/geography/production-check",
  "/upsc/content-preview",
  "/upsc/question-bank",
  "/upsc/source-library",
]);

export const futureSubjectPrefixes: string[] = [];

export function isOperatorRoute(pathname: string) {
  if (operatorRoutes.has(pathname)) return true;
  for (const route of operatorRoutes) {
    if (pathname.startsWith(`${route}/`)) return true;
  }
  return futureSubjectPrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export const lockedSubjectNavItems: StudentNavItem[] = [
  { name: "Polity & Governance", href: "/upsc/polity-governance", icon: Compass, locked: true },
  { name: "Economy", href: "/upsc/economy", icon: Compass, locked: true },
  { name: "Environment", href: "/upsc/environment", icon: Compass, locked: true },
  { name: "History", href: "/upsc/history", icon: Compass, locked: true },
  { name: "Science & Tech", href: "/upsc/science-tech", icon: Compass, locked: true },
  { name: "Disaster Management", href: "/upsc/disaster-management", icon: Compass, locked: true },
  { name: "Internal Security & Society", href: "/upsc/internal-security-society", icon: Compass, locked: true },
];

/** Navigation shown to students (Method 1 focused Prelims + Results + Phase 2 Mains). */
export const studentNavSections: StudentNavSection[] = [
  {
    label: "Prelims 2027",
    items: [
      {
        name: "Assigned MCQs",
        href: "/simulation/lobby",
        icon: ClipboardCheck,
        match: (pathname) =>
          pathname.startsWith("/simulation") || pathname.startsWith("/exam"),
      },
      {
        name: "My Results",
        href: "/history",
        icon: BarChart3,
        match: (pathname) =>
          pathname.startsWith("/history") || pathname.startsWith("/reports"),
      },
      {
        name: "Mains (Phase 2)",
        href: "/upsc/answer-upload",
        icon: UploadCloud,
        locked: true,
        match: (pathname) => pathname.startsWith("/upsc/answer-upload"),
      },
    ],
  },
];

export const adminNavItems: StudentNavItem[] = [
  { name: "Admin Console", href: "/admin/dashboard", icon: LayoutDashboard },
  { name: "Launch Plan", href: "/admin/launch-plan", icon: CalendarCheck },
  { name: "Yearly Planner", href: "/upsc/yearly-planner", icon: FolderTree },
  { name: "Pricing", href: "/upsc/pricing", icon: BadgeIndianRupee },
  { name: "Syllabus/PYQ", href: "/upsc/source-library", icon: LibraryBig },
  { name: "Review Command", href: "/upsc/prelims-review-command", icon: GitBranch },
  { name: "Content Coverage", href: "/upsc/content-coverage", icon: Gauge },
  { name: "2027 Strategy", href: "/upsc/prelims-2027-strategy", icon: Route },
  { name: "2026 Showcase", href: "/upsc/prelims-2026-showcase", icon: BarChart3 },
  { name: "PYQ Import", href: "/admin/pyq-import", icon: FileInput },
  { name: "Current Affairs", href: "/upsc/current-affairs", icon: Newspaper },
  { name: "Feature Inventory", href: "/admin/feature-inventory", icon: ListChecks },
  { name: "Prelims V2", href: "/admin/prelims-audit-v2", icon: FileSearch },
  { name: "Current Affairs CMS", href: "/admin/cms", icon: Newspaper },
  { name: "Question Bank", href: "/admin/questions", icon: Database },
  { name: "Bulk Upload", href: "/admin/questions/bulk", icon: UploadCloud },
  { name: "Integrity Logs", href: "/admin/integrity", icon: ShieldAlert },
];
