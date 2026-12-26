import { apiClient } from './client';
import { ConfidenceLevel, QuestionStatus } from '@/lib/store/useExamStore';
import { normalizeConfidence, normalizeOptionId } from './contracts';

export interface TestMetadata {
  id: string;
  title: string;
  description: string;
  durationMinutes: number;
  totalQuestions?: number;
  maxScore?: number;
  canStart?: boolean;
  isLocked?: boolean;
  scheduledOpenAt?: string | null;
  createdAt?: string | null;
  subject: string;
  medium?: 'EN' | 'HI' | 'BILINGUAL' | string;
  userPreferredMedium?: 'EN' | 'HI' | string;
  testType?: 'SECTIONAL' | 'SATURDAY' | string;
  statusBadge?: 'LOCKED' | 'IN_PROGRESS' | 'ATTEMPTED' | 'NOT_ATTEMPTED' | string;
  attemptCount?: number;
  submittedCount?: number;
  lastAttemptId?: string | null;
  lastSubmittedAttemptId?: string | null;
  inProgressAttemptId?: string | null;
  remainingSeconds?: number | null;
  lastAttemptStatus?: 'IN_PROGRESS' | 'SUBMITTED' | null;
  lastAttemptDate?: string | null;
  lastScore?: number | null;
  lastAccuracy?: number | null;
  bestScore?: number | null;
  correctCount?: number | null;
  incorrectCount?: number | null;
  unattemptedCount?: number | null;
  correct_marks?: number;
  negative_marking_value?: number;
  is_active?: boolean;
  created_at?: string;
}

export interface QuestionData {
  id: string;
  textEn: string;
  textHi: string | null;
  subject: string;
  topic?: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  positiveMarks: number;
  negativeMarks: number;
  correct_option?: string;
  options: {
    id: string;
    textEn: string;
    textHi: string | null;
  }[];
}

export interface AttemptData {
  attemptId: string;
  testId: string;
  startTime: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED';
}

export interface SaveAnswerPayload {
  questionId: string;
  selectedOptionId: string | null;
  confidence: ConfidenceLevel | null;
  status: QuestionStatus;
  timeSpentSeconds: number;
  lastAction?: 'VISITED' | 'ANSWER_SELECTED' | 'CLEARED' | 'MARKED_FOR_REVIEW';
}

export interface ServerAnswer {
  questionId: string;
  selectedOption: string | null;
  confidence: ConfidenceLevel | null;
  markedForReview: boolean;
  timeSpentSeconds: number;
}

export interface AttemptState {
  attemptId: string;
  attemptNumber?: number;
  status: 'IN_PROGRESS' | 'CLOSED';
  remainingSeconds: number | null;
  answers: ServerAnswer[];
}

export function isAttemptClosedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('response' in error)) return false;
  return (error as { response?: { status?: number } }).response?.status === 409;
}

export type ExamQuestionResponseErrorKind = 'INVALID_RESPONSE' | 'EMPTY_QUESTION_BANK';

export class ExamQuestionResponseError extends Error {
  readonly kind: ExamQuestionResponseErrorKind;

  constructor(kind: ExamQuestionResponseErrorKind) {
    super(
      kind === 'EMPTY_QUESTION_BANK'
        ? 'No published questions are available for this test.'
        : 'The exam questions response was invalid.'
    );
    this.name = 'ExamQuestionResponseError';
    this.kind = kind;
  }
}

export class TestCatalogResponseError extends Error {
  constructor() {
    super("The available-tests response was invalid.");
    this.name = "TestCatalogResponseError";
  }
}

function isTestMetadata(value: unknown): value is TestMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" && Boolean(record.id.trim()) &&
    typeof record.title === "string" && Boolean(record.title.trim()) &&
    typeof record.subject === "string" && Boolean(record.subject.trim()) &&
    typeof record.durationMinutes === "number" && Number.isFinite(record.durationMinutes) && record.durationMinutes > 0 &&
    typeof record.totalQuestions === "number" && Number.isInteger(record.totalQuestions) && record.totalQuestions >= 0 &&
    typeof record.canStart === "boolean"
  );
}

function isQuestionData(value: unknown): value is QuestionData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const difficulty = record.difficulty;
  const options = record.options;

  return (
    typeof record.id === 'string' && Boolean(record.id.trim()) &&
    typeof record.textEn === 'string' && Boolean(record.textEn.trim()) &&
    (record.textHi === null || typeof record.textHi === 'string') &&
    typeof record.subject === 'string' && Boolean(record.subject.trim()) &&
    (record.topic === undefined || typeof record.topic === 'string') &&
    (difficulty === 'Easy' || difficulty === 'Medium' || difficulty === 'Hard') &&
    typeof record.positiveMarks === 'number' && Number.isFinite(record.positiveMarks) &&
    typeof record.negativeMarks === 'number' && Number.isFinite(record.negativeMarks) &&
    Array.isArray(options) && options.length > 0 && options.every(option => {
      if (!option || typeof option !== 'object' || Array.isArray(option)) return false;
      const optionRecord = option as Record<string, unknown>;
      return (
        typeof optionRecord.id === 'string' && Boolean(optionRecord.id.trim()) &&
        typeof optionRecord.textEn === 'string' && Boolean(optionRecord.textEn.trim()) &&
        (optionRecord.textHi === null || typeof optionRecord.textHi === 'string')
      );
    })
  );
}

