import React, { useState } from 'react';
import type { EagleLayer, EaglePolygon } from '../types/eagle';
import { isLimitsLayer } from '../engine/routingRegions';

export interface PolygonTarget {
  polygon: EaglePolygon;
  signal?: string;
}

interface Props {
  target: PolygonTarget;
  layers: EagleLayer[];
  signals: string[];
  onClose: () => void;
  onApply: (polygon: EaglePolygon, signal?: string) => void;
}

export function PolygonDialog({ target, layers, signals, onClose, onApply }: Props) {
  const [polygon, setPolygon] = useState(() => structuredClone(target.polygon));
  const [signal, setSignal] = useState(target.signal || '');
  const copper = target.signal !== undefined;
  const fieldClass = 'mt-1 w-full bg-[#13161B] border border-[#343B47] rounded px-2 py-1.5 text-white';
  return <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4">
    <form role="dialog" aria-modal="true" aria-label="Vlastnosti polygonu" className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#1E2229] border border-[#343B47] rounded-lg text-xs text-[#C5CCD6]" onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === 'Escape') onClose();
    }} onSubmit={(event) => { event.preventDefault(); onApply({ ...polygon, routingRules: !copper && isLimitsLayer(polygon.layer) ? polygon.routingRules ?? { noVias: true } : undefined }, copper ? signal.trim() : undefined); }}>
      <h2 className="p-4 border-b border-[#343B47] text-sm font-semibold text-white">Vlastnosti polygonu {target.signal ? `— ${target.signal}` : '— zóna'}</h2>
      <div className="p-4 grid grid-cols-2 md:grid-cols-3 gap-3">
        <label>Vrstva<select autoFocus aria-label="Vrstva polygonu" className={fieldClass} value={polygon.layer} onChange={(event) => setPolygon({ ...polygon, layer: Number(event.target.value) })}>
          {layers.filter((layer) => !layer.locked && (copper ? layer.number >= 1 && layer.number <= 16 : layer.number > 16 && layer.number < 90 || layer.number >= 100)).map((layer) => <option key={layer.number} value={layer.number}>{layer.number} {layer.name}</option>)}
        </select></label>
        <label>Šířka (mm)<input aria-label="Šířka polygonu" required type="number" step="any" min={copper ? '0.01' : '0'} max="100" className={fieldClass} value={Number.isFinite(polygon.width) ? polygon.width : ''} onChange={(event) => setPolygon({ ...polygon, width: event.target.valueAsNumber })} /></label>
        {copper && <>
        <label>Izolace (mm)<input aria-label="Izolace polygonu" required type="number" step="any" min="0" max="100" className={fieldClass} value={Number.isFinite(polygon.isolate) ? polygon.isolate : ''} onChange={(event) => setPolygon({ ...polygon, isolate: event.target.valueAsNumber })} /></label>
        <label>Výplň<select aria-label="Výplň polygonu" value={polygon.pour || 'solid'} className={fieldClass} onChange={(event) => setPolygon({ ...polygon, pour: event.target.value as EaglePolygon['pour'] })}>
          <option value="solid">Solid — plná</option><option value="hatch">Hatch — šrafování</option><option value="cutout">Cutout — výřez</option>
        </select></label>
        <label>Rozteč šraf (mm)<input aria-label="Rozteč šraf" required type="number" step="any" min="0.01" max="100" className={fieldClass} value={Number.isFinite(polygon.spacing ?? 1.27) ? polygon.spacing ?? 1.27 : ''} onChange={(event) => setPolygon({ ...polygon, spacing: event.target.valueAsNumber })} /></label>
        <label>Priorita (rank)<input aria-label="Priorita polygonu" required type="number" min="1" max="6" step="1" className={fieldClass} value={Number.isFinite(polygon.rank ?? 1) ? polygon.rank ?? 1 : ''} onChange={(event) => setPolygon({ ...polygon, rank: event.target.valueAsNumber })} /></label>
        <label>Signál<input aria-label="Signál polygonu" required list="polygon-signals" className={fieldClass} value={signal} onChange={(event) => setSignal(event.target.value)} /><datalist id="polygon-signals">{signals.map((name) => <option key={name}>{name}</option>)}</datalist></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={polygon.thermals !== false} onChange={(event) => setPolygon({ ...polygon, thermals: event.target.checked })} />Thermals</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={polygon.orphans === true} onChange={(event) => setPolygon({ ...polygon, orphans: event.target.checked })} />Ponechat ostrůvky</label>
        </>}
        {!copper && isLimitsLayer(polygon.layer) && <fieldset className="col-span-2 md:col-span-3 border border-amber-400/40 p-3 rounded space-y-3">
          <legend className="px-1 text-amber-200">Lokální pravidla autorouteru — limits{polygon.layer - 200}</legend>
          <label className="flex items-center gap-2"><input type="checkbox" checked={polygon.routingRules?.noVias ?? true} onChange={event => setPolygon({ ...polygon, routingRules: { ...polygon.routingRules, noVias: event.target.checked } })} />Zakázat prokovy (celý průměr)</label>
          <label className="block">Minimální šířka tras (mm, prázdné = globální)<input aria-label="Lokální minimální šířka" type="number" step="any" min="0.05" max="10" className={fieldClass} value={polygon.routingRules?.minWidthMm ?? ''} onChange={event => setPolygon({ ...polygon, routingRules: { noVias: true, ...polygon.routingRules, minWidthMm: event.target.value === '' ? undefined : event.target.valueAsNumber } })} /></label>
          <label className="block">Styl tras<select aria-label="Lokální styl tras" className={fieldClass} value={polygon.routingRules?.traceStyle ?? ''} onChange={event => setPolygon({ ...polygon, routingRules: { noVias: true, ...polygon.routingRules, traceStyle: event.target.value ? event.target.value as NonNullable<EaglePolygon['routingRules']>['traceStyle'] : undefined } })}>
            <option value="">Globální nastavení</option><option value="standard">Standardní</option><option value="rounded">Zaoblený</option><option value="hand_drawn">Hand-drawn</option>
          </select></label>
          <label className="block">Povolený směr tras<select aria-label="Povolený směr tras" className={fieldClass} value={polygon.routingRules?.traceDirection ?? ''} onChange={event => setPolygon({ ...polygon, routingRules: {
            noVias: polygon.routingRules?.noVias ?? true,
            ...polygon.routingRules,
            traceDirection: event.target.value === 'horizontal' || event.target.value === 'vertical' ? event.target.value : undefined,
          } })}>
            <option value="">Bez omezení</option><option value="horizontal">Pouze vodorovně</option><option value="vertical">Pouze svisle</option>
          </select></label>
          <p className="text-[#8B95A5]">Platí na všech měděných vrstvách i při skrytí oblasti. Směr je závazný uvnitř zóny; při překryvu musí trasa vyhovět všem směrům. Zákazy se sčítají a použije se větší šířka; styl určuje vyšší číslo limits.</p>
        </fieldset>}
      </div>
      <div className="px-4 pb-4">
        <p className="mb-2 text-[#8B95A5]">Vrcholy (mm). Restrict zóny platí i při skryté vrstvě.</p>
        <div className="max-h-44 overflow-y-auto space-y-1">
          {polygon.vertices.map((vertex, index) => <div key={index} className="grid grid-cols-[2rem_1fr_1fr] items-center gap-2">
            <span>{index + 1}</span>
            {(['x', 'y'] as const).map((axis) => <input key={axis} aria-label={`Vrchol ${index + 1} ${axis.toUpperCase()}`} required type="number" step="any" className={fieldClass} value={Number.isFinite(vertex[axis]) ? vertex[axis] : ''} onChange={(event) => setPolygon({ ...polygon, vertices: polygon.vertices.map((point, pointIndex) => pointIndex === index ? { ...point, [axis]: event.target.valueAsNumber } : point) })} />)}
          </div>)}
        </div>
      </div>
      <div className="p-3 border-t border-[#343B47] flex justify-end gap-2">
        <button type="button" onClick={onClose} className="px-4 py-2 bg-[#282F3B] rounded">Zrušit</button>
        <button type="submit" className="px-4 py-2 bg-[#2E7DDF] text-white rounded">Použít vlastnosti</button>
      </div>
    </form>
  </div>;
}
