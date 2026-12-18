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
}

export function ExamHeader({
  timerKey,
  testName,
  totalQuestions,
  onSubmit,
  onTimeUp,
  onRequestFullscreen,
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
      <div className="flex h-16 md:h-[72px] items-center justify-between px-4 md:px-8 gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 shrink-0 rounded-lg bg-[#e7f5ee] flex items-center justify-center border border-[#b9d9cd]">
            <ShieldAlert className="w-5 h-5 text-[#1a3a2a]" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-[10px] font-bold text-[#1d9e75] uppercase tracking-widest leading-none mb-1">
              UPSC Command • Prelims
            </span>
            <span className="text-sm md:text-base font-bold tracking-normal leading-tight text-[#13251d] truncate max-w-[180px] sm:max-w-[280px] md:max-w-[420px]">
              {testName}
            </span>
          </div>
        </div>

        <div className="flex-1 max-w-md mx-6 hidden xl:flex flex-col gap-1.5">
          <div className="flex justify-between items-end text-xs">
            <div className="flex gap-4">
              <div className="flex items-baseline gap-1.5">
                <span className="text-[10px] font-bold uppercase text-[#5b665f] tracking-wider">Solved</span>
                <span className="text-sm font-bold text-[#13251d]">
                  {answeredCount} <span className="text-[#7e8a82] font-normal">/ {totalQuestions}</span>
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-[10px] font-bold uppercase text-[#5b665f] tracking-wider">Marked</span>
                <span className="text-sm font-bold text-[#6d28d9]">{markedCount}</span>
              </div>
            </div>
            <span className="text-xs font-bold text-[#1a3a2a]">{Math.round(progressPercentage)}%</span>
          </div>
          <div className="relative h-2 w-full bg-[#efeae0] rounded-full overflow-hidden">
            <div
              className="absolute left-0 top-0 h-full bg-[#d6d0c2] transition-all duration-300"
              style={{ width: `${visitedPercentage}%` }}
            />
            <div
              className="absolute left-0 top-0 h-full bg-[#1a3a2a] transition-all duration-300"
              style={{ width: `${progressPercentage}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-2 md:gap-4 shrink-0">
          <div className="hidden sm:flex items-center gap-2">
            {onRequestFullscreen && (
              <Button
                variant="outline"
                size="sm"
                onClick={onRequestFullscreen}
                className="h-10 px-3 rounded-lg gap-1.5 text-xs font-semibold border-[#d6d0c2] bg-white text-[#13251d] hover:bg-[#f4f1ea]"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                Fullscreen
              </Button>
            )}
            <LanguageSwitcher />
          </div>

          <div className="h-8 w-px bg-[#e2ddd1] hidden md:block" />

          <div className="flex items-center gap-2 md:gap-3">
            <ExamTimer timerKey={timerKey} onTimeUp={onTimeUp} />
            <Button
              variant="default"
              onClick={onSubmit}
              className="h-10 px-4 md:px-5 rounded-lg font-bold text-xs md:text-sm bg-[#1a3a2a] hover:bg-[#10291d] text-white"
            >
              Submit Attempt
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}
