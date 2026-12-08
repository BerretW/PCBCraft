import React from 'react';

export interface HoverCardTag {
  text: string;
  tone?: 'red' | 'blue' | 'amber' | 'emerald' | 'sky' | 'slate';
}

export interface HoverCardRow {
  label: string;
  value: string;
  accent?: boolean;
}

export interface HoverCardInfo {
  sx: number;
  sy: number;
  kindBadge: string;
  badgeColor: string;
  title: string;
  subtitle?: string;
  tags?: HoverCardTag[];
  rows: HoverCardRow[];
  footerHint?: string;
}

interface CanvasHoverCardProps {
  info: HoverCardInfo | null;
  containerWidth: number;
  containerHeight: number;
}

const TAG_CLASSES: Record<NonNullable<HoverCardTag['tone']>, string> = {
  red: 'bg-red-950/75 border-red-500/50 text-red-200',
  blue: 'bg-blue-950/75 border-blue-500/50 text-blue-200',
  amber: 'bg-amber-950/75 border-amber-500/50 text-amber-200',
  emerald: 'bg-emerald-950/75 border-emerald-500/50 text-emerald-200',
  sky: 'bg-sky-950/75 border-sky-500/50 text-sky-200',
  slate: 'bg-[#1F2530] border-[#384152] text-[#CBD5E1]',
};

export const CanvasHoverCard: React.FC<CanvasHoverCardProps> = ({
  info,
  containerWidth,
  containerHeight,
}) => {
  if (!info) return null;

  const estWidth = 264;
  const estHeight = 84 + info.rows.length * 18 + (info.tags && info.tags.length > 0 ? 22 : 0) + (info.footerHint ? 18 : 0);

  let left = info.sx + 16;
  let top = info.sy + 14;

  if (containerWidth > 0 && left + estWidth > containerWidth - 10) {
    left = Math.max(8, info.sx - estWidth - 14);
  }
  if (containerHeight > 0 && top + estHeight > containerHeight - 10) {
    top = Math.max(8, info.sy - estHeight - 12);
  }

  return (
    <div
      style={{ left, top }}
      className="absolute z-30 w-[260px] pointer-events-none select-none rounded-md bg-[#12161D]/95 border border-[#343D4D] shadow-2xl backdrop-blur-xs overflow-hidden text-[11px]"
    >
      <div
        className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-[#262D3A] bg-[#181D27]/95"
        style={{ borderLeft: `3px solid ${info.badgeColor}` }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="px-1.5 py-0.5 rounded text-[9px] font-mono-cad font-bold uppercase tracking-wider shrink-0"
            style={{ backgroundColor: `${info.badgeColor}26`, color: info.badgeColor }}
          >
            {info.kindBadge}
          </span>
          <span className="font-mono-cad font-semibold text-white text-xs truncate">
            {info.title}
          </span>
        </div>
        {info.subtitle && (
          <span className="font-mono-cad text-[10px] text-[#94A3B8] truncate max-w-[96px] shrink-0">
            {info.subtitle}
          </span>
        )}
      </div>

      <div className="px-2.5 py-1.5 space-y-1">
        {info.tags && info.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 pb-0.5">
            {info.tags.map((t, i) => (
              <span
                key={`${t.text}_${i}`}
                className={`px-1.5 py-0.5 rounded border text-[9px] font-mono-cad leading-none ${
                  TAG_CLASSES[t.tone || 'slate']
                }`}
              >
                {t.text}
              </span>
            ))}
          </div>
        )}

        <div className="space-y-0.5 font-mono-cad text-[10px]">
          {info.rows.map((row, idx) => (
            <div key={`${row.label}_${idx}`} className="flex items-baseline justify-between gap-2">
              <span className="text-[#7E8A9E] shrink-0">{row.label}:</span>
              <span
                className={`text-right truncate ${
                  row.accent ? 'text-amber-300 font-semibold' : 'text-[#E2E8F0]'
                }`}
              >
                {row.value}
              </span>
            </div>
          ))}
        </div>

        {info.footerHint && (
          <div className="pt-1 mt-1 border-t border-[#232A36] text-[9.5px] text-[#7E8A9E] leading-tight">
            {info.footerHint}
          </div>
        )}
      </div>
    </div>
  );
};
