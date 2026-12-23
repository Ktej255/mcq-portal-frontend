"use client";

import React, { useEffect, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useExamStore, ConfidenceLevel } from '@/lib/store/useExamStore';
import { useTimerStore } from '@/lib/store/useTimerStore';
import { useAutoSave } from '@/lib/hooks/useAutoSave';
import { useQuestionTimer } from '@/lib/hooks/useQuestionTimer';
import { useSessionRecovery } from '@/lib/hooks/useSessionRecovery';
import { ExamHeader } from '@/components/exam/ExamHeader';
import { QuestionPalette } from '@/components/exam/QuestionPalette';
import { ConfidenceSelector } from '@/components/exam/ConfidenceSelector';
import { BilingualText } from '@/components/shared/BilingualText';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { ChevronLeft, ChevronRight, Bookmark, RotateCcw, Target, Cloud, CloudOff, AlertTriangle, CheckCircle2, Menu, RefreshCw } from 'lucide-react';

import { useExamIntegrity } from '@/lib/hooks/useExamIntegrity';
import { examService, AttemptState, ExamQuestionResponseError, isAttemptClosedError, QuestionData, TestMetadata } from '@/services/api/examService';
import { dashboardService, PerformanceReport } from '@/services/api/dashboardService';
import { revisionService } from '@/services/api/revisionService';
import { eventsService } from '@/services/api/eventsService';
import { normalizeOptionId, normalizeConfidence } from '@/services/api/contracts';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { FeedbackModal } from '@/components/exam/FeedbackModal';
import { ProtectedRoute } from '@/components/shared/ProtectedRoute';

