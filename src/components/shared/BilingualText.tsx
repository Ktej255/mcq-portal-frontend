"use client";

import React from 'react';
import { useLanguageStore } from '@/lib/store/useLanguageStore';

interface BilingualTextProps {
  textEn?: string | null;
  textHi?: string | null;
  className?: string;
  hybridContainerClassName?: string;
  /** Force a single language column (used in side-by-side bilingual laptop exam mode). */
  singleLanguage?: 'EN' | 'HI';
}

function formatInlineMath(expr: string): string {
  let s = expr.trim();
  for (let i = 0; i < 4; i++) {
    s = s.replace(/\\(?:text|mathbf|mathrm|textbf|mathit)\{([^{}]*)\}/g, '$1');
  }
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, num, den) => `${num.trim()}/${den.trim()}`);
  }
  s = s
    .replace(/\\implies/g, '⇒')
    .replace(/\\Rightarrow/g, '⇒')
    .replace(/\\iff/g, '⇔')
    .replace(/\\to/g, '→')
    .replace(/\\rightarrow/g, '→')
    .replace(/\\leftarrow/g, '←')
    .replace(/\\pm/g, '±')
    .replace(/\\approx/g, '≈')
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\cdot/g, '·')
    .replace(/\\le(?:q)?/g, '≤')
    .replace(/\\ge(?:q)?/g, '≥')
    .replace(/\\neq/g, '≠')
    .replace(/\\Delta/g, 'Δ')
    .replace(/\\sim/g, '~')
    .replace(/\\infty/g, '∞')
    .replace(/\\sum/g, '∑')
    .replace(/\\%/g, '%')
    .replace(/\\&/g, '&')
    .replace(/\\,/g, ' ')
    .replace(/\\;/g, ' ')
    .replace(/\\quad/g, ' ')
    .replace(/--/g, '–')
    .replace(/\{([^{}]*)\}/g, '$1');
  return s;
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const normalized = text.replace(/₹\$([^$]+)\$/g, (_, inner) => `₹${formatInlineMath(inner)}`);
  const tokens: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*\n]+\*|\$[^$\n]+\$)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(normalized)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(normalized.slice(lastIdx, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      const inner = raw.slice(2, -2);
      tokens.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-[#13251d]">
          {renderInline(inner, `${keyPrefix}-bi-${idx}`)}
        </strong>
      );
    } else if (raw.startsWith('$') && raw.endsWith('$')) {
      const mathText = formatInlineMath(raw.slice(1, -1));
      const subParts = mathText.split(/(_[A-Za-z0-9]+)/g);
      tokens.push(
        <span key={`${keyPrefix}-m-${idx++}`} className="font-medium tabular-nums">
          {subParts.map((part, si) =>
            part.startsWith('_') ? (
              <sub key={si} className="text-[0.75em] leading-none">
                {part.slice(1)}
              </sub>
            ) : (
              part
            )
          )}
        </span>
      );
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      const inner = raw.slice(1, -1);
      tokens.push(
        <em key={`${keyPrefix}-i-${idx++}`} className="italic">
          {renderInline(inner, `${keyPrefix}-ii-${idx}`)}
        </em>
      );
    }
    lastIdx = match.index + raw.length;
  }

  if (lastIdx < normalized.length) {
    tokens.push(normalized.slice(lastIdx));
  }
  return tokens;
}

function isTableSeparatorLine(line: string): boolean {
  return /^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/.test(line);
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function RichFormattedText({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  const hasRichSyntax =
    text.includes('|') ||
    text.includes('**') ||
    text.includes('$') ||
    text.includes('\n*') ||
    text.includes('\n- ') ||
    text.includes('*');

  if (!hasRichSyntax) {
    return <span className={`whitespace-pre-line ${className}`}>{text}</span>;
  }

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (
      trimmed.startsWith('|') &&
      trimmed.endsWith('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = parseTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        rows.push(parseTableRow(lines[i].trim()));
        i += 1;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-2.5 overflow-x-auto rounded-lg border border-[#ddd7ca] bg-white"
        >
          <table className="w-full border-collapse text-left text-[12.5px] leading-snug">
            <thead className="bg-[#f4f1ea] text-[#1a3a2a]">
              <tr>
                {headers.map((h, hi) => (
                  <th
                    key={hi}
                    className="border-b border-r border-[#e2ddd1] px-2.5 py-2 font-semibold last:border-r-0"
                  >
                    {renderInline(h, `th-${i}-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className={ri % 2 === 1 ? 'bg-[#fcfaf5]' : 'bg-white'}>
                  {row.map((cell, ci) => (
                    <td
                      key={ci}
                      className="border-b border-r border-[#ece7dc] px-2.5 py-1.5 text-[#13251d] last:border-r-0"
                    >
                      {renderInline(cell, `td-${i}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-1.5 list-disc space-y-1 pl-5">
          {items.map((item, li) => (
            <li key={li} className="leading-[1.55]">
              {renderInline(item, `li-${i}-${li}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (!trimmed) {
      i += 1;
      continue;
    }

    blocks.push(
      <span key={`p-${i}`} className="block leading-[1.6]">
        {renderInline(lines[i], `p-${i}`)}
      </span>
    );
    i += 1;
  }

  return <span className={`block space-y-1 ${className}`}>{blocks}</span>;
}

export const BilingualText = React.memo(
  ({
    textEn,
    textHi,
    className = '',
    hybridContainerClassName = 'flex flex-col gap-2',
    singleLanguage,
  }: BilingualTextProps) => {
    const mode = useLanguageStore((state) => state.mode);

    if (!textEn && !textHi) return null;

    if (singleLanguage === 'EN') {
      return <RichFormattedText text={textEn || textHi || ''} className={className} />;
    }

    if (singleLanguage === 'HI') {
      return <RichFormattedText text={textHi || textEn || ''} className={className} />;
    }

    if (mode === 'ENGLISH') {
      return <RichFormattedText text={textEn || textHi || ''} className={className} />;
    }

    if (mode === 'HINDI') {
      return <RichFormattedText text={textHi || textEn || ''} className={className} />;
    }

    return (
      <div className={hybridContainerClassName}>
        {textHi && <RichFormattedText text={textHi} className={`font-medium ${className}`} />}
        {textEn && (
          <RichFormattedText text={textEn} className={`text-sm text-[#4a564f] ${className}`} />
        )}
      </div>
    );
  }
);

BilingualText.displayName = 'BilingualText';
