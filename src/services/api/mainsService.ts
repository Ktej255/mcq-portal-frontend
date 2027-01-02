import { apiClient } from './client';

export interface MainsReadiness {
  storageReady: boolean;
  hotTierReady: boolean;
  coldArchiveReady: boolean;
  aiReady: boolean;
  geminiReady: boolean;
  openrouterFallbackReady: boolean;
  freeTierPrivacyNotice: boolean;
  evalPromptVersion: string;
}

export interface MainsAssignmentSummary {
  id: number;
  title: string;
  track: 'DAILY_1' | 'WEEKEND_10' | 'OPTIONAL' | string;
  subject: string;
  gsPaper: string;
  medium: string;
  preferredMedium?: 'EN' | 'HI';
  scheduledDate: string | null;
  status: string;
  totalQuestions: number;
  submittedCount: number;
  evaluatedCount: number;
  queuedCount: number;
  totalMarksAwarded: number | null;
  totalMaxMarks: number | null;
  createdAt: string | null;
}

export interface MainsPage {
  id: number;
  submissionId: number | null;
  assignmentId: number;
  pageOrder: number;
  contentType: string;
  sizeBytes: number;
  storageBackend: string;
  archivedAt: string | null;
  aiSuggestedQNumber: number | null;
  aiMatchConfidence: string | null;
  aiMismatchWarning: string | null;
  uploadedAt: string | null;
  imageUrl: string;
}

export interface MainsPillarScore {
  score: number;
  max: number;
  note: string;
}

export interface MainsAnnotation {
  page_order: number;
  zone: 'TOP' | 'UPPER_MID' | 'LOWER_MID' | 'BOTTOM' | string;
  code: 'KT' | 'AD' | 'F' | 'D' | 'OK' | string;
  short_note: string;
  phrase_hint?: string;
}

export interface MainsReportJson {
  marks_awarded: number | null;
  max_marks: number;
  demand_met_pct: number | null;
  est_word_count: number | null;
  ocr_text?: string;
  ocr_confidence?: string;
  diagram_status?: string;
  pillar_scores?: {
    demand?: MainsPillarScore;
    structure?: MainsPillarScore;
    content?: MainsPillarScore;
    conclusion?: MainsPillarScore;
  };
  demand_vs_delivered?: { part: string; addressed: string; note: string }[];
  basic_check?: {
    intro_body_conclusion?: string;
    word_limit_note?: string;
    grammar_spelling_errors?: string[];
    readability_note?: string;
  };
  advanced_check?: {
    conceptual_gaps?: string[];
    factual_gaps?: string[];
    missing_dimensions?: string[];
    model_answer_gap?: string;
  };
  diagram_verdict?: {
    status?: string;
    observation?: string;
    suggested_visual?: string;
  };
  top_fixes?: string[];
  upgraded_intro?: string;
  upgraded_conclusion?: string;
  annotations?: MainsAnnotation[];
}

export interface MainsEvaluation {
  id: number;
  submissionId: number;
  marksAwarded: number | null;
  maxMarks: number;
  demandMetPct: number | null;
  estWordCount: number | null;
  diagramStatus: string | null;
  evalPromptVersion: string;
  providerUsed: string | null;
  report: MainsReportJson;
  overridden: boolean;
  overrideNote: string | null;
  overriddenAt: string | null;
  createdAt: string | null;
}

export interface MainsSubmission {
  id: number;
  assignmentId: number;
  questionId: number;
  status: string;
  medium: string;
  ocrText: string | null;
  ocrConfidence: string | null;
  writingSeconds: number | null;
  providerUsed: string | null;
  evalPromptVersion: string;
  errorMessage: string | null;
  retryCount: number;
  submittedAt: string | null;
  evaluatedAt: string | null;
  pages: MainsPage[];
  evaluation: MainsEvaluation | null;
}

export interface MainsQuestion {
  id: number;
  qNumber: number;
  questionTextEn: string;
  questionTextHi: string | null;
  directive: string | null;
  maxMarks: number;
  wordLimit: number;
  topicLabel: string | null;
  hasModelAnswer: boolean;
  submission: MainsSubmission | null;
}

export interface MainsAssignmentDetail {
  id: number;
  title: string;
  track: string;
  subject: string;
  gsPaper: string;
  medium: string;
  preferredMedium?: 'EN' | 'HI';
  scheduledDate: string | null;
  questions: MainsQuestion[];
  unassignedPages: MainsPage[];
  dailyEvalQuota?: {
    usedToday: number;
    dailyLimit: number | null;
    remainingToday: number | null;
    unlimited: boolean;
  };
}

export interface MainsProgress {
  totalEvaluated: number;
  avgScorePct: number | null;
  avgDemandMetPct: number | null;
  diagramUsedCount: number;
  trend: {
    submissionId: number;
    marksAwarded: number | null;
    maxMarks: number;
    scorePct: number;
    demandMetPct: number | null;
    diagramStatus: string | null;
    date: string | null;
  }[];
}