function ExamInterface() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { testId } = params;
  const attemptId = searchParams.get('attemptId');

  const { currentQuestionIndex, setCurrentQuestion, visitQuestion, answers, setAnswer, markForReview, clearResponse } = useExamStore();
  const { timeLeft } = useTimerStore();

  const attemptIdNum = attemptId ? parseInt(attemptId, 10) : null;
  const timerKey = attemptId ? `attempt-${attemptId}` : `test-${String(testId)}`;
  const { warningsCount, isWarningVisible, lastViolation, dismissWarning, requestFullscreen } = useExamIntegrity();
  const { clearSnapshot } = useSessionRecovery(attemptIdNum);
  const submitInFlight = useRef(false);
  const [reportProcessingAttemptId, setReportProcessingAttemptId] = useState<string | null>(null);
  const [attemptNumber, setAttemptNumber] = useState<number | null>(null);
  const [reportProcessingStatus, setReportProcessingStatus] = useState('Scoring reconciliation queued');
  const [reportProcessingError, setReportProcessingError] = useState<string | null>(null);
  const { isSaving, saveError } = useAutoSave(attemptId, Boolean(reportProcessingAttemptId));

  const [questions, setQuestions] = useState<QuestionData[]>([]);
  const [testMetadata, setTestMetadata] = useState<TestMetadata | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);

  useEffect(() => {
    if (!testId) return;
    let cancelled = false;

    const fetchExamData = async () => {
      try {
        let qData: QuestionData[];
        let tData: TestMetadata;
        let attemptState: AttemptState | null = null;

        if (testId === 'revision') {
          const rawMode =
            typeof window !== 'undefined'
              ? new URLSearchParams(window.location.search).get('mode')
              : null;
          const allowedModes = new Set([
            'recovery',
            'mistakes',
            'weak_topic',
            'high_confidence_mistake',
          ]);
          const drillMode =
            rawMode && allowedModes.has(rawMode) ? rawMode : 'recovery';
          const drillMeta: Record<string, { title: string; description: string }> = {
            high_confidence_mistake: {
              title: 'Overconfidence Trap Drill',
              description: 'Targeted drill on questions missed with high confidence.',
            },
            mistakes: {
              title: 'Mistake Recovery Drill',
              description: 'Focused reinforcement of recent exam mistakes.',
            },
            weak_topic: {
              title: 'Weak Topic Drill',
              description: 'Targeted reinforcement of priority weak topics.',
            },
            recovery: {
              title: 'Rapid Recovery Drill',
              description: 'Focused reinforcement of recent mistakes.',
            },
          };
          const selectedMeta = drillMeta[drillMode] ?? drillMeta.recovery;
          qData = await revisionService.getRapidDrill(drillMode) as unknown as QuestionData[];
          tData = {
            id: 'revision',
            title: selectedMeta.title,
            description: selectedMeta.description,
            durationMinutes: 10,
            subject: 'General',
            correct_marks: 1.0,
            negative_marking_value: 0.33,
            is_active: true,
            created_at: new Date().toISOString()
          };
        } else {
          const [resQ, resT, resState] = await Promise.all([
            examService.getQuestions(testId as string),
            examService.getTestById(testId as string),
            attemptId ? examService.getAttemptState(attemptId) : Promise.resolve(null),
          ]);
          qData = resQ;
          tData = resT;
          attemptState = resState;
        }
        if (cancelled) return;

        if (attemptState?.status === 'CLOSED') {
          router.replace(`/reports?attemptId=${attemptId}`);
          return;
        }

        if (!Array.isArray(qData)) {
          throw new ExamQuestionResponseError('INVALID_RESPONSE');
        }
        if (qData.length === 0) {
          throw new ExamQuestionResponseError('EMPTY_QUESTION_BANK');
        }

        const store = useExamStore.getState();
        const questionIds = qData.map(q => String(q.id));
        const storeQuestionIds = Object.keys(store.answers);
        const isStale =
          questionIds.some(id => !storeQuestionIds.includes(id)) ||
          (testId === 'revision' && storeQuestionIds.length !== questionIds.length);
        const activeAttemptId = attemptId || null;

        if (store.testId !== testId || store.attemptId !== activeAttemptId || isStale) {
          store.initializeTest(testId as string, questionIds, activeAttemptId);
        }

        if (attemptState) {
          if (typeof attemptState.attemptNumber === 'number') setAttemptNumber(attemptState.attemptNumber);
          const optionIdFor = (questionId: string, letter: string | null) => {
            if (!letter) return null;
            const options = qData.find(q => q.id === questionId)?.options ?? [];
            return options.find(option => {
              try {
                return normalizeOptionId(option.id) === letter;
              } catch {
                return false;
              }
            })?.id ?? null;
          };
          const restored = useExamStore.getState().hydrateFromServer(
            attemptState.answers.map(answer => ({
              questionId: answer.questionId,
              selectedOptionId: optionIdFor(answer.questionId, answer.selectedOption),
              confidence: answer.confidence,
              markedForReview: answer.markedForReview,
              timeSpentSeconds: answer.timeSpentSeconds,
            }))
          );
          if (restored > 0) {
            toast.info(
              `Welcome back. ${restored} saved ${restored === 1 ? 'answer was' : 'answers were'} restored.`,
              { duration: 6000, icon: <RefreshCw className="w-4 h-4" /> }
            );
          }
        }

        const timer = useTimerStore.getState();
        if (attemptState) {
          if (attemptState.remainingSeconds !== null) {
            timer.setDeadline(timerKey, attemptState.remainingSeconds);
          } else {
            timer.clear();
          }
        } else {
          timer.setDeadline(timerKey, (tData.durationMinutes || 60) * 60);
        }

        setQuestions(qData);
        setTestMetadata(tData);
      } catch (err) {
        if (cancelled) return;
        console.error("Failed to fetch exam data:", err);
        setError(err instanceof ExamQuestionResponseError ? err.message : "Failed to load exam questions.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchExamData();
    return () => {
      cancelled = true;
    };
  }, [testId, attemptId, timerKey, router]);

  useEffect(() => {
    if (!attemptId) return;
    eventsService.init(attemptId);
    return () => eventsService.stop(attemptId);
  }, [attemptId]);

  useEffect(() => {
    if (questions[currentQuestionIndex] && attemptId) {
      eventsService.record({
        event_type: 'QUESTION_VIEWED',
        question_id: parseInt(questions[currentQuestionIndex].id, 10)
      }, attemptId);
    }
  }, [currentQuestionIndex, questions, attemptId]);

  useEffect(() => {
    if (lastViolation && attemptId) {
      eventsService.record({
        event_type: lastViolation.includes('Fullscreen') ? 'FULLSCREEN_EXIT' : 'TAB_SWITCH',
        payload: { violation: lastViolation }
      }, attemptId);
    }
  }, [lastViolation, attemptId]);

  const question = questions[currentQuestionIndex];
  const currentAnswer = question ? answers[question.id] : null;

  useEffect(() => {
    if (question?.id) {
      visitQuestion(question.id);
    }
  }, [question?.id, visitQuestion]);

  const flushQuestionTime = useQuestionTimer(question?.id, Boolean(reportProcessingAttemptId));

  if (loading) return (
    <div className="flex flex-col h-screen items-center justify-center space-y-4">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
      <p className="text-muted-foreground animate-pulse">Initializing secure exam environment...</p>
    </div>
  );

  if (error) return (
    <div className="flex flex-col h-screen items-center justify-center text-center p-4">
      <p className="text-red-500 mb-4">{error}</p>
      <Button onClick={() => window.location.reload()}>Retry</Button>
    </div>
  );

  if (!question) return (
    <div className="flex flex-col h-screen items-center justify-center text-center p-4">
      <p className="text-red-500 mb-4">The selected exam question is unavailable.</p>
      <Button onClick={() => window.location.reload()}>Retry</Button>
    </div>
  );

  const handleNext = () => {
    if (currentQuestionIndex < questions.length - 1) {
      setCurrentQuestion(currentQuestionIndex + 1);
    }
  };

  const handlePrevious = () => {
    if (currentQuestionIndex > 0) {
      setCurrentQuestion(currentQuestionIndex - 1);
    }
  };

  const handleSubmit = async ({ timeUp = false }: { timeUp?: boolean } = {}) => {
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    try {
      if (testId === 'revision') {
        const payload = questions.map(q => {
          const ans = answers[q.id];
          const sel = normalizeOptionId(ans?.selectedOptionId);
          const exp = normalizeOptionId(q.correct_option);
          const isCorrect = Boolean(sel && exp && sel === exp);
          return {
            question_id: parseInt(q.id, 10),
            is_correct: isCorrect
          };
        });

        await revisionService.bulkComplete(payload);
        toast.success("Recovery Drill Completed! Your mastery has been updated.");
        router.push('/revision');
        return;
      }

      if (attemptId) {
        setShowReview(false);
        setReportProcessingAttemptId(attemptId);
        setReportProcessingStatus(timeUp ? 'Time is up. Submitting your answers' : 'Final answer sync in progress');
        setReportProcessingError(null);
        try {
          flushQuestionTime();
          await examService.saveAnswers(attemptId, Object.values(useExamStore.getState().answers));
        } catch (saveErr) {
          if (!isAttemptClosedError(saveErr)) throw saveErr;
          toast.info("Time was already up, so the answers saved before the deadline were submitted.");
        }
        await examService.submitTest(attemptId);
        setReportProcessingStatus('Preparing your report');
        await dashboardService.waitForReportReady(attemptId, {
          onStatus: (report: PerformanceReport) => {
            const processingStatus = report.processingStatus ?? report.processing_status ?? 'PENDING';
            setReportProcessingStatus(
              processingStatus === 'PENDING'
                ? 'Telemetry verification and cognitive analysis running'
                : 'Truth verification complete'
            );
          }
        });
        clearSnapshot();
        toast.success(timeUp ? "Time is up. Your test was submitted." : "Forensic report generated.");
        router.push(`/reports?attemptId=${attemptId}`);
      } else {
        router.push('/dashboard');
      }
    } catch (err: unknown) {
      console.error("Submission failed:", err);
      if (attemptId) {
        try {
          const existing = await dashboardService.getReport(attemptId);
          const hasCounts =
            (Number(existing.correctCount) || 0) +
              (Number(existing.incorrectCount) || 0) +
              (Number(existing.unattemptedCount) || 0) >
            0;
          if (
            existing.processingStatus === 'COMPLETED' ||
            existing.processing_status === 'COMPLETED' ||
            (hasCounts && Boolean(existing.generatedAt))
          ) {
            clearSnapshot();
            toast.success("Your report is ready.");
            router.push(`/reports?attemptId=${attemptId}`);
            return;
          }
        } catch {
          // Truly not generated yet — fall through to honest retry UI.
        }
      }
      setReportProcessingError("Report generation did not complete. Please retry from this screen.");
      toast.error("Failed to submit test. Please check your connection and try again.");
    } finally {
      submitInFlight.current = false;
    }
  };

  const handleTimeUp = () => {
    if (testId !== 'revision') {
      toast.warning("Time is up. Submitting your answers now.");
    }
    void handleSubmit({ timeUp: true });
  };

  const handleOptionChange = (optionId: string) => {
    const conf = currentAnswer?.confidence || 'EDUCATED_GUESS';
    setAnswer(question.id, optionId, conf);

    if (attemptId) {
      eventsService.record({
        event_type: 'ANSWER_CHANGED',
        question_id: parseInt(question.id, 10),
        payload: { option_id: normalizeOptionId(optionId), old_id: normalizeOptionId(currentAnswer?.selectedOptionId) }
      }, attemptId);
    }
  };

  const handleConfidenceSelect = (level: ConfidenceLevel) => {
    setAnswer(question.id, currentAnswer?.selectedOptionId || null, level);
    if (attemptId) {
      eventsService.record({
        event_type: 'CONFIDENCE_SELECTED',
        question_id: parseInt(question.id, 10),
        payload: { level: normalizeConfidence(level) }
      }, attemptId);
    }
  };

  if (reportProcessingAttemptId) {
    return (
      <ReportProcessingScreen
        attemptNumber={attemptNumber}
        status={reportProcessingStatus}
        error={reportProcessingError}
        onRetry={() => {
          setReportProcessingError(null);
          void handleSubmit();
        }}
      />
    );
  }

  return (
    <div className="flex flex-col h-screen bg-background">
      <div className="sticky top-0 z-50 flex flex-col">
        {isWarningVisible && (
          <div className="bg-destructive text-destructive-foreground p-3 flex justify-between items-center z-[100] animate-in slide-in-from-top duration-300">
            <div className="flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 animate-pulse" />
              <span className="font-semibold text-xs sm:text-sm">
                Integrity Warning: {lastViolation || "Suspicious activity detected"}. ({warningsCount})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={dismissWarning} className="hover:bg-white/10 h-8 px-2 text-xs">
                Acknowledge
              </Button>
            </div>
          </div>
        )}

        <ExamHeader
          timerKey={timerKey}
          testName={testMetadata?.title || "Exam in Progress"}
          totalQuestions={questions.length}
          onSubmit={() => setShowReview(true)}
          onTimeUp={handleTimeUp}
          onRequestFullscreen={requestFullscreen}
          showLanguageSwitcher={false}
          mediumLabel={
            (testMetadata as (TestMetadata & { medium?: string }) | null)?.medium === 'BILINGUAL' ||
            (Boolean(question.textEn) && Boolean(question.textHi))
              ? 'Bilingual (हिन्दी | English)'
              : (testMetadata as (TestMetadata & { medium?: string }) | null)?.medium === 'HI' ||
                  (testMetadata?.title || '').toLowerCase().includes('hindi')
                ? 'Hindi Medium'
                : 'English Medium'
          }
        />
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 flex flex-col min-w-0 bg-background relative">
          <div className="xl:hidden fixed bottom-24 right-6 z-40">
            <Button
              size="icon"
              onClick={() => setMobilePaletteOpen(true)}
              className="w-14 h-14 rounded-full shadow-2xl bg-primary text-primary-foreground border-4 border-white dark:border-zinc-900"
            >
              <Menu className="w-6 h-6" />
            </Button>
          </div>

          {mobilePaletteOpen && (
            <div className="fixed inset-0 z-[180] xl:hidden">
              <button
                type="button"
                aria-label="Close question navigator"
                className="absolute inset-0 bg-black/45"
                onClick={() => setMobilePaletteOpen(false)}
              />
              <aside className="absolute right-0 top-0 h-full w-[min(88vw,380px)] bg-background shadow-2xl border-l">
                <div className="flex items-center justify-between border-b p-4">
                  <h2 className="text-lg font-bold">Question Navigator</h2>
                  <Button variant="ghost" size="sm" onClick={() => setMobilePaletteOpen(false)}>Close</Button>
                </div>
                <div className="h-[calc(100%-65px)] overflow-y-auto p-3">
                  <QuestionPalette
                    questionIds={questions.map(q => q.id)}
                    onQuestionSelect={(idx) => {
                      setCurrentQuestion(idx);
                      setMobilePaletteOpen(false);
                    }}
                  />
                </div>
              </aside>
            </div>
          )}

          <div className="flex-1 overflow-y-auto bg-[#fcf9f2] p-3 sm:p-4 md:p-5">
            <div className="w-full h-full flex flex-col rounded-2xl border border-[#e2ddd1] bg-white shadow-sm overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ece7dc] bg-[#faf8f3] px-4 sm:px-6 py-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Badge variant="secondary" className="h-7 px-2.5 text-xs font-bold bg-[#1a3a2a] text-white rounded-md shrink-0">
                    Q{currentQuestionIndex + 1} / {questions.length}
                  </Badge>
                  <span className="text-sm font-semibold text-[#13251d] truncate">{question.subject}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Badge variant="outline" className="text-[11px] font-bold border-emerald-200 text-emerald-700 bg-emerald-50">
                    +{question.positiveMarks}
                  </Badge>
                  <Badge variant="outline" className="text-[11px] font-bold border-rose-200 text-rose-700 bg-rose-50">
                    −{question.negativeMarks}
                  </Badge>
                  <Badge className={cn(
                    "text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full",
                    question.difficulty === 'Hard' ? 'bg-rose-600 text-white' :
                    question.difficulty === 'Medium' ? 'bg-amber-600 text-white' :
                    'bg-[#1d9e75] text-white'
                  )}>
                    {question.difficulty}
                  </Badge>
                  {saveError ? (
                    <span className="text-[11px] font-semibold text-rose-700 flex items-center gap-1 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md">
                      <CloudOff className="w-3 h-3" /> Pending Sync
                    </span>
                  ) : isSaving ? (
                    <span className="text-[11px] font-semibold text-[#5b665f] flex items-center gap-1 bg-white border border-[#d6d0c2] px-2 py-0.5 rounded-md">
                      <Cloud className="w-3 h-3 animate-pulse" /> Saving…
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                      <Cloud className="w-3 h-3" /> Saved
                    </span>
                  )}
                </div>
              </div>

              {(() => {
                const isBilingual =
                  (testMetadata as (TestMetadata & { medium?: string }) | null)?.medium === 'BILINGUAL' ||
                  (Boolean(question.textEn?.trim()) && Boolean(question.textHi?.trim()));
                const letters = ['A', 'B', 'C', 'D'];
                const hindiLetters = ['क', 'ख', 'ग', 'घ'];

                if (isBilingual) {
                  return (
                    <div className="flex-1 flex flex-col min-h-0">
                      <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#e2ddd1] min-h-0">
                        <div className="p-4 sm:p-5 overflow-y-auto flex flex-col gap-3.5 bg-[#fffdf9]">
                          <div className="flex items-center justify-between border-b border-[#ece7dc] pb-2 shrink-0">
                            <span className="text-[11px] font-bold uppercase tracking-widest text-[#1a3a2a]">
                              हिन्दी संस्करण
                            </span>
                            <span className="text-[10px] font-semibold text-[#5b665f]">
                              Click either side to select
                            </span>
                          </div>
                          <div className="font-sans text-[14.5px] md:text-[15px] font-medium leading-[1.65] text-[#13251d]">
                            <BilingualText textHi={question.textHi || question.textEn} singleLanguage="HI" />
                          </div>
                          <RadioGroup
                            value={currentAnswer?.selectedOptionId || ''}
                            onValueChange={handleOptionChange}
                            className="space-y-2 mt-1"
                          >
                            {question.options.map((opt, idx) => {
                              const isSelected = currentAnswer?.selectedOptionId === opt.id;
                              return (
                                <Label
                                  key={`hi-${opt.id}`}
                                  htmlFor={`hi-${opt.id}`}
                                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'border-[#1a3a2a] bg-[#eef5f1]'
                                      : 'border-[#ddd7ca] bg-white hover:border-[#8aa597] hover:bg-[#f8f6f1]'
                                  }`}
                                >
                                  <RadioGroupItem value={opt.id} id={`hi-${opt.id}`} className="mt-1 shrink-0" />
                                  <div className="flex items-start gap-2 flex-1 min-w-0 font-sans text-[13.5px] md:text-[14px] font-normal leading-[1.45] text-[#13251d]">
                                    <span
                                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-bold ${
                                        isSelected ? 'bg-[#1a3a2a] text-white' : 'bg-[#f1ede4] text-[#4a564f]'
                                      }`}
                                    >
                                      {hindiLetters[idx] ?? letters[idx]}
                                    </span>
                                    <div className="flex-1 min-w-0">
                                      <BilingualText textHi={opt.textHi || opt.textEn} singleLanguage="HI" />
                                    </div>
                                  </div>
                                </Label>
                              );
                            })}
                          </RadioGroup>
                        </div>

                        <div className="p-4 sm:p-5 overflow-y-auto flex flex-col gap-3.5 bg-white">
                          <div className="flex items-center justify-between border-b border-[#ece7dc] pb-2 shrink-0">
                            <span className="text-[11px] font-bold uppercase tracking-widest text-[#1a3a2a]">
                              English Version
                            </span>
                            <span className="text-[10px] font-semibold text-[#5b665f]">
                              Synced with Hindi
                            </span>
                          </div>
                          <div className="font-sans text-[14.5px] md:text-[15px] font-medium leading-[1.65] text-[#13251d]">
                            <BilingualText textEn={question.textEn || question.textHi} singleLanguage="EN" />
                          </div>
                          <RadioGroup
                            value={currentAnswer?.selectedOptionId || ''}
                            onValueChange={handleOptionChange}
                            className="space-y-2 mt-1"
                          >
                            {question.options.map((opt, idx) => {
                              const isSelected = currentAnswer?.selectedOptionId === opt.id;
                              return (
                                <Label
                                  key={`en-${opt.id}`}
                                  htmlFor={`en-${opt.id}`}
                                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'border-[#1a3a2a] bg-[#eef5f1]'
                                      : 'border-[#ddd7ca] bg-white hover:border-[#8aa597] hover:bg-[#f8f6f1]'
                                  }`}
                                >
                                  <RadioGroupItem value={opt.id} id={`en-${opt.id}`} className="mt-1 shrink-0" />
                                  <div className="flex items-start gap-2 flex-1 min-w-0 font-sans text-[13.5px] md:text-[14px] font-normal leading-[1.45] text-[#13251d]">
                                    <span
                                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-bold ${
                                        isSelected ? 'bg-[#1a3a2a] text-white' : 'bg-[#f1ede4] text-[#4a564f]'
                                      }`}
                                    >
                                      {letters[idx]}
                                    </span>
                                    <div className="flex-1 min-w-0">
                                      <BilingualText textEn={opt.textEn || opt.textHi} singleLanguage="EN" />
                                    </div>
                                  </div>
                                </Label>
                              );
                            })}
                          </RadioGroup>
                        </div>
                      </div>

                      <div className="border-t border-[#e2ddd1] bg-[#f8f6f1] px-4 sm:px-5 py-2.5 shrink-0">
                        {currentAnswer?.selectedOptionId ? (
                          <ConfidenceSelector
                            selected={currentAnswer.confidence}
                            onSelect={handleConfidenceSelect}
                          />
                        ) : (
                          <p className="text-xs font-medium text-[#5b665f]">
                            Select an option on either the Hindi or English side to tag your confidence (<strong className="text-[#13251d]">Sure Shot</strong>, <strong className="text-[#13251d]">50/50</strong>, <strong className="text-[#13251d]">Only 1 Option Known</strong>, or <strong className="text-[#13251d]">Blind Guess</strong>).
                          </p>
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#ece7dc] min-h-0">
                    <div className="lg:col-span-6 p-4 sm:p-6 overflow-y-auto">
                      <div className="font-sans text-[15px] md:text-[16px] font-medium leading-[1.68] text-[#13251d]">
                        <BilingualText
                          textEn={question.textEn}
                          textHi={question.textHi}
                          hybridContainerClassName="space-y-4"
                          className="block"
                        />
                      </div>
                    </div>
                    <div className="lg:col-span-6 p-4 sm:p-5 flex flex-col justify-between gap-4 overflow-y-auto bg-[#fdfcf9]">
                      <RadioGroup
                        value={currentAnswer?.selectedOptionId || ''}
                        onValueChange={handleOptionChange}
                        className="space-y-2.5"
                      >
                        {question.options.map((opt, idx) => {
                          const isSelected = currentAnswer?.selectedOptionId === opt.id;
                          return (
                            <Label
                              key={opt.id}
                              htmlFor={opt.id}
                              className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                                isSelected
                                  ? 'border-[#1a3a2a] bg-[#eef5f1]'
                                  : 'border-[#ddd7ca] bg-white hover:border-[#8aa597] hover:bg-[#f8f6f1]'
                              }`}
                            >
                              <RadioGroupItem value={opt.id} id={opt.id} className="mt-1 shrink-0" />
                              <div className="flex items-start gap-2.5 flex-1 min-w-0 font-sans text-[14px] md:text-[15px] font-normal leading-[1.5] text-[#13251d]">
                                <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${isSelected ? 'bg-[#1a3a2a] text-white' : 'bg-[#f1ede4] text-[#4a564f]'}`}>{letters[idx]}</span>
                                <div className="flex-1 min-w-0">
                                  <BilingualText
                                    textEn={opt.textEn}
                                    textHi={opt.textHi}
                                    className="font-normal"
                                  />
                                </div>
                              </div>
                            </Label>
                          );
                        })}
                      </RadioGroup>
                      <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-3.5 shrink-0">
                        {currentAnswer?.selectedOptionId ? (
                          <ConfidenceSelector
                            selected={currentAnswer.confidence}
                            onSelect={handleConfidenceSelect}
                          />
                        ) : (
                          <p className="text-xs font-medium text-[#5b665f]">
                            Select an option above to tag your confidence (<strong className="text-[#13251d]">Sure Shot</strong>, <strong className="text-[#13251d]">50/50</strong>, <strong className="text-[#13251d]">Only 1 Option Known</strong>, or <strong className="text-[#13251d]">Blind Guess</strong>).
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          <div className="sticky bottom-0 border-t border-[#e2ddd1] bg-white px-4 py-2.5 z-30 shrink-0">
            <div className="w-full flex items-center justify-between gap-2 sm:gap-4">
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => clearResponse(question.id)}
                  disabled={!currentAnswer?.selectedOptionId && currentAnswer?.status !== 'MARKED_FOR_REVIEW'}
                  className="h-11 px-3 sm:px-4"
                >
                  <RotateCcw className="w-4 h-4 sm:mr-2" />
                  <span className="hidden sm:inline">Clear</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    markForReview(question.id);
                    if (attemptId) {
                      eventsService.record({
                        event_type: 'REVIEW_MARKED',
                        question_id: parseInt(question.id, 10),
                        payload: { status: true }
                      }, attemptId);
                    }
                    if (currentQuestionIndex < questions.length - 1) {
                      handleNext();
                    } else {
                      setShowReview(true);
                    }
                  }}
                  className="h-11 px-3 sm:px-4 bg-purple-100 text-purple-700 hover:bg-purple-200 border-purple-200"
                >
                  <Bookmark className="w-4 h-4 sm:mr-2" />
                  <span className="hidden sm:inline">Review & Next</span>
                </Button>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handlePrevious}
                  disabled={currentQuestionIndex === 0}
                  className="h-11 px-3 sm:px-4"
                >
                  <ChevronLeft className="w-4 h-4 sm:mr-2" />
                  <span className="hidden sm:inline">Prev</span>
                </Button>

                {currentQuestionIndex === questions.length - 1 ? (
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => setShowReview(true)}
                    className="h-11 px-5 sm:px-8 bg-[#1a3a2a] hover:bg-[#10291d] text-white font-bold"
                  >
                    <CheckCircle2 className="w-4 h-4 mr-2" />
                    SUBMIT ATTEMPT
                  </Button>
                ) : (
                  <Button
                    variant="default"
                    size="sm"
                    onClick={handleNext}
                    className="h-11 px-5 sm:px-8 bg-[#1a3a2a] hover:bg-[#10291d] text-white font-bold"
                  >
                    Next
                    <ChevronRight className="w-4 h-4 ml-2" />
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="w-72 border-l border-[#e2ddd1] hidden xl:block bg-white shrink-0">
          <QuestionPalette
            questionIds={questions.map(q => q.id)}
            onQuestionSelect={(idx) => setCurrentQuestion(idx)}
          />
        </div>
      </div>

      {showReview && (
        <ExamReviewOverlay
          questions={questions}
          answers={answers}
          onBack={() => setShowReview(false)}
          timeLeft={timeLeft}
          onNavigate={(idx) => {
            setCurrentQuestion(idx);
            setShowReview(false);
          }}
          onSubmit={() => handleSubmit()}
        />
      )}

      <FeedbackModal
        isOpen={feedbackModalOpen}
        onClose={() => setFeedbackModalOpen(false)}
        questionId={question.id}
        testId={testId as string}
      />
    </div>
  );
}

export default function LegacyExamPage() {
  return (
    <ProtectedRoute>
      <ExamInterface />
    </ProtectedRoute>
  );
}

function ReportProcessingScreen({
  attemptNumber,
  status,
  error,
  onRetry,
}: {
  attemptNumber: number | null;
  status: string;
  error: string | null;
  onRetry: () => void;
}) {
  const steps = [
    'scoring reconciliation',
    'telemetry verification',
    'cognitive analysis',
    'recommendation generation',
  ];

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#fcf9f2] p-6 text-center font-sans">
      <div className="w-full max-w-xl space-y-6 rounded-2xl border border-[#e2ddd1] bg-white p-8 shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#e7f5ee] text-[#1a3a2a]">
          <RefreshCw className="h-7 w-7 animate-spin" />
        </div>
        <div className="space-y-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#1d9e75]">Attempt #{attemptNumber ?? 1}</p>
          <h1 className="text-2xl font-black tracking-tight text-[#13251d]">
            Preparing Your In-Depth Report
          </h1>
          <p className="text-sm font-medium text-[#5b665f]">{status}</p>
        </div>
        <div className="grid gap-2.5 text-left sm:grid-cols-2">
          {steps.map(step => (
            <div key={step} className="flex items-center gap-2.5 rounded-xl border border-[#ece7dc] bg-[#f8f6f1] px-3.5 py-3">
              <div className="h-2 w-2 rounded-full bg-[#1d9e75]" />
              <span className="text-xs font-bold capitalize text-[#13251d]">{step}</span>
            </div>
          ))}
        </div>
        {error && (
          <div className="space-y-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700 dark:border-rose-900 dark:bg-rose-950/20">
            <p className="text-sm font-bold">{error}</p>
            <Button onClick={onRetry} variant="outline" className="rounded-xl font-bold">
              Retry Report Generation
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function ExamReviewOverlay({
  questions,
  answers,
  onBack,
  timeLeft,
  onNavigate,
  onSubmit
}: {
  questions: QuestionData[],
  answers: ReturnType<typeof useExamStore.getState>['answers'],
  onBack: () => void,
  timeLeft: number,
  onNavigate: (idx: number) => void,
  onSubmit: () => Promise<void>
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const answerValues = Object.values(answers);
  const visited = answerValues.filter(a => a.status !== 'NOT_VISITED').length;
  const attempted = answerValues.filter(a => a.status === 'ANSWERED' || a.status === 'ANSWERED_AND_MARKED').length;
  const unattempted = answerValues.filter(a => a.status === 'UNANSWERED' || a.status === 'MARKED_FOR_REVIEW').length;
  const notVisited = questions.length - visited;
  const stats = {
    total: questions.length,
    attempted,
    unattempted,
    notVisited,
    progress: questions.length ? Math.round((visited / questions.length) * 100) : 0,
    marked: answerValues.filter(a => a.status === 'MARKED_FOR_REVIEW' || a.status === 'ANSWERED_AND_MARKED').length,
  };

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handleFinalSubmit = async () => {
    setSubmitting(true);
    const attemptId = new URLSearchParams(window.location.search).get('attemptId');
    if (attemptId) {
      eventsService.record({ event_type: 'SUBMIT_CLICKED' }, attemptId);
      await eventsService.flush(attemptId);
    }
    await onSubmit();
    setSubmitting(false);
  };

  return (
    <div className="fixed inset-0 z-[200] bg-background flex flex-col animate-in fade-in zoom-in-95 duration-200">
      <div className="border-b p-4 flex items-center justify-between bg-zinc-50 dark:bg-zinc-950">
        <h2 className="text-xl font-bold">Exam Final Review</h2>
        <Button variant="ghost" onClick={onBack}>Back to Exam</Button>
      </div>

      <div className="flex-1 overflow-y-auto p-6 md:p-12">
        <div className="max-w-5xl mx-auto space-y-12">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border bg-white p-4 shadow-sm dark:bg-zinc-900">
              <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Time Remaining</p>
              <p className="mt-2 font-mono text-3xl font-black">{formatTime(timeLeft)}</p>
            </div>
            <div className="rounded-xl border bg-white p-4 shadow-sm dark:bg-zinc-900">
              <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Visited Progress</p>
              <p className="mt-2 text-3xl font-black">{stats.progress}%</p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                <div className="h-full bg-blue-600 transition-all" style={{ width: `${stats.progress}%` }} />
              </div>
            </div>
            <div className="rounded-xl border bg-white p-4 shadow-sm dark:bg-zinc-900">
              <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Not Visited</p>
              <p className="mt-2 text-3xl font-black">{stats.notVisited}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-6 rounded-2xl bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800">
              <p className="text-sm text-blue-600 dark:text-blue-400 font-medium">Total</p>
              <p className="text-3xl font-bold">{stats.total}</p>
            </div>
            <div className="p-6 rounded-2xl bg-green-50 dark:bg-green-900/20 border border-green-100 dark:border-green-800">
              <p className="text-sm text-green-600 dark:text-green-400 font-medium">Attempted</p>
              <p className="text-3xl font-bold">{stats.attempted}</p>
            </div>
            <div className="p-6 rounded-2xl bg-rose-50 dark:bg-rose-900/20 border border-rose-100 dark:border-rose-800">
              <p className="text-sm text-muted-foreground font-medium">Unattempted</p>
              <p className="text-3xl font-bold">{stats.unattempted}</p>
            </div>
            <div className="p-6 rounded-2xl bg-purple-50 dark:bg-purple-900/20 border border-purple-100 dark:border-purple-800">
              <p className="text-sm text-purple-600 dark:text-purple-400 font-medium">Review</p>
              <p className="text-3xl font-bold">{stats.marked}</p>
            </div>
          </div>

          <div className="space-y-6">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Target className="w-5 h-5 text-primary" />
              Question Response Status
            </h3>
            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-10 lg:grid-cols-12 gap-3">
              {questions.map((q, idx) => {
                const ans = answers[q.id];
                const status = ans?.status || 'NOT_VISITED';

                let bgColor = "bg-zinc-100 dark:bg-zinc-800 text-zinc-400";
                let borderColor = "border-zinc-200 dark:border-zinc-700";

                if (status === 'ANSWERED') {
                  bgColor = "bg-green-600 text-white";
                  borderColor = "border-green-700";
                } else if (status === 'MARKED_FOR_REVIEW') {
                  bgColor = "bg-purple-600 text-white";
                  borderColor = "border-purple-700";
                } else if (status === 'ANSWERED_AND_MARKED') {
                  bgColor = "bg-purple-600 text-white ring-2 ring-purple-400 ring-offset-2 dark:ring-offset-zinc-900";
                  borderColor = "border-purple-700";
                } else if (status === 'UNANSWERED') {
                  bgColor = "bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300";
                  borderColor = "border-rose-200 dark:border-rose-800";
                }

                return (
                  <button
                    key={q.id}
                    onClick={() => onNavigate(idx)}
                    className={`w-10 h-10 rounded-lg border text-sm font-bold flex items-center justify-center transition-all hover:scale-110 active:scale-95 ${bgColor} ${borderColor}`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap gap-6 p-4 bg-muted/30 rounded-xl text-xs font-medium">
            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded bg-green-600"></div><span>Answered</span></div>
            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded bg-rose-50 border border-rose-200"></div><span>Unanswered</span></div>
            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded bg-purple-600"></div><span>Marked for Review</span></div>
            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded bg-purple-600 ring-1 ring-purple-400 ring-offset-1"></div><span>Answered & Marked</span></div>
            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded bg-zinc-100 border border-zinc-200"></div><span>Not Visited</span></div>
          </div>

          <div className="pt-12 border-t flex flex-col items-center space-y-6 text-center">
            <div className="max-w-md space-y-3">
              <h3 className="text-2xl font-bold text-destructive">Ready to submit?</h3>
              <p className="text-muted-foreground">
                Once you submit the test, you will not be able to change your answers.
                Please ensure you have reviewed all marked questions.
              </p>
            </div>

            <div className="flex flex-col gap-4 w-full max-w-sm">
              <div className="flex items-center gap-3 p-4 bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/50 rounded-xl">
                <input
                  type="checkbox"
                  id="confirm-submit"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="w-5 h-5 accent-destructive"
                />
                <label htmlFor="confirm-submit" className="text-sm font-medium cursor-pointer">
                  I understand that I cannot resume this test after submission.
                </label>
              </div>

              <Button
                onClick={handleFinalSubmit}
                disabled={!confirmed || submitting}
                className="h-14 text-lg font-bold bg-green-600 hover:bg-green-700 text-white shadow-xl shadow-green-500/20 transition-all disabled:opacity-50 disabled:grayscale"
              >
                {submitting ? "Submitting Exam..." : "Submit Final Test"}
              </Button>
              <Button variant="ghost" onClick={onBack}>Return to Question Paper</Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
