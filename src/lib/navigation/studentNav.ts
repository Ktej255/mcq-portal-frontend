import {
  AlertTriangle,
  ClipboardList,
  BadgeIndianRupee,
  BookOpen,
  BarChart3,
  CalendarCheck,
  CalendarPlus,
  CheckSquare,
  ClipboardCheck,
  Compass,
  Database,
  Eye,
  FileInput,
  FileSearch,
  FileSignature,
  FolderTree,
  Gauge,
  GitBranch,
  Inbox,
  LayoutDashboard,
  Leaf,
  LibraryBig,
  Mail,
  Newspaper,
  Route,
  Search,
  Sparkles,
  UploadCloud,
  UserCheck,
  type LucideIcon,
} from "lucide-react";

import type { ExamCode } from "@/lib/exams/examRoutes";

export const CANONICAL_STUDENT_HOME = "/upsc";

export type StudentNavItem = {
  name: string;
  href: string;
  icon: LucideIcon;
  slug?: string;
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
  "/upsc/geography/intro",
  "/upsc/content-preview",
  "/upsc/question-bank",
  "/upsc/source-library",
]);

export const futureSubjectPrefixes: string[] = [];

export function practiceHrefFor(isAdmin: boolean, subjectSlug = "geography", adminHref?: string) {
  if (isAdmin) return adminHref ?? `/upsc/question-bank?subject=${subjectSlug}`;
  return `/upsc/${subjectSlug || "geography"}/lms/practice`;
}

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

const primarySubjectSlugs = new Set(["geography"]);

export function subjectNavItemsFor(
  subjects: { slug: string; name: string; exam?: string }[] | null,
  exam: ExamCode = "upsc",
): StudentNavItem[] {
  if (exam !== "upsc") {
    return (subjects ?? []).map((s) => ({
      name: s.name.replace(new RegExp(`^${exam}\\s+`, "i"), ""),
      slug: s.slug,
      href: `/${exam}/${s.slug}/lms`,
      icon: Compass,
      locked: true,
    }));
  }
  if (!subjects || subjects.length === 0) return lockedSubjectNavItems;
  const fromApi: StudentNavItem[] = subjects
    .filter((s) => !primarySubjectSlugs.has(s.slug))
    .map((s) => ({ name: s.name, href: `/upsc/${s.slug}`, icon: Compass, locked: true }));
  const isUpsc = subjects.every((s) => !s.exam || s.exam === "upsc");
  if (!isUpsc) return fromApi;
  const known = new Set(lockedSubjectNavItems.map((item) => item.href));
  return [...lockedSubjectNavItems, ...fromApi.filter((item) => !known.has(item.href))];
}

/** Navigation shown to students (Journey + Prelims MCQs + Results + My Mistakes + Mains). */
export const studentNavSections: StudentNavSection[] = [
  {
    label: "Prelims 2027",
    items: [
      {
        name: "Study Partner",
        href: "/partner",
        icon: Sparkles,
        match: (pathname) => pathname.startsWith("/partner"),
      },
      {
        name: "My Journey",
        href: "/journey",
        icon: Route,
        match: (pathname) => pathname.startsWith("/journey"),
      },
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
        name: "My Mistakes",
        href: "/mistakes",
        icon: AlertTriangle,
        match: (pathname) => pathname.startsWith("/mistakes"),
      },
      {
        name: "Mains Writing",
        href: "/mains-writing",
        icon: FileSignature,
        match: (pathname) =>
          pathname.startsWith("/mains-writing") || pathname.startsWith("/upsc/answer-upload"),
      },
      {
        name: "Monthly Report",
        href: "/monthly-report",
        icon: CalendarCheck,
        match: (pathname) => pathname.startsWith("/monthly-report"),
      },
    ],
  },
];

export function studentNavSectionsFor(exam: ExamCode): StudentNavSection[] {
  if (exam === "upsc") return studentNavSections;
  const base = `/${exam}`;
  return [
    {
      label: "Study",
      items: [
        { name: "Home", href: base, icon: CalendarCheck, match: (pathname) => pathname === base },
        {
          name: "Study",
          href: `${base}/study`,
          icon: Search,
          match: (pathname) => pathname.startsWith(`${base}/study`),
        },
        {
          name: "My books",
          href: `${base}/books`,
          icon: BookOpen,
          match: (pathname) => pathname.startsWith(`${base}/books`),
        },
        {
          name: "Wellbeing",
          href: `${base}/wellbeing`,
          icon: Leaf,
          match: (pathname) => pathname.startsWith(`${base}/wellbeing`),
        },
      ],
    },
  ];
}

export const adminNavItems: StudentNavItem[] = [
  { name: "Content Ingest", href: "/admin/content-ingest", icon: UploadCloud },
  { name: "Student Monitor", href: "/admin/students", icon: Eye },
  { name: "Partner Insights", href: "/admin/partner-insights", icon: Sparkles },
  { name: "Mains Console", href: "/admin/mains", icon: FileSignature },
  { name: "Completion Matrix", href: "/admin/completion", icon: CheckSquare },
  { name: "Paper Generator", href: "/admin/generator", icon: Sparkles },
  { name: "Weekly Plans", href: "/admin/weekly-plans", icon: CalendarPlus },
  { name: "Admin Console", href: "/admin/dashboard", icon: LayoutDashboard },
  { name: "Yearly Planner", href: "/upsc/yearly-planner", icon: FolderTree },
  { name: "Pricing", href: "/upsc/pricing", icon: BadgeIndianRupee },
  { name: "Syllabus/PYQ", href: "/upsc/source-library", icon: LibraryBig },
  { name: "Review Command", href: "/upsc/prelims-review-command", icon: GitBranch },
  { name: "Content Coverage", href: "/upsc/content-coverage", icon: Gauge },
  { name: "2027 Strategy", href: "/upsc/prelims-2027-strategy", icon: Route },
  { name: "2026 Showcase", href: "/upsc/prelims-2026-showcase", icon: BarChart3 },
  { name: "PYQ Import", href: "/admin/pyq-import", icon: FileInput },
  { name: "Current Affairs", href: "/upsc/current-affairs", icon: Newspaper },
  { name: "Current Affairs CMS", href: "/admin/cms", icon: Newspaper },
  { name: "Prelims V2", href: "/admin/prelims-audit-v2", icon: FileSearch },
  { name: "Tests", href: "/admin/tests", icon: ClipboardList },
  { name: "Question Bank", href: "/admin/questions", icon: Database },
  { name: "Bulk Upload", href: "/admin/questions/bulk", icon: UploadCloud },
  { name: "Leads", href: "/admin/leads", icon: Mail },
  { name: "Beta access", href: "/admin/beta-access", icon: UserCheck },
  { name: "Content studio", href: "/admin/content", icon: BookOpen },
  { name: "Content requests", href: "/admin/content-requests", icon: Inbox },
];
