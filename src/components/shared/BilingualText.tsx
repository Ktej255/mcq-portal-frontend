"use client";

import React from 'react';
import { useLanguageStore } from '@/lib/store/useLanguageStore';

interface BilingualTextProps {
  textEn?: string | null;
  textHi?: string | null;
  className?: string;
  hybridContainerClassName?: string;
}

function renderFormattedBlock(text: string, className: string) {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length <= 1) {
    return <span className={className}>{lines[0] ?? text}</span>;
  }

  return (
    <div className={`space-y-2.5 ${className}`}>
      {lines.map((line, index) => {
        const isStatement = /^(?:\d+\.|[IVX]+\.|•|-\s+|Statement[-–—]?\s*(?:I|II|III|IV|\d+):|कथन[-–—]?\s*(?:I|II|III|IV|\d+):)/i.test(line);
        return (
          <p
            key={`${index}-${line.slice(0, 12)}`}
            className={isStatement ? 'pl-4 border-l-2 border-[#d6d0c2] text-inherit' : 'text-inherit'}
          >
            {line}
          </p>
        );
      })}
    </div>
  );
}

export const BilingualText = React.memo(({
  textEn,
  textHi,
  className = '',
  hybridContainerClassName = 'flex flex-col gap-3',
}: BilingualTextProps) => {
  const mode = useLanguageStore((state) => state.mode);

  if (!textEn && !textHi) return null;

  if (mode === 'ENGLISH') {
    return renderFormattedBlock(textEn || textHi || '', className);
  }

  if (mode === 'HINDI') {
    return renderFormattedBlock(textHi || textEn || '', className);
  }

  return (
    <div className={hybridContainerClassName}>
      {textHi && renderFormattedBlock(textHi, className)}
      {textEn && renderFormattedBlock(textEn, `text-[#4a564f] ${className}`)}
    </div>
  );
});

BilingualText.displayName = 'BilingualText';
