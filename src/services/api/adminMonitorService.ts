import { apiClient } from "@/services/api/client";
import type { PerformanceReport } from "@/services/api/dashboardService";

export interface ConceptVsFactBreakdownItem {
  tag: string;
  category: "CONCEPT" | "FACT" | "TECHNIQUE" | "OTHER";
  count: number;
  questions: number[];
}

export interface ConceptVsFactSummary {
  primaryGap: "NO_DATA" | "CONCEPT_HEAVY" | "FACT_HEAVY" | "TECHNIQUE_HEAVY" | "BALANCED_MIX";
  verdict: string;
  conceptCount: number;
  factCount: number;
  techniqueCount: number;
  otherCount: number;
  totalErrors: number;
  conceptPct: number;
  factPct: number;
  techniquePct: number;
  breakdown: ConceptVsFactBreakdownItem[];
}

export interface MonitorAssignedTest {
  testId: number;
  title: string;
  medium: string;
  totalQuestions: number;
}

export interface MonitorAttemptSummary {
  attemptId: number;
  attemptNumber: number;
  testId: number;
  testTitle: string;
  medium: string;
  status: "IN_PROGRESS" | "SUBMITTED" | string;
  isLive: boolean;
  startTime: string | null;
  endTime: string | null;
  lastEventAt: string | null;
  answeredCount: number;
  totalQuestions: number;
  score: number | null;
  maxScore: number;
  accuracy: number | null;
  correctCount: number | null;
  incorrectCount: number | null;
  unattemptedCount: number | null;
  avgTimePerQuestion: number | null;
  totalTimeSeconds: number;
  tabSwitches: number;
  fullscreenExits: number;
  focusBlurs: number;
  idleEvents: number;
  integrityFlags: number;
  processingStatus: string | null;
  conceptVsFact: ConceptVsFactSummary | null;
}

export interface MonitorStudent {
  userId: number | null;
  fullName: string;
  email: string;
  role: string;
  hasLoggedIn: boolean;
  firstSeenAt: string | null;
  lastActiveAt: string | null;
  status: "LIVE" | "IN_PROGRESS" | "SUBMITTED" | "LOGGED_IN" | "NOT_LOGGED_IN";
  isLive: boolean;
  assignedTests: MonitorAssignedTest[];
  totalTabSwitches: number;
  totalFullscreenExits: number;
  totalIntegrityFlags: number;
  attempts: MonitorAttemptSummary[];
}

export interface StudentMonitorResponse {
  serverTime: string;
  includeAdmins: boolean;
  summary: {
    totalStudents: number;
    activeNow: number;
    inProgressAttempts: number;
    submittedAttempts: number;
    notLoggedIn: number;
    totalTabSwitches: number;
    totalFullscreenExits: number;
    totalIntegrityFlags: number;
  };
  students: MonitorStudent[];
}

export interface IntegrityTimelineEvent {
  timestamp: string | null;
  eventType: string;
  severity: "HIGH" | "MEDIUM" | "LOW" | "INFO";
  questionNumber: number | null;
  detail: string;
  durationSeconds: number | null;
}

export interface QuestionPacingRow {
  questionId: number;
  questionNumber: number | null;
  subject: string;
  topic: string;
  difficulty: string;
  selectedOption: string | null;
  isCorrect: boolean | null;
  confidenceLevel: string | null;
  markedForReview: boolean;
  timeTakenSeconds: number;
}

export interface AdminAttemptDetailResponse {
  student: {
    userId: number;
    fullName: string;
    email: string | null;
    firstSeenAt: string | null;
  };
  attempt: {
    attemptId: number;
    attemptNumber: number;
    totalAttemptsForTest: number;
    testId: number;
    testTitle: string;
    medium: string;
    status: string;
    startTime: string | null;
    endTime: string | null;
    lastEventAt: string | null;
    answeredCount: number;
    totalQuestions: number;
    avgTimePerQuestion: number;
  };
  integritySummary: {
    tabSwitches: number;
    fullscreenExits: number;
    focusBlurs: number;
    idleEvents: number;
    totalIntegrityFlags: number;
    totalEventsRecorded: number;
  };
  integrityTimeline: IntegrityTimelineEvent[];
  questionPacing: QuestionPacingRow[];
  conceptVsFact: ConceptVsFactSummary;
  report: PerformanceReport | null;
  review: Record<string, unknown>[];
}

export const adminMonitorService = {
  getStudentMonitor: async (includeAdmins = false): Promise<StudentMonitorResponse> => {
    const response = await apiClient.get("admin/student-monitor", {
      params: { include_admins: includeAdmins },
    });
    return (response.data?.data ?? response.data) as StudentMonitorResponse;
  },

  getAttemptDetail: async (attemptId: number): Promise<AdminAttemptDetailResponse> => {
    const response = await apiClient.get(`admin/attempts/${attemptId}/detail`);
    return (response.data?.data ?? response.data) as AdminAttemptDetailResponse;
  },
};
