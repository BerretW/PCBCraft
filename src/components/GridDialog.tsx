import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { EagleGrid, GridUnit } from '../types/eagle';

interface GridDialogProps {
  open: boolean;
  grid: EagleGrid;
  onClose: () => void;
  onApply: (next: EagleGrid) => void;
}

export const GridDialog: React.FC<GridDialogProps> = ({ open, grid, onClose, onApply }) => {
  const [draft, setDraft] = useState<EagleGrid>(grid);

  useEffect(() => {
    if (open) setDraft(grid);
  }, [open, grid]);

  if (!open) return null;

  const applyPreset = (distance: number, altDistance: number, unit: GridUnit) => {
    setDraft((prev) => ({ ...prev, distance, altDistance, unit }));
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#1E2229] border border-[#343B47] rounded-lg shadow-2xl overflow-hidden text-xs">
        <div className="px-4 py-3 bg-[#16191F] border-b border-[#2E3440] flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-white">Grid Settings (GRID)</h2>
          <button onClick={onClose} className="text-[#8B95A5] hover:text-white p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 text-[#E6E9EF] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.display}
                onChange={(e) => setDraft({ ...draft, display: e.target.checked })}
                className="accent-[#2E7DDF]"
              />
              <span>Zobrazit mřížku (Display On)</span>
            </label>

            <div className="flex items-center gap-1 bg-[#14171D] p-0.5 rounded border border-[#2E3440]">
              <button
                type="button"
                onClick={() => setDraft({ ...draft, style: 'lines' })}
                className={`px-2.5 py-1 rounded transition-colors ${
                  draft.style === 'lines' ? 'bg-[#2E7DDF] text-white' : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                Lines
              </button>
              <button
                type="button"
                onClick={() => setDraft({ ...draft, style: 'dots' })}
                className={`px-2.5 py-1 rounded transition-colors ${
                  draft.style === 'dots' ? 'bg-[#2E7DDF] text-white' : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                Dots
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[#8B95A5] mb-1">Size (mm)</label>
              <input
                type="number"
                step="0.05"
                min="0.05"
                value={draft.distance}
                onChange={(e) => setDraft({ ...draft, distance: Math.max(0.05, parseFloat(e.target.value) || 0.254) })}
                className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
              />
            </div>
            <div>
              <label className="block text-[#8B95A5] mb-1">Alt Grid — držet klávesu Alt (mm)</label>
              <input
                type="number"
                step="0.025"
                min="0.025"
                value={draft.altDistance}
                onChange={(e) =>
                  setDraft({ ...draft, altDistance: Math.max(0.025, parseFloat(e.target.value) || 0.127) })
                }
                className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
              />
            </div>
            <div>
              <label className="block text-[#8B95A5] mb-1">Jednotka zobrazení</label>
              <select
                value={draft.unit}
                onChange={(e) => setDraft({ ...draft, unit: e.target.value as GridUnit })}
                className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
              >
                <option value="mm">mm (Milimetry)</option>
                <option value="mil">mil (1/1000 palce)</option>
                <option value="inch">inch (Palce)</option>
              </select>
            </div>
            <div>
              <label className="block text-[#8B95A5] mb-1">Multiple</label>
              <input
                type="number"
                min="1"
                max="10"
                value={draft.multiple}
                onChange={(e) => setDraft({ ...draft, multiple: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
              />
            </div>
          </div>

          <div className="space-y-1.5 pt-1 border-t border-[#2E3440]">
            <div className="text-[11px] text-[#8B95A5]">Rychlé předvolby EAGLE</div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => applyPreset(2.54, 0.635, 'inch')}
                className="px-2.5 py-1.5 bg-[#252B36] hover:bg-[#313947] rounded text-left font-mono-cad text-[#E6E9EF]"
              >
                0.1&quot; / Alt 0.025&quot; (Schéma)
              </button>
              <button
                type="button"
                onClick={() => applyPreset(1.27, 0.254, 'mil')}
                className="px-2.5 py-1.5 bg-[#252B36] hover:bg-[#313947] rounded text-left font-mono-cad text-[#E6E9EF]"
              >
                50 mil / Alt 10 mil (DPS)
              </button>
              <button
                type="button"
                onClick={() => applyPreset(0.5, 0.1, 'mm')}
                className="px-2.5 py-1.5 bg-[#252B36] hover:bg-[#313947] rounded text-left font-mono-cad text-[#E6E9EF]"
              >
                0.5 mm / Alt 0.1 mm (SMD)
              </button>
              <button
                type="button"
                onClick={() => applyPreset(0.254, 0.05, 'mm')}
                className="px-2.5 py-1.5 bg-[#252B36] hover:bg-[#313947] rounded text-left font-mono-cad text-[#E6E9EF]"
              >
                0.254 mm / Alt 0.05 mm (Fine)
              </button>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 bg-[#16191F] border-t border-[#2E3440] flex justify-end gap-2">
          <button onClick={onClose} className="px-3.5 py-1.5 bg-[#262C36] hover:bg-[#323A47] text-[#C5CCD6] rounded">
            Zrušit
          </button>
          <button
            onClick={() => {
              onApply(draft);
              onClose();
            }}
            className="px-4 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white font-medium rounded"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
};
