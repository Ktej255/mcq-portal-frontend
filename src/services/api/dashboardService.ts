import { apiClient } from './client';
import { normalizeReportPayload } from './contracts';

type ApiRecord = Record<string, unknown>;

const asRecord = (value: unknown): ApiRecord => (
  value && typeof value === 'object' ? value as ApiRecord : {}
);

const asNumber = (value: unknown, fallback = 0): number => (
  typeof value === 'number' && Number.isFinite(value) ? value : fallback
);

export interface DashboardSummary {
  totalTestsTaken: number;
  averageScore: number;
  recentTests: {
    attemptId: string;
    testTitle: string;
    score: number;
    maxScore: number;
    date: string;
  }[];
}

export interface PerformanceReport {
  attemptId?: string;
  totalScore: number;
  accuracy: number;
  correctCount: number;
  incorrectCount: number;
  unattemptedCount: number;
  totalQuestions: number;
  totalTime: number;
  subjectScores: { subject: string; score: number; total: number }[];
  confidenceAnalytics: { level: string; accuracy: number; count: number }[];
  topicWiseAnalysis: Record<string, { correct: number; incorrect: number; unattempted?: number; skipped?: number; total: number; time?: number }>;
  averageTimePerQuestion: number;
  generatedAt?: string;
  strengths: string[];
  weaknesses: string[];
  narrative?: string;
  behavioral_analysis?: ApiRecord;
  telemetry_summary?: ApiRecord;
  processingStatus?: 'PENDING' | 'COMPLETED' | 'FAILED' | string;
  processing_status?: 'PENDING' | 'COMPLETED' | 'FAILED' | string;
  truth_status?: 'VERIFIED' | 'FAILED' | 'UNVERIFIED';
  reliability_score?: number;
  errorTagSummary?: { tag: string; count: number; questions: number[] }[];
  revisionComparison?: {
    attemptNumber: number;
    totalAttempts: number;
    previousAttemptId: string | null;
    previousScore: number | null;
    previousAccuracy: number | null;
    scoreDelta: number | null;
    accuracyDelta: number | null;
    history: {
      attemptId: string;
      attemptNumber: number;
      date: string;
      totalScore: number;
      accuracy: number;
      correctCount: number;
      incorrectCount: number;
    }[];
  };
  report_version?: string;
  rendering_version?: string;
  evaluation_version?: string;
  telemetry_version?: string;
}

export interface ReportReadinessOptions {
  intervalMs?: number;
  timeoutMs?: number;
  onStatus?: (report: PerformanceReport, elapsedMs: number) => void;
}

export const isReportReadyForStudent = (report: PerformanceReport): boolean => {
  const processingStatus = report.processingStatus ?? report.processing_status;
  if (processingStatus === 'FAILED' || report.truth_status === 'FAILED') {
    return false;
  }
  const hasCounts =
    (Number(report.correctCount) || 0) +
      (Number(report.incorrectCount) || 0) +
      (Number(report.unattemptedCount) || 0) >
    0;
  return (
    processingStatus === 'COMPLETED' ||
    (hasCounts && Number.isFinite(Number(report.totalScore)) && Boolean(report.generatedAt))
  );
};

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export interface MistakeBankItem {
  questionId: number;
  questionNumber: number | null;
  testId: number;
  testTitle: string;
  subject: string;
  topic: string;
  difficulty: string;
  textEn: string;
  textHi: string | null;
  optionsEn: Record<string, string> | string[] | null;
  optionsHi: Record<string, string> | string[] | null;
  correctOption: string;
  selectedOption: string;
  confidenceLevel: string | null;
  timeTakenSeconds: number;
  explanationEn: string | null;
  explanationHi: string | null;
  selectedOptionDiagnosisEn: string | null;
  selectedOptionDiagnosisHi: string | null;
  fix: string | null;
  errorTags: string[];
  timesMissed: number;
  latestAttemptId: string;
  latestDate: string;
}

export interface MistakeBankResponse {
  preferredMedium: 'EN' | 'HI';
  summary: {
    unresolvedWrongCount: number;
    resolvedCount: number;
    sureShotMistakes: number;
    luckyGuessesCount: number;
    subjects: string[];
    tests: { id: number; title: string }[];
  };
  wrongItems: MistakeBankItem[];
  resolvedItems: MistakeBankItem[];
  luckyGuessItems: MistakeBankItem[];
}

