import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { EagleConnect, EagleDeviceSet, EagleLibrary, EaglePackage } from '../types/eagle';
import { getDeviceVariants, resolveDeviceVariant } from '../engine/deviceVariants';
import { getFootprintPins, validateCustomFootprint } from '../engine/customFootprints';
import { drawDeviceSymbolPreview } from '../engine/eaglePreview';
import { computeEagleArcPoints } from '../engine/eagleCadOps';

export interface FootprintRequest {
  library: EagleLibrary;
  deviceset: EagleDeviceSet;
  deviceName: string;
  partName?: string;
}

interface Props {
  request: FootprintRequest;
  libraries: EagleLibrary[];
  onClose: () => void;
  onVariant: (deviceName: string) => void;
  onCustom: (pkg: EaglePackage, connects: EagleConnect[]) => void;
}

const fieldClass = 'w-full bg-[#13161B] border border-[#343B47] rounded px-2 py-1.5 text-xs text-white';

export function FootprintDialog({ request, libraries, onClose, onVariant, onCustom }: Props) {
  const { library, deviceset } = request;
  const initial = resolveDeviceVariant(deviceset, request.deviceName);
  const [mode, setMode] = useState<'variant' | 'custom'>(request.partName ? 'variant' : 'custom');
  const [variantName, setVariantName] = useState(initial.name);
  const [packageLibraryId, setPackageLibraryId] = useState(library.id);
  const [packageName, setPackageName] = useState(initial.packageName);
  const [draftPackage, setDraftPackage] = useState<EaglePackage | undefined>(() => library.packages[initial.packageName] ? structuredClone(library.packages[initial.packageName]) : undefined);
  const [connects, setConnects] = useState<EagleConnect[]>(() => structuredClone(initial.connects));
  const [activePin, setActivePin] = useState(0);
  const [editPads, setEditPads] = useState(false);
  const [selectedPad, setSelectedPad] = useState('');
  const symbolCanvas = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pins = useMemo(() => getFootprintPins(library, deviceset), [library, deviceset]);
  const packageLibraries = useMemo(() => libraries.filter((lib) => Object.keys(lib.packages).length > 0), [libraries]);
  const packageLibrary = libraries.find((lib) => lib.id === packageLibraryId);
  const variant = resolveDeviceVariant(deviceset, variantName);
  const pkg = mode === 'custom' ? draftPackage : library.packages[variant.packageName];
  const pads = pkg ? [...pkg.pads, ...pkg.smds] : [];
  const errors = draftPackage ? validateCustomFootprint(library, deviceset, draftPackage, connects) : ['Vyberte pouzdro.'];
  const bounds = useMemo(() => {
    if (!pkg) return { x: -5, y: -5, width: 10, height: 10 };
    const points = [
      ...[...pkg.pads, ...pkg.smds].map((pad) => ({ x: pad.x, y: -pad.y })),
      ...pkg.wires.flatMap((wire) => computeEagleArcPoints(wire.x1, wire.y1, wire.x2, wire.y2, wire.curve).map((point) => ({ x: point.x, y: -point.y }))),
      ...pkg.rects.flatMap((rect) => [{ x: rect.x1, y: -rect.y1 }, { x: rect.x2, y: -rect.y2 }]),
      ...pkg.circles.flatMap((circle) => [{ x: circle.x - circle.radius, y: -circle.y - circle.radius }, { x: circle.x + circle.radius, y: -circle.y + circle.radius }]),
      ...pkg.holes.flatMap((hole) => [{ x: hole.x - hole.drill / 2, y: -hole.y - hole.drill / 2 }, { x: hole.x + hole.drill / 2, y: -hole.y + hole.drill / 2 }]),
    ];
    const minX = Math.min(-1, ...points.map((point) => point.x));
    const minY = Math.min(-1, ...points.map((point) => point.y));
    const maxX = Math.max(1, ...points.map((point) => point.x));
    const maxY = Math.max(1, ...points.map((point) => point.y));
    const margin = Math.max(2, ...pkg.pads.map((pad) => pad.diameter), ...pkg.smds.map((pad) => Math.max(pad.dx, pad.dy)));
    return { x: minX - margin, y: minY - margin, width: maxX - minX + margin * 2, height: maxY - minY + margin * 2 };
  }, [pkg]);

  useEffect(() => {
    if (symbolCanvas.current) drawDeviceSymbolPreview(symbolCanvas.current, library, deviceset, false);
  }, [library, deviceset]);

  const choosePackage = (lib: EagleLibrary, name: string) => {
    setPackageLibraryId(lib.id);
    setPackageName(name);
    setDraftPackage(lib.packages[name] ? structuredClone(lib.packages[name]) : undefined);
    setConnects([]);
    setSelectedPad('');
    setActivePin(0);
  };
  const movePad = (x: number, y: number) => {
    if (!draftPackage || !selectedPad) return;
    setDraftPackage({
      ...draftPackage,
      pads: draftPackage.pads.map((pad) => pad.name === selectedPad ? { ...pad, x, y } : pad),
      smds: draftPackage.smds.map((pad) => pad.name === selectedPad ? { ...pad, x, y } : pad),
    });
  };
  const togglePad = (name: string) => {
    if (mode !== 'custom') return;
    if (editPads) { setSelectedPad(name); return; }
    const pin = pins[activePin];
    if (!pin) return;
    const previous = connects.find((connect) => connect.gate === pin.gate && connect.pin === pin.pin)?.pad.split(/\s+/) || [];
    const nextPads = previous.includes(name) ? previous.filter((pad) => pad !== name) : [...previous, name];
    setConnects([
      ...connects.filter((connect) => connect.gate !== pin.gate || connect.pin !== pin.pin),
      ...(nextPads.length ? [{ gate: pin.gate, pin: pin.pin, pad: nextPads.join(' ') }] : []),
    ]);
  };
  const chosenPad = pads.find((pad) => pad.name === selectedPad);
  const activeMapping = pins[activePin] ? connects.find((connect) => connect.gate === pins[activePin].gate && connect.pin === pins[activePin].pin)?.pad.split(/\s+/) || [] : [];

  return (
    <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label="Pouzdro a mapování pinů" onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') onClose();
      }} className="w-full max-w-6xl max-h-[92vh] overflow-y-auto bg-[#1E2229] border border-[#343B47] rounded-lg shadow-2xl text-[#C5CCD6] text-xs">
        <div className="px-4 py-3 bg-[#15181E] border-b border-[#343B47] flex justify-between items-center">
          <h2 className="text-sm font-semibold text-white">Pouzdro — {request.partName || deviceset.name}</h2>
          <button onClick={onClose} aria-label="Zavřít výběr pouzdra"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-3 flex flex-wrap gap-2 border-b border-[#343B47]">
          <button autoFocus={Boolean(request.partName)} aria-pressed={mode === 'variant'} onClick={() => setMode('variant')} className={`px-3 py-2 rounded ${mode === 'variant' ? 'bg-[#2E7DDF] text-white' : 'bg-[#282F3B]'}`}>Varianta z knihovny</button>
          <button autoFocus={!request.partName} aria-pressed={mode === 'custom'} onClick={() => setMode('custom')} className={`px-3 py-2 rounded ${mode === 'custom' ? 'bg-[#2E7DDF] text-white' : 'bg-[#282F3B]'}`}>Vlastní virtuální footprint</button>
          <span className="self-center text-[#8B95A5]">Originální knihovna zůstane beze změny. Vlastní pouzdro se uloží do projektu.</span>
        </div>
        <div className="grid md:grid-cols-[minmax(240px,1fr)_minmax(0,2fr)]">
          <div className="p-4 border-r border-[#343B47] space-y-3">
            <canvas ref={symbolCanvas} width={480} height={260} className="w-full border border-[#343B47] rounded" />
            {mode === 'variant' ? (
              <label className="block">Varianta zařízení
                <select aria-label="Varianta footprintu" value={variantName} onChange={(event) => setVariantName(event.target.value)} className={`${fieldClass} mt-1`}>
                  {getDeviceVariants(deviceset).map((option) => <option key={option.name} value={option.name}>{option.name || '(výchozí)'} — {option.packageName || 'Bez pouzdra'}</option>)}
                </select>
              </label>
            ) : <>
              <label className="block">Knihovna pouzdra
                <select aria-label="Knihovna pouzdra" value={packageLibraryId} className={`${fieldClass} mt-1`} onChange={(event) => {
                  const lib = libraries.find((candidate) => candidate.id === event.target.value);
                  if (lib) choosePackage(lib, Object.keys(lib.packages).sort()[0]);
                }}>
                  {!packageLibraries.some((lib) => lib.id === packageLibraryId) && <option value={packageLibraryId}>Vyberte knihovnu</option>}
                  {packageLibraries.map((lib) => <option key={lib.id} value={lib.id}>{lib.name}</option>)}
                </select>
              </label>
              <label className="block">Pouzdro
                <select aria-label="Vlastní pouzdro" value={packageName} className={`${fieldClass} mt-1`} onChange={(event) => { if (packageLibrary) choosePackage(packageLibrary, event.target.value); }}>
                  {!packageLibrary?.packages[packageName] && <option value={packageName}>Vyberte pouzdro</option>}
                  {Object.keys(packageLibrary?.packages || {}).sort().map((name) => <option key={name}>{name}</option>)}
                </select>
              </label>
              <div className="flex items-center justify-between gap-2">
                <span>Piny → pady</span>
                <button className="text-[#A6CFFF]" onClick={() => setConnects(pins.filter((pin) =>
                  pins.filter((candidate) => candidate.pin === pin.pin).length === 1 && pads.some((pad) => pad.name === pin.pin)
                ).map((pin) => ({ gate: pin.gate, pin: pin.pin, pad: pin.pin })))}>Přiřadit shodná jména</button>
              </div>
              <div className="max-h-52 overflow-y-auto border border-[#343B47] rounded">
                {pins.map((pin, index) => {
                  const mapping = connects.find((connect) => connect.gate === pin.gate && connect.pin === pin.pin);
                  return <button key={JSON.stringify([pin.gate, pin.pin])} aria-pressed={index === activePin} onClick={() => { setActivePin(index); setEditPads(false); }} className={`w-full px-2 py-1.5 flex justify-between gap-3 text-left font-mono-cad ${index === activePin ? 'bg-[#2E7DDF] text-white' : 'hover:bg-[#2B3340]'}`}>
                    <span>{pin.gate}.{pin.pin}{pin.optional ? ' (NC)' : ''}</span><span>{mapping?.pad || '—'}</span>
                  </button>;
                })}
                {!pins.length && <p className="p-2 text-[#8B95A5]">Samostatné pouzdro bez schématických pinů.</p>}
              </div>
            </>}
          </div>
          <div className="p-4 space-y-3 min-w-0">
            {mode === 'custom' && <>
              <div className="flex flex-wrap gap-3 items-center">
                <label className="flex gap-2 items-center"><input type="checkbox" checked={editPads} onChange={(event) => setEditPads(event.target.checked)} />Upravit rozmístění padů</label>
                <span className="text-[#8B95A5]">{editPads ? 'Vyberte pad a klikněte na jeho nové místo, nebo zadejte X/Y.' : 'Vyberte pin vlevo a klikáním zapněte jeho pady. Pin může mít více padů.'}</span>
              </div>
              {editPads && <div className="flex flex-wrap gap-2 items-center">
                <select aria-label="Upravovaný pad" value={selectedPad} onChange={(event) => setSelectedPad(event.target.value)} className={`${fieldClass} max-w-36`}><option value="">Vyberte pad</option>{pads.map((pad) => <option key={pad.name}>{pad.name}</option>)}</select>
                {chosenPad && <>
                  <label>X (mm) <input aria-label="X padu" type="number" step="0.05" value={chosenPad.x} className={`${fieldClass} max-w-28`} onChange={(event) => { if (Number.isFinite(event.target.valueAsNumber)) movePad(event.target.valueAsNumber, chosenPad.y); }} /></label>
                  <label>Y (mm) <input aria-label="Y padu" type="number" step="0.05" value={chosenPad.y} className={`${fieldClass} max-w-28`} onChange={(event) => { if (Number.isFinite(event.target.valueAsNumber)) movePad(chosenPad.x, event.target.valueAsNumber); }} /></label>
                </>}
              </div>}
            </>}
            <svg ref={svgRef} aria-label="Interaktivní náhled pouzdra" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} className="w-full h-72 md:h-96 bg-[#090C10] border border-[#343B47] rounded" onClick={(event) => {
              if (!editPads || mode !== 'custom' || !selectedPad || !svgRef.current) return;
              const transform = svgRef.current.getScreenCTM();
              if (!transform) return;
              const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
              movePad(Math.round(point.x * 1000) / 1000, -Math.round(point.y * 1000) / 1000);
            }}>
              <g transform="scale(1,-1)" pointerEvents="none">
                {pkg?.wires.map((wire, index) => <polyline key={`w${index}`} points={computeEagleArcPoints(wire.x1, wire.y1, wire.x2, wire.y2, wire.curve).map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#8B95A5" strokeWidth={wire.width || 0.1} />)}
                {pkg?.rects.map((rect, index) => <rect key={`r${index}`} x={Math.min(rect.x1, rect.x2)} y={Math.min(rect.y1, rect.y2)} width={Math.abs(rect.x2 - rect.x1)} height={Math.abs(rect.y2 - rect.y1)} fill="none" stroke="#64748B" strokeWidth={0.1} />)}
                {pkg?.circles.map((circle, index) => <circle key={`c${index}`} cx={circle.x} cy={circle.y} r={circle.radius} fill="none" stroke="#8B95A5" strokeWidth={circle.width || 0.1} />)}
                {pkg?.holes.map((hole, index) => <circle key={`h${index}`} cx={hole.x} cy={hole.y} r={hole.drill / 2} fill="none" stroke="#64748B" strokeWidth={0.1} />)}
              </g>
              {pads.map((pad) => {
                const color = mode === 'custom' && (editPads ? selectedPad === pad.name : activeMapping.includes(pad.name)) ? '#58A6FF' : 'drill' in pad ? '#39B37A' : '#E86060';
                const radius = 'drill' in pad ? Math.max(pad.diameter, pad.drill + 0.2) / 2 : 0;
                return <g key={pad.name} role="button" aria-label={`Pad ${pad.name}`} tabIndex={0} className="cursor-pointer outline-none focus:opacity-60" onClick={(event) => { event.stopPropagation(); togglePad(pad.name); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); togglePad(pad.name); } }}>
                  {'drill' in pad ? <g transform={`rotate(${-(pad.rot || 0)} ${pad.x} ${-pad.y})`} fill={color}>
                    {pad.shape === 'square' ? <rect x={pad.x - radius} y={-pad.y - radius} width={radius * 2} height={radius * 2} /> :
                      pad.shape === 'long' ? <rect x={pad.x - radius * 1.4} y={-pad.y - radius * 0.85} width={radius * 2.8} height={radius * 1.7} rx={radius * 0.85} /> :
                        pad.shape === 'octagon' ? <polygon points={Array.from({ length: 8 }, (_, index) => `${pad.x + radius * Math.cos(Math.PI / 8 + index * Math.PI / 4)},${-pad.y + radius * Math.sin(Math.PI / 8 + index * Math.PI / 4)}`).join(' ')} /> :
                          <circle cx={pad.x} cy={-pad.y} r={radius} />}
                  </g> :
                    <rect x={pad.x - pad.dx / 2} y={-pad.y - pad.dy / 2} width={pad.dx} height={pad.dy} rx={Math.min(pad.dx, pad.dy) * Math.max(0, Math.min(100, pad.roundness || 0)) / 200} transform={`rotate(${-(pad.rot || 0)} ${pad.x} ${-pad.y})`} fill={color} />}
                  {'drill' in pad && <circle cx={pad.x} cy={-pad.y} r={pad.drill / 2} fill="#090C10" />}
                  <text x={pad.x} y={-pad.y} fill="white" textAnchor="middle" dominantBaseline="central" fontSize={Math.min(bounds.width / 28, 0.8)} stroke="#090C10" strokeWidth={0.04} paintOrder="stroke">{pad.name}</text>
                </g>;
              })}
              {!pkg && <text x={0} y={0} fill="#8B95A5" fontSize={0.5} textAnchor="middle">Bez pouzdra</text>}
            </svg>
            {mode === 'custom' && <p aria-live="polite" className={errors.length ? 'text-amber-300' : 'text-emerald-300'}>
              {errors.length ? `${errors[0]}${errors.length > 1 ? ` Zbývá ${errors.length} položek.` : ''}` : `Mapování připraveno: ${connects.length} pinů, ${pads.length} padů.`}
            </p>}
            {request.partName && <p className="text-amber-300/90">Změna pouzdra může vyžadovat přeroutování. Stávající spoje se nemažou; po změně spusťte Ratsnest a DRC.</p>}
          </div>
        </div>
        <div className="p-3 border-t border-[#343B47] flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 bg-[#282F3B] rounded">Zrušit</button>
          <button disabled={mode === 'custom' && errors.length > 0} onClick={() => { if (mode === 'variant') onVariant(variantName); else if (draftPackage && !errors.length) onCustom(draftPackage, connects); }} className="px-4 py-2 bg-[#2E7DDF] text-white rounded disabled:opacity-40">{request.partName ? 'Použít pouzdro' : 'Použít a vložit součástku'}</button>
        </div>
      </div>
    </div>
  );
}