export const examService = {
  getAvailableTests: async (): Promise<TestMetadata[]> => {
    const response = await apiClient.get('tests/available');
    const payload = response.data?.data ?? response.data;
    if (!Array.isArray(payload) || !payload.every(isTestMetadata)) {
      throw new TestCatalogResponseError();
    }
    return payload;
  },

  getTestById: async (testId: string): Promise<TestMetadata> => {
    const response = await apiClient.get(`tests/${testId}`);
    return response.data?.data ?? response.data;
  },

  startAttempt: async (testId: string): Promise<AttemptData> => {
    const response = await apiClient.post(`attempts/start`, { test_id: parseInt(testId) });
    const payload = response.data?.data ?? response.data;
    return {
      attemptId: String(payload?.attempt_id ?? payload?.attemptId ?? ''),
      testId: String(payload?.test?.id ?? testId),
      startTime: payload?.start_time ?? payload?.startTime ?? '',
      status: payload?.status ?? 'IN_PROGRESS',
    };
  },

  startSimulation: async (testId: string): Promise<AttemptData> => {
    const response = await apiClient.post(`simulation/start/${parseInt(testId)}`);
    const payload = response.data?.data ?? response.data;
    return {
      attemptId: String(payload?.attempt_id ?? payload?.attemptId ?? ''),
      testId: String(payload?.test?.id ?? testId),
      startTime: payload?.start_time ?? payload?.startTime ?? '',
      status: payload?.status === 'RESUMED' ? 'IN_PROGRESS' : (payload?.status ?? 'IN_PROGRESS'),
    };
  },

  getQuestions: async (testId: string): Promise<QuestionData[]> => {
    const response = await apiClient.get(`tests/${testId}/questions`);
    const payload = response.data?.data ?? response.data;
    if (!Array.isArray(payload) || !payload.every(isQuestionData)) {
      throw new ExamQuestionResponseError('INVALID_RESPONSE');
    }
    return payload;
  },

  getAttemptState: async (attemptId: string): Promise<AttemptState> => {
    const response = await apiClient.get(`attempts/${attemptId}/state`);
    const payload = response.data?.data ?? response.data;
    const remaining = payload?.remaining_seconds;
    return {
      attemptId: String(payload?.attempt_id ?? attemptId),
      attemptNumber: typeof payload?.attempt_number === 'number' ? payload.attempt_number : undefined,
      status: payload?.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'CLOSED',
      remainingSeconds: typeof remaining === 'number' && Number.isFinite(remaining) ? Math.max(0, remaining) : null,
      answers: Array.isArray(payload?.answers)
        ? payload.answers.map((answer: Record<string, unknown>) => ({
            questionId: String(answer.question_id),
            selectedOption: typeof answer.selected_option === 'string' ? answer.selected_option : null,
            confidence: typeof answer.confidence_level === 'string' ? answer.confidence_level as ConfidenceLevel : null,
            markedForReview: Boolean(answer.marked_for_review),
            timeSpentSeconds: Number(answer.time_taken_seconds) || 0,
          }))
        : [],
    };
  },

  saveAnswers: async (attemptId: string, answers: SaveAnswerPayload[]) => {
    const saveableAnswers = answers.filter(answer => {
      if (answer.status === 'NOT_VISITED') return false;
      if (answer.lastAction === 'VISITED') return false;
      return Boolean(answer.selectedOptionId) || answer.lastAction === 'CLEARED' || answer.lastAction === 'MARKED_FOR_REVIEW';
    });
    if (saveableAnswers.length === 0) return;

    const response = await apiClient.put(`attempts/${attemptId}/answers/bulk`, {
      answers: saveableAnswers.map(answer => ({
        question_id: parseInt(answer.questionId),
        selected_option: normalizeOptionId(answer.selectedOptionId),
        time_taken_seconds: answer.timeSpentSeconds,
        confidence_level: normalizeConfidence(answer.confidence),
        is_skipped: answer.status === 'UNANSWERED',
        marked_for_review: answer.status === 'MARKED_FOR_REVIEW' || answer.status === 'ANSWERED_AND_MARKED',
        clear_response: answer.lastAction === 'CLEARED',
      })),
    });
    return response.data?.data ?? response.data;
  },

  submitTest: async (attemptId: string) => {
    const response = await apiClient.post(`attempts/${attemptId}/submit`);
    return response.data?.data ?? response.data;
  }
};