export interface MultiPaperPatternsReport {
  paperCount: number;
  totalSubmittedCount: number;
  limit: number;
  overallAvgScore: number | null;
  overallAvgAccuracy: number | null;
  scoreTrend: {
    paperNumber: number;
    attemptId: string;
    testTitle: string;
    date: string;
    score: number;
    maxScore: number;
    accuracy: number;
    conceptErrors: number;
    factErrors: number;
    techniqueErrors: number;
    sureShotWrong: number;
    topMistakeTag: string | null;
  }[];
  conceptVsFactOverall: {
    conceptCount: number;
    factCount: number;
    techniqueCount: number;
    conceptPct: number;
    factPct: number;
    techniquePct: number;
  };
  conceptVsFactShift: {
    earlyPapersCount: number;
    recentPapersCount: number;
    early: { conceptPct: number; factPct: number; techniquePct: number };
    recent: { conceptPct: number; factPct: number; techniquePct: number };
  } | null;
  recurringMistakes: {
    tag: string;
    category: string;
    totalCount: number;
    papersAffected: number[];
    earlyPerPaper: number;
    recentPerPaper: number;
  }[];
  overcomeMistakes: {
    tag: string;
    category: string;
    totalCount: number;
    papersAffected: number[];
    earlyPerPaper: number;
    recentPerPaper: number;
    status: string;
  }[];
  topicImprovements?: {
    topic: string;
    earlyAccuracy: number;
    recentAccuracy: number;
  }[];
  persistentWeaknesses: {
    tag: string;
    category: string;
    totalCount: number;
    papersAffected: number[];
    earlyPerPaper: number;
    recentPerPaper: number;
    status: string;
  }[];
  confidenceTrend: {
    earlySureShotWrongPct: number | null;
    recentSureShotWrongPct: number | null;
    byLevel: { level: string; count: number; accuracy: number }[];
  } | null;
  boundaryNote: string;
}

export interface HistoryItem {
  attemptId: string;
  attemptNumber?: number;
  title: string;
  date: string;
  status: 'COMPLETED' | 'IN_PROGRESS' | 'ABANDONED';
  score: number | null;
  maxScore: number;
  accuracy: string;
}

