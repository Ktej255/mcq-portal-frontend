import { apiClient } from "@/services/api/client";

export type JourneyTopicStatus =
  | "STRONG"
  | "NEEDS_REVISION"
  | "WEAK_GAP"
  | "PLANNED"
  | "REMAINING";

export interface JourneyTopicItem {
  syllabusTopicId: number;
  topicSlug: string;
  unitTitleEn?: string;
  unitTitleHi?: string;
  titleEn: string;
  titleHi: string;
  status: JourneyTopicStatus;
  attemptedCount: number;
  correctCount: number;
  incorrectCount: number;
  accuracyPct: number | null;
  dominantGap: string | null;
  studentMarkedStudied: boolean;
  inWeeklyPlan?: boolean;
  isCustom?: boolean;
  isDynamic?: boolean;
  weekNumbers: number[];
  lastTestedAt: string | null;
}

export interface JourneyUnitGroup {
  unitTitleEn: string;
  unitTitleHi: string;
  coveredCount: number;
  plannedCount: number;
  topics: JourneyTopicItem[];
}

export interface JourneySubjectSummary {
  subjectSlug: string;
  titleEn: string;
  titleHi: string;
  paperTag?: string;
  officialNote?: string | null;
  totalTopics: number;
  masteredCount: number;
  needsRevisionCount: number;
  weakGapCount: number;
  plannedOnlyCount: number;
  remainingCount: number;
  selfStudiedCount: number;
  coveredCount: number;
  coveragePct: number;
  masteryPct: number;
  plannedPct: number;
  accuracyPct: number | null;
  attemptedQuestions: number;
  correctQuestions: number;
  conceptErrors: number;
  factErrors: number;
  techniqueErrors: number;
  dominantGap: string | null;
  topics: JourneyTopicItem[];
  units?: JourneyUnitGroup[];
}

export interface JourneyWeakArea {
  syllabusTopicId: number;
  subjectSlug: string;
  subjectTitleEn: string;
  subjectTitleHi: string;
  titleEn: string;
  titleHi: string;
  status: JourneyTopicStatus;
  accuracyPct: number | null;
  attemptedCount: number;
  correctCount: number;
  incorrectCount: number;
  dominantGap: string | null;
  isCarryForward: boolean;
}

export interface JourneyPaceInfo {
  status: "AHEAD" | "ON_TRACK" | "BEHIND" | "UPCOMING" | "NO_PLAN" | string;
  label: string;
  studyDayOfFive: number;
  expectedByToday: number;
  completedCount: number;
  delta: number;
}

export interface JourneySuggestedTopic {
  syllabusTopicId: number;
  subjectSlug: string;
  subjectTitleEn: string;
  subjectTitleHi: string;
  unitTitleEn: string;
  unitTitleHi: string;
  titleEn: string;
  titleHi: string;
  reason: string;
}

export interface JourneyWeekTopicItem {
  planTopicId: number;
  syllabusTopicId: number;
  subjectSlug: string;
  subjectTitleEn: string;
  subjectTitleHi: string;
  titleEn: string;
  titleHi: string;
  isCarryForward: boolean;
  studentMarkedStudied: boolean;
  studentMarkedAt: string | null;
  status: JourneyTopicStatus;
  attemptedCount: number;
  correctCount: number;
  accuracyPct: number | null;
  dominantGap: string | null;
}

export interface JourneyWeekCard {
  planId: number;
  weekNumber: number;
  weekStartDate: string | null;
  weekEndDate: string | null;
  mentorNote: string | null;
  linkedTestId: number | null;
  linkedTestTitle: string | null;
  linkedTestMedium: string | null;
  plannedTopics: JourneyWeekTopicItem[];
  pace?: JourneyPaceInfo;
  weekSummary: {
    totalPlanned: number;
    strongCount: number;
    needsRevisionCount: number;
    weakGapCount: number;
    notTestedCount: number;
    selfStudiedCount: number;
    achievedTestedCount?: number;
  };
  mcqOutcome: {
    submitted: boolean;
    attemptCount: number;
    latestAttemptId: number | null;
    latestScore: number | null;
    maxScore: number | null;
    latestAccuracy: number | null;
    latestSubmittedAt: string | null;
  };
  mainsOutcome: {
    status: string;
    label: string;
  };
}