export async function compressAnswerImage(file: File, maxDim = 1600, quality = 0.78): Promise<File> {
  if (typeof window === 'undefined' || !file.type.startsWith('image/')) return file;
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          const base = file.name.replace(/\.[^.]+$/, '') || 'page';
          resolve(new File([blob], `${base}.jpg`, { type: 'image/jpeg' }));
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export const mainsService = {
  getReadiness: async (): Promise<MainsReadiness> => {
    const { data } = await apiClient.get('mains/readiness');
    return data;
  },
  getAssignments: async (): Promise<MainsAssignmentSummary[]> => {
    const { data } = await apiClient.get('mains/assignments');
    return data.assignments ?? [];
  },
  getAssignmentDetail: async (id: number): Promise<MainsAssignmentDetail> => {
    const { data } = await apiClient.get(`mains/assignments/${id}`);
    return data;
  },
  getProgress: async (): Promise<MainsProgress> => {
    const { data } = await apiClient.get('mains/progress');
    return data;
  },
  uploadQuestionPage: async (
    assignmentId: number,
    questionId: number,
    file: File,
    medium: string,
    onProgress?: (pct: number, phase: 'compressing' | 'uploading' | 'processing') => void
  ): Promise<{ page?: MainsPage; pages?: MainsPage[]; uploadedCount?: number; submissionId: number }> => {
    onProgress?.(5, 'compressing');
    const compressed = await compressAnswerImage(file);
    const form = new FormData();
    form.append('image', compressed);
    form.append('medium', medium);
    onProgress?.(12, 'uploading');
    const { data } = await apiClient.post(
      `mains/assignments/${assignmentId}/questions/${questionId}/pages`,
      form,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => {
          if (evt.total && evt.total > 0) {
            const pct = Math.min(95, Math.round((evt.loaded / evt.total) * 100));
            onProgress?.(Math.max(12, pct), pct >= 95 ? 'processing' : 'uploading');
          }
        },
      }
    );
    onProgress?.(100, 'processing');
    return data;
  },
  uploadBulkPages: async (
    assignmentId: number,
    files: File[],
    autoSort: boolean,
    medium: string,
    onProgress?: (pct: number, phase: 'compressing' | 'uploading' | 'processing') => void
  ): Promise<{ uploadedCount: number; sortStatus: string; sortError: string | null; pages: MainsPage[] }> => {
    const form = new FormData();
    onProgress?.(4, 'compressing');
    for (let i = 0; i < files.length; i++) {
      const compressed = await compressAnswerImage(files[i]);
      form.append('images', compressed);
      onProgress?.(Math.round(((i + 1) / files.length) * 15), 'compressing');
    }
    form.append('auto_sort', String(autoSort));
    form.append('medium', medium);
    const { data } = await apiClient.post(
      `mains/assignments/${assignmentId}/bulk-pages`,
      form,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => {
          if (evt.total && evt.total > 0) {
            const pct = 15 + Math.round((evt.loaded / evt.total) * 75);
            onProgress?.(Math.min(92, pct), pct >= 90 ? 'processing' : 'uploading');
          }
        },
      }
    );
    onProgress?.(100, 'processing');
    return data;
  },
  reassignPage: async (
    pageId: number,
    questionId: number,
    logTypo = false,
    reason?: string
  ): Promise<{ page: MainsPage }> => {
    const { data } = await apiClient.post(`mains/pages/${pageId}/reassign`, {
      questionId,
      logTypo,
      reason,
    });
    return data;
  },
  deletePage: async (pageId: number): Promise<void> => {
    await apiClient.delete(`mains/pages/${pageId}`);
  },
  fetchPageBlobUrl: async (pageId: number): Promise<string> => {
    const resp = await apiClient.get(`mains/pages/${pageId}/image`, { responseType: 'blob' });
    return URL.createObjectURL(resp.data);
  },
  submitQuestion: async (
    assignmentId: number,
    questionId: number,
    payload: { medium: string; writingSeconds?: number; ocrOverrideText?: string }
  ): Promise<MainsSubmission> => {
    const { data } = await apiClient.post(
      `mains/assignments/${assignmentId}/questions/${questionId}/submit`,
      payload
    );
    return data.submission;
  },
  retrySubmission: async (submissionId: number): Promise<MainsSubmission> => {
    const { data } = await apiClient.post(`mains/submissions/${submissionId}/retry`);
    return data.submission;
  },
  submitFeedback: async (payload: {
    assignmentId?: number;
    submissionId?: number;
    pageId?: number;
    category: string;
    medium?: string;
    aiOutputSnippet?: string;
    correctedValue?: string;
    note: string;
  }): Promise<void> => {
    await apiClient.post('mains/feedback', payload);
  },
};
