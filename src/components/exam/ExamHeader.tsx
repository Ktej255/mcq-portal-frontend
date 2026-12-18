"use client";

import React from 'react';
import { useExamStore } from '@/lib/store/useExamStore';
import { ExamTimer } from './ExamTimer';
import { LanguageSwitcher } from '../shared/LanguageSwitcher';
import { Button } from '@/components/ui/button';
import { ShieldAlert, Maximize2 } from 'lucide-react';

interface ExamHeaderProps {
  timerKey: string;
  testName: string;
  totalQuestions: number;
  onSubmit: () => void;
  onTimeUp: () => void;
  onRequestFullscreen?: () => void;
  showLanguageSwitcher?: boolean;
  mediumLabel?: string;
}

export function ExamHeader({
  timerKey,
  testName,
  totalQuestions,
  onSubmit,
  onTimeUp,
  onRequestFullscreen,
  showLanguageSwitcher = true,
  mediumLabel,
}: ExamHeaderProps) {
  const { answers } = useExamStore();

  const visitedCount = Object.values(answers).filter((a) => a.status !== 'NOT_VISITED').length;
  const answeredCount = Object.values(answers).filter(
    (a) => a.status === 'ANSWERED' || a.status === 'ANSWERED_AND_MARKED'
  ).length;
  const markedCount = Object.values(answers).filter(
    (a) => a.status === 'MARKED_FOR_REVIEW' || a.status === 'ANSWERED_AND_MARKED'
  ).length;

  const progressPercentage = totalQuestions > 0 ? (answeredCount / totalQuestions) * 100 : 0;
  const visitedPercentage = totalQuestions > 0 ? (visitedCount / totalQuestions) * 100 : 0;

  return (
    <header className="sticky top-0 z-50 w-full border-b border-[#e2ddd1] bg-white">
      <div className="flex h-14 md:h-16 items-center justify-between px-3 md:px-5 gap-2">
        <div className="flex items-center gap-2.5 min-w-0 shrink">
          <div className="w-8 h-8 shrink-0 rounded-lg bg-[#e7f5ee] flex items-center justify-center border border-[#b9d9cd]">
            <ShieldAlert className="w-4 h-4 text-[#1a3a2a]" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-[10px] font-bold text-[#1d9e75] uppercase tracking-wider leading-none mb-0.5 truncate">
              UPSC Command • {answeredCount}/{totalQuestions} solved
            </span>
            <span className="text-xs md:text-sm font-bold leading-tight text-[#13251d] truncate max-w-[150px] sm:max-w-[240px] md:max-w-[320px] xl:max-w-[400px]">
              {testName}
            </span>
          </div>
        </div>

        <div className="hidden lg:flex flex-1 max-w-xs mx-4 flex-col gap-1">
          <div className="flex justify-between items-center text-[10px] font-bold uppercase text-[#5b665f]">
            <span>Marked: <strong className="text-[#6d28d9]">{markedCount}</strong></span>
            <span className="text-[#1a3a2a]">{Math.round(progressPercentage)}%</span>
          </div>
          <div className="relative h-1.5 w-full bg-[#efeae0] rounded-full overflow-hidden">
            <div
              className="absolute left-0 top-0 h-full bg-[#d6d0c2]"
              style={{ width: `${visitedPercentage}%` }}
            />
            <div
              className="absolute left-0 top-0 h-full bg-[#1a3a2a]"
              style={{ width: `${progressPercentage}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5 md:gap-2.5 shrink-0">
          <div className="hidden sm:flex items-center gap-1.5">
            {onRequestFullscreen && (
              <Button
                variant="outline"
                size="sm"
                onClick={onRequestFullscreen}
                className="h-9 px-2.5 rounded-lg gap-1 text-xs font-semibold border-[#d6d0c2] bg-white text-[#13251d] hover:bg-[#f4f1ea] whitespace-nowrap"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                Fullscreen
              </Button>
            )}
            {showLanguageSwitcher ? (
              <LanguageSwitcher />
            ) : mediumLabel ? (
              <span className="inline-flex h-9 items-center rounded-lg border border-[#d6d0c2] bg-[#f8f6f1] px-2.5 text-xs font-bold text-[#1a3a2a] whitespace-nowrap">
                {mediumLabel}
              </span>
            ) : null}
          </div>

          <div className="h-7 w-px bg-[#e2ddd1] hidden md:block" />

          <ExamTimer timerKey={timerKey} onTimeUp={onTimeUp} />
          <Button
            variant="default"
            onClick={onSubmit}
            className="h-9 px-3 md:px-4 rounded-lg font-bold text-xs bg-[#1a3a2a] hover:bg-[#10291d] text-white whitespace-nowrap shrink-0"
          >
            Submit
          </Button>
        </div>
      </div>
    </header>
  );
}