export interface StudentJourneyResponse {
  student: {
    userId: number;
    fullName: string;
    email: string;
    preferredMedium?: string;
    optionalSubject?: string | null;
  };
  overall: {
    totalTopics: number;
    masteredCount: number;
    needsRevisionCount: number;
    weakGapCount: number;
    coveredCount: number;
    plannedOnlyCount: number;
    remainingCount: number;
    selfStudiedCount: number;
    coveragePct: number;
    masteryPct: number;
    plannedPct: number;
    overallAccuracy: number | null;
    attemptedQuestions: number;
    correctQuestions: number;
    submittedAttemptsCount: number;
    prelimsTargetDate: string;
    weeksToPrelims: number;
    currentWeeklyPace: number;
    estimatedWeeksToFinish: number | null;
  };
  subjects: JourneySubjectSummary[];
  weakAreas: JourneyWeakArea[];
  suggestedNextTopics?: JourneySuggestedTopic[];
  weeks: JourneyWeekCard[];
}

export interface AdminJourneyMetaTopic {
  id: number;
  topicSlug: string;
  unitTitleEn?: string;
  unitTitleHi?: string;
  titleEn: string;
  titleHi: string;
  isCustom?: boolean;
  isDynamic?: boolean;
}

export interface AdminJourneyMetaSubject {
  subjectSlug: string;
  titleEn: string;
  titleHi: string;
  paperTag?: string;
  officialNote?: string | null;
  ownerScope?: string;
  topics: AdminJourneyMetaTopic[];
}

export interface AdminJourneyMetaStudent {
  userId: number | null;
  email: string;
  fullName: string;
  mediums: string[];
  optionalSubject?: string | null;
}

export interface AdminJourneyMetaTest {
  id: number;
  title: string;
  medium: string;
  testType?: string;
}

export interface AdminJourneyMetaResponse {
  subjects: AdminJourneyMetaSubject[];
  students: AdminJourneyMetaStudent[];
  tests: AdminJourneyMetaTest[];
}

export interface AdminWeeklyPlanTopicRow {
  syllabusTopicId: number;
  subjectTitleEn: string;
  titleEn: string;
  titleHi: string;
  isCarryForward: boolean;
  studentMarkedStudied: boolean;
}

export interface AdminWeeklyPlanRow {
  id: number;
  studentEmail: string;
  studentName: string;
  weekNumber: number;
  weekStartDate: string | null;
  weekEndDate: string | null;
  linkedTestId: number | null;
  linkedTestTitle: string | null;
  linkedTestMedium: string | null;
  mentorNote: string | null;
  topics: AdminWeeklyPlanTopicRow[];
}

export const journeyService = {
  getMyJourney: async (): Promise<StudentJourneyResponse> => {
    const res = await apiClient.get("journey/me");
    return (res.data?.data ?? res.data) as StudentJourneyResponse;
  },

  addCustomTopic: async (payload: {
    subjectSlug: string;
    unitTitle?: string;
    title: string;
  }): Promise<{ syllabusTopicId: number; titleEn: string }> => {
    const res = await apiClient.post("journey/custom-topics", payload);
    return (res.data?.data ?? res.data) as { syllabusTopicId: number; titleEn: string };
  },

  saveMyPlan: async (payload: {
    weekNumber: number;
    weekStartDate?: string;
    syllabusTopicIds: number[];
  }): Promise<{ planId: number; addedCount: number; totalCount: number }> => {
    const res = await apiClient.post("journey/my-plan", payload);
    return (res.data?.data ?? res.data) as {
      planId: number;
      addedCount: number;
      totalCount: number;
    };
  },

  toggleTopicStudied: async (
    planTopicId: number,
  ): Promise<{ planTopicId: number; studentMarkedStudied: boolean }> => {
    const res = await apiClient.post(`journey/plan-topics/${planTopicId}/toggle-studied`);
    return (res.data?.data ?? res.data) as {
      planTopicId: number;
      studentMarkedStudied: boolean;
    };
  },

  getAdminMeta: async (): Promise<AdminJourneyMetaResponse> => {
    const res = await apiClient.get("admin/journey/meta");
    return (res.data?.data ?? res.data) as AdminJourneyMetaResponse;
  },

  listAdminPlans: async (): Promise<AdminWeeklyPlanRow[]> => {
    const res = await apiClient.get("admin/journey/plans");
    return (res.data?.data ?? res.data) as AdminWeeklyPlanRow[];
  },

  upsertAdminPlans: async (payload: {
    studentEmails: string[];
    weekNumber: number;
    weekStartDate: string;
    weekEndDate?: string | null;
    linkedTestId?: number | null;
    mentorNote?: string | null;
    syllabusTopicIds: number[];
    carryForwardTopicIds?: number[];
  }): Promise<{ planIds: number[]; topicCount: number }> => {
    const res = await apiClient.post("admin/journey/plans", payload);
    return (res.data?.data ?? res.data) as { planIds: number[]; topicCount: number };
  },

  deleteAdminPlan: async (planId: number): Promise<{ deletedId: number }> => {
    const res = await apiClient.delete(`admin/journey/plans/${planId}`);
    return (res.data?.data ?? res.data) as { deletedId: number };
  },
};
