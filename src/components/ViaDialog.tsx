import React, { useState } from 'react';
import type { EagleBoard, EagleVia } from '../types/eagle';
import { validateVia } from '../engine/copperPour';

export interface ViaTarget { signal: string; via: EagleVia }

export function ViaDialog({ target, board, onClose, onApply, onDelete }: {
  target: ViaTarget; board: EagleBoard; onClose: () => void;
  onApply: (via: EagleVia, signal: string) => void; onDelete: () => void;
}) {
  const [via, setVia] = useState(() => ({ ...target.via }));
  const [signal, setSignal] = useState(target.signal);
  const error = validateVia(via, board) || (!signal.trim() ? 'Vyplňte signál prokovu.' : null);
  const field = 'w-full mt-1 px-2 py-1.5 rounded bg-[#13161B] border border-[#343B47] text-white';
  return <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4">
    <form role="dialog" aria-modal="true" aria-label="Vlastnosti prokovu" className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-lg bg-[#1E2229] border border-[#343B47] text-xs text-[#C5CCD6]" onKeyDown={event => {
      event.stopPropagation(); if (event.key === 'Escape') onClose();
    }} onSubmit={event => { event.preventDefault(); if (!error) onApply(via, signal.trim()); }}>
      <h2 className="p-4 border-b border-[#343B47] text-sm font-semibold text-white">Prokov — {target.signal}</h2>
      <div className="p-4 grid grid-cols-2 gap-3">
        <label className="col-span-2">Signál<input autoFocus aria-label="Signál prokovu" required list="via-signals" className={field} value={signal} onChange={event => setSignal(event.target.value)} />
          <datalist id="via-signals">{board.signals.map(signal => <option key={signal.name}>{signal.name}</option>)}</datalist>
        </label>
        {(['x', 'y', 'drill', 'diameter'] as const).map(key => <label key={key}>
          {{ x: 'X (mm)', y: 'Y (mm)', drill: 'Vrtání (mm)', diameter: 'Průměr (mm)' }[key]}
          <input aria-label={`Prokov ${key}`} required type="number" step="any" min={key === 'drill' || key === 'diameter' ? 0.01 : undefined} value={Number.isFinite(via[key]) ? via[key] : ''} className={field} onChange={event => setVia({ ...via, [key]: event.target.valueAsNumber })} />
        </label>)}
        <label>Vrstvy od–do<input aria-label="Rozsah vrstev prokovu" required placeholder="1-16" className={field} value={via.extent} onChange={event => setVia({ ...via, extent: event.target.value })} /></label>
        <label>Tvar<select aria-label="Tvar prokovu" className={field} value={via.shape || 'round'} onChange={event => setVia({ ...via, shape: event.target.value as EagleVia['shape'] })}>
          <option value="round">Kruh</option><option value="square">Čtverec</option><option value="octagon">Osmiúhelník</option>
        </select></label>
        <p className="col-span-2 text-[#8B95A5]">Změna signálu nepřejmenuje síť a nepřepojí okolní trasy. Blind/buried prokov musí podporovat výrobce a skladba DPS.</p>
        {error && <p role="alert" className="col-span-2 text-amber-300">{error}</p>}
      </div>
      <div className="p-3 border-t border-[#343B47] flex gap-2">
        <button type="button" className="mr-auto px-3 py-2 text-red-300" onClick={onDelete}>Odstranit prokov</button>
        <button type="button" className="px-3 py-2 bg-[#282F3B] rounded" onClick={onClose}>Zrušit</button>
        <button type="submit" disabled={Boolean(error)} className="px-3 py-2 bg-[#2E7DDF] text-white rounded disabled:opacity-40">Použít prokov</button>
      </div>
    </form>
  </div>;
}