export const dashboardService = {
  getSummary: async (): Promise<DashboardSummary> => {
    const response = await apiClient.get('dashboard/summary');
    const payload = response.data?.data ?? response.data;
    return {
      totalTestsTaken: payload?.totalTestsTaken ?? 0,
      averageScore: payload?.averageScore ?? 0,
      recentTests: payload?.recentTests ?? [],
    };
  },

  getHistory: async (): Promise<HistoryItem[]> => {
    const response = await apiClient.get('attempts/history');
    const payload = response.data?.data ?? response.data;
    if (!Array.isArray(payload)) return [];
    return payload.map((rawItem: unknown) => {
      const item = asRecord(rawItem);
      return {
        ...item,
        status: item.status === 'SUBMITTED' ? 'COMPLETED' : item.status,
      };
    }) as HistoryItem[];
  },

  getMistakeBank: async (): Promise<MistakeBankResponse> => {
    const response = await apiClient.get('reports/mistake-bank');
    return (response.data?.data ?? response.data) as MistakeBankResponse;
  },

  getReport: async (attemptId?: string): Promise<PerformanceReport> => {
    const url = attemptId ? `reports/${attemptId}` : 'reports/aggregate';
    const response = await apiClient.get(url);
    const payload = asRecord(response.data?.data ?? response.data ?? {});
    const rawTopicWiseAnalysis = asRecord(payload.topicWiseAnalysis ?? payload.topic_wise_analysis);
    const topicWiseAnalysis = Object.fromEntries(
      Object.entries(rawTopicWiseAnalysis).map(([topic, rawValue]) => {
        const value = asRecord(rawValue);
        return [topic, {
          correct: asNumber(value.correct),
          incorrect: asNumber(value.incorrect),
          unattempted: asNumber(value.unattempted ?? value.skipped),
          skipped: asNumber(value.skipped ?? value.unattempted),
          total: asNumber(value.total),
          time: asNumber(value.time),
        }];
      })
    );
    const subjectWise = payload.subjectWisePerformance ?? payload.subject_wise_performance ?? {};
    const confidenceRaw = payload.confidenceAnalytics ?? payload.confidence_analysis ?? [];
    const subjectScores = Array.isArray(payload.subjectScores)
      ? payload.subjectScores.map((rawItem: unknown) => {
          const item = asRecord(rawItem);
          return {
            subject: typeof item.subject === 'string' ? item.subject : 'General',
            score: asNumber(item.score),
            total: asNumber(item.total, asNumber(item.score)),
          };
        })
      : Object.entries(asRecord(subjectWise)).map(([subject, rawValue]) => {
        const value = asRecord(rawValue);
        return {
          subject,
          score: asNumber(value.correct),
          total: asNumber(value.total, asNumber(value.correct) + asNumber(value.incorrect) + asNumber(value.unattempted)),
        };
      });
    const confidenceAnalytics = Array.isArray(confidenceRaw)
      ? confidenceRaw.map((rawItem: unknown) => {
          const item = asRecord(rawItem);
          return {
            level: typeof item.level === 'string' ? item.level : 'UNKNOWN',
            accuracy: asNumber(item.accuracy),
            count: asNumber(item.count),
          };
        })
      : Object.entries(asRecord(confidenceRaw)).map(([level, rawValue]) => {
        const value = asRecord(rawValue);
        const total = asNumber(value.total);
        return {
          level,
          accuracy: total ? (asNumber(value.correct) / total) * 100 : 0,
          count: total,
        };
      });
    const strictReport = normalizeReportPayload(payload, attemptId);
    const totalScore = strictReport.totalScore;
    const accuracy = strictReport.accuracy;
    const strengths = Object.entries(topicWiseAnalysis)
      .filter(([, rawValue]) => {
        const value = asRecord(rawValue);
        const total = asNumber(value.total);
        return total && (asNumber(value.correct) / total) >= 0.7;
      })
      .map(([topic]) => topic);
    const weaknesses = Object.entries(topicWiseAnalysis)
      .filter(([, rawValue]) => {
        const value = asRecord(rawValue);
        const total = asNumber(value.total);
        return total && (asNumber(value.correct) / total) < 0.5;
      })
      .map(([topic]) => topic);
    const generatedAt = payload.generatedAt ?? payload.generated_at;
    const processingStatus = payload.processingStatus ?? payload.processing_status;
    const processingStatusSnake = payload.processing_status ?? payload.processingStatus;

    return {
      attemptId: String(payload.attemptId ?? payload.attempt_id ?? attemptId ?? ''),
      totalScore,
      accuracy,
      correctCount: strictReport.correctCount,
      incorrectCount: strictReport.incorrectCount,
      unattemptedCount: strictReport.unattemptedCount,
      totalQuestions: strictReport.totalQuestions,
      totalTime: asNumber(payload.totalTime ?? payload.total_time),
      subjectScores,
      confidenceAnalytics,
      topicWiseAnalysis,
      averageTimePerQuestion: asNumber(payload.averageTimePerQuestion ?? payload.average_time_per_question),
      generatedAt: typeof generatedAt === 'string' ? generatedAt : undefined,
      strengths,
      weaknesses,
      narrative: typeof payload.narrative === 'string' ? payload.narrative : undefined,
      behavioral_analysis: asRecord(payload.behavioral_analysis),
      telemetry_summary: asRecord(payload.telemetry_summary),
      processingStatus: typeof processingStatus === 'string' ? processingStatus : 'PENDING',
      processing_status: typeof processingStatusSnake === 'string' ? processingStatusSnake : 'PENDING',
      truth_status: payload.truth_status === 'VERIFIED' || payload.truth_status === 'FAILED' || payload.truth_status === 'UNVERIFIED' ? payload.truth_status : 'UNVERIFIED',
      reliability_score: asNumber(payload.reliability_score),
      errorTagSummary: Array.isArray(payload.errorTagSummary) ? (payload.errorTagSummary as PerformanceReport['errorTagSummary']) : [],
      revisionComparison: payload.revisionComparison && typeof payload.revisionComparison === 'object'
        ? (payload.revisionComparison as PerformanceReport['revisionComparison'])
        : undefined,
      report_version: typeof payload.report_version === 'string' ? payload.report_version : '1.0.0',
      rendering_version: typeof payload.rendering_version === 'string' ? payload.rendering_version : '1.0.0',
      evaluation_version: typeof payload.evaluation_version === 'string' ? payload.evaluation_version : '1.0.0',
      telemetry_version: typeof payload.telemetry_version === 'string' ? payload.telemetry_version : '1.0.0',
    };
  },

  getPatterns: async (limit = 10): Promise<MultiPaperPatternsReport> => {
    const response = await apiClient.get('reports/patterns', { params: { limit } });
    return (response.data?.data ?? response.data) as MultiPaperPatternsReport;
  },

  getReportReview: async (attemptId: string): Promise<Record<string, unknown>[]> => {
    const response = await apiClient.get(`reports/${attemptId}/review`);
    const payload = response.data?.data ?? response.data;
    return Array.isArray(payload) ? (payload as Record<string, unknown>[]) : [];
  },

  waitForReportReady: async (attemptId: string, options: ReportReadinessOptions = {}): Promise<PerformanceReport> => {
    const intervalMs = options.intervalMs ?? 1200;
    const timeoutMs = options.timeoutMs ?? 90000;
    const startedAt = Date.now();

    while (Date.now() - startedAt <= timeoutMs) {
      const report = await dashboardService.getReport(attemptId);
      const elapsedMs = Date.now() - startedAt;
      options.onStatus?.(report, elapsedMs);

      const processingStatus = report.processingStatus ?? report.processing_status;
      if (processingStatus === 'FAILED') {
        throw new Error(`Report integrity processing failed for attempt ${attemptId}.`);
      }

      if (isReportReadyForStudent(report)) {
        return report;
      }

      await wait(intervalMs);
    }

    throw new Error(`Timed out waiting for finalized report truth for attempt ${attemptId}.`);
  },

  getBehavioralAnalysis: async (attemptId: string) => {
    const response = await apiClient.get(`reports/${attemptId}/behavior`);
    return response.data?.data;
  },

  getEvolution: async (): Promise<ApiRecord> => {
    const response = await apiClient.get('dashboard/evolution');
    return response.data?.data;
  },

  getRecommendations: async (): Promise<ApiRecord> => {
    const response = await apiClient.get('dashboard/recommendations');
    return response.data?.data;
  },

  exportJourney: async (): Promise<ApiRecord> => {
    const response = await apiClient.get('dashboard/export-journey');
    return response.data?.data;
  }
};
