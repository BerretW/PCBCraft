import React, { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import type { EagleDrcSettings } from '../types/eagle';

interface DrcDialogProps {
  open: boolean;
  drc: EagleDrcSettings;
  boardWidthMm: number;
  boardHeightMm: number;
  onClose: () => void;
  onSaveAndCheck: (nextDrc: EagleDrcSettings, nextW: number, nextH: number) => void;
}

export const DrcDialog: React.FC<DrcDialogProps> = ({
  open,
  drc,
  boardWidthMm,
  boardHeightMm,
  onClose,
  onSaveAndCheck,
}) => {
  const [draft, setDraft] = useState<EagleDrcSettings>(drc);
  const [wMm, setWMm] = useState(boardWidthMm);
  const [hMm, setHMm] = useState(boardHeightMm);

  useEffect(() => {
    if (open) {
      setDraft(drc);
      setWMm(boardWidthMm);
      setHMm(boardHeightMm);
    }
  }, [open, drc, boardWidthMm, boardHeightMm]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#1E2229] border border-[#343B47] rounded-lg shadow-2xl overflow-hidden text-xs">
        <div className="px-4 py-3 bg-[#16191F] border-b border-[#2E3440] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-400" />
            <h2 className="font-display text-sm font-semibold text-white">DRC — Design Rules &amp; Rozměry desky</h2>
          </div>
          <button onClick={onClose} className="text-[#8B95A5] hover:text-white p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="flex items-center gap-2">
            <span className="text-[#8B95A5]">Profil výrobce (DRU):</span>
            <button
              type="button"
              onClick={() =>
                setDraft({
                  minClearanceMm: 0.127,
                  minTraceWidthMm: 0.127,
                  minDrillMm: 0.3,
                  boardEdgeClearanceMm: 0.3,
                })
              }
              className="px-2.5 py-1 bg-[#252B36] hover:bg-[#313947] rounded text-[#E6E9EF] font-mono-cad"
            >
              JLCPCB 2-Layer (5mil)
            </button>
            <button
              type="button"
              onClick={() =>
                setDraft({
                  minClearanceMm: 0.2,
                  minTraceWidthMm: 0.15,
                  minDrillMm: 0.3,
                  boardEdgeClearanceMm: 0.5,
                })
              }
              className="px-2.5 py-1 bg-[#252B36] hover:bg-[#313947] rounded text-[#E6E9EF] font-mono-cad"
            >
              Standard 6mil / 0.15mm
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[#8B95A5] mb-1">Min. mezera / Clearance (mm)</label>
              <input
                type="number"
                step="0.025"
                value={draft.minClearanceMm}
                onChange={(e) => setDraft({ ...draft, minClearanceMm: parseFloat(e.target.value) || 0.15 })}
                className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
              />
            </div>
            <div>
              <label className="block text-[#8B95A5] mb-1">Min. šířka spoje (mm)</label>
              <input
                type="number"
                step="0.025"
                value={draft.minTraceWidthMm}
                onChange={(e) => setDraft({ ...draft, minTraceWidthMm: parseFloat(e.target.value) || 0.15 })}
                className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
              />
            </div>
            <div>
              <label className="block text-[#8B95A5] mb-1">Min. vrtání / Drill (mm)</label>
              <input
                type="number"
                step="0.05"
                value={draft.minDrillMm}
                onChange={(e) => setDraft({ ...draft, minDrillMm: parseFloat(e.target.value) || 0.3 })}
                className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
              />
            </div>
            <div>
              <label className="block text-[#8B95A5] mb-1">Odstup od hrany DPS (mm)</label>
              <input
                type="number"
                step="0.1"
                value={draft.boardEdgeClearanceMm}
                onChange={(e) => setDraft({ ...draft, boardEdgeClearanceMm: parseFloat(e.target.value) || 0.5 })}
                className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[#2E3440] space-y-2">
            <div className="font-semibold text-[#E6E9EF]">Obrys desky (Layer 20 Dimension)</div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[#8B95A5] mb-1">Šířka desky X (mm)</label>
                <input
                  type="number"
                  min="10"
                  max="500"
                  value={wMm}
                  onChange={(e) => setWMm(parseFloat(e.target.value) || 56)}
                  className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                />
              </div>
              <div>
                <label className="block text-[#8B95A5] mb-1">Výška desky Y (mm)</label>
                <input
                  type="number"
                  min="10"
                  max="500"
                  value={hMm}
                  onChange={(e) => setHMm(parseFloat(e.target.value) || 36)}
                  className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 bg-[#16191F] border-t border-[#2E3440] flex justify-end gap-2">
          <button onClick={onClose} className="px-3.5 py-1.5 bg-[#262C36] hover:bg-[#323A47] text-[#C5CCD6] rounded">
            Zrušit
          </button>
          <button
            onClick={() => {
              onSaveAndCheck(draft, wMm, hMm);
              onClose();
            }}
            className="px-4 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white font-medium rounded"
          >
            Check (Spustit DRC)
          </button>
        </div>
      </div>
    </div>
  );
};
