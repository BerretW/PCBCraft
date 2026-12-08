import React, { useMemo } from 'react';
import { CheckCircle2, Layers, PlusCircle, X, Zap } from 'lucide-react';
import type { EagleLibrary, EagleProject } from '../types/eagle';
import { findDeviceSet } from '../engine/eagleCadOps';

interface InvokeGateModalProps {
  open: boolean;
  partName: string | null;
  project: EagleProject;
  libraries: EagleLibrary[];
  activeSheet: number;
  onStartPlaceGate: (partName: string, gateName: string) => void;
  onJumpToSheet?: (sheetNumber: number) => void;
  onClose: () => void;
}

export const InvokeGateModal: React.FC<InvokeGateModalProps> = ({
  open,
  partName,
  project,
  libraries,
  activeSheet,
  onStartPlaceGate,
  onJumpToSheet,
  onClose,
}) => {
  const part = useMemo(
    () => (partName ? project.schematic.parts.find((p) => p.name === partName) || null : null),
    [partName, project.schematic.parts]
  );

  const gateEntries = useMemo(() => {
    if (!part) return [];
    const found = findDeviceSet(libraries, part.library, part.deviceset, undefined, part.device);
    const ds = found?.deviceset;
    const lib = found?.library;
    const defs =
      ds?.gates && ds.gates.length > 0
        ? ds.gates
        : [{ name: 'G$1', symbol: ds?.symbolName || part.deviceset, x: 0, y: 0, addlevel: 'next' }];

    return defs.map((g) => {
      const placedInst = project.schematic.instances.find(
        (inst) => inst.part === part.name && inst.gate === g.name
      );
      const sym = lib?.symbols[g.symbol];
      const pins = sym?.pins.map((p) => p.name) || [];
      const isPower =
        g.addlevel === 'request' ||
        /^(PWR|P|VCC|VDD|SUP)/i.test(g.name) ||
        (sym?.pins.length ? sym.pins.every((p) => p.direction === 'pwr' || p.direction === 'sup') : false);

      return {
        name: g.name,
        symbolName: g.symbol,
        addlevel: g.addlevel || 'next',
        isPower,
        pins,
        placedInst,
      };
    });
  }, [part, libraries, project.schematic.instances]);

  if (!open || !part) return null;

  const placedCount = gateEntries.filter((g) => Boolean(g.placedInst)).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#1A1E25] border border-[#343C4A] rounded-lg shadow-2xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 bg-[#14171D] border-b border-[#2A303C] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-400" />
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                INVOKE — Bloky / Hradla součástky {part.name}
              </h2>
              <p className="text-[11px] text-[#8B95A5]">
                {part.deviceset} ({part.value || '—'}) · {part.library} · Umístěno {placedCount}/{gateEntries.length} bloků
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 text-[#8B95A5] hover:text-white rounded hover:bg-[#252A34]"
            title="Zavřít"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-2.5 text-xs max-h-[68vh] overflow-y-auto">
          <div className="text-[11px] text-[#9AA5B4] bg-[#14171D] border border-[#2A303C] rounded px-3 py-2">
            Vyberte blok (hradla A/B nebo skryté napájení PWR), který chcete vytáhnout na{' '}
            <strong className="text-white">List {activeSheet}</strong>. Stejně jako v desktopovém EAGLE můžete
            jednotlivé bloky jedné součástky umístit i na různé listy schématu.
          </div>

          <div className="space-y-2">
            {gateEntries.map((gate) => {
              const placed = gate.placedInst;
              return (
                <div
                  key={gate.name}
                  className={`p-3 rounded border flex items-center justify-between gap-3 ${
                    placed
                      ? 'bg-[#151A22] border-[#2A3342]'
                      : 'bg-[#1D232E] border-amber-500/40'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-cad font-bold text-white text-xs">
                        {part.name}
                        {gate.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[#252C38] text-[#CBD5E1] font-mono-cad text-[10px]">
                        {gate.symbolName}
                      </span>
                      {gate.isPower && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-950/70 border border-amber-600/40 text-amber-300 text-[10px]">
                          <Zap className="w-2.5 h-2.5" />
                          Napájení (request)
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#8B95A5] font-mono-cad truncate">
                      Piny ({gate.pins.length}): {gate.pins.join(', ') || '—'}
                    </div>
                    {placed ? (
                      <div className="text-[11px] text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        Umístěno na Listu {placed.sheet || 1} (X {placed.x.toFixed(1)}, Y {placed.y.toFixed(1)})
                      </div>
                    ) : (
                      <div className="text-[11px] text-amber-300">
                        Nevytaženo — připraveno k umístění na schéma
                      </div>
                    )}
                  </div>

                  <div className="shrink-0 flex items-center gap-1.5">
                    {placed ? (
                      onJumpToSheet && (placed.sheet || 1) !== activeSheet ? (
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToSheet(placed.sheet || 1);
                            onClose();
                          }}
                          className="px-2.5 py-1.5 rounded bg-[#252C38] hover:bg-[#313B4B] text-sky-300 text-[11px] font-medium"
                        >
                          Přejít na List {placed.sheet || 1}
                        </button>
                      ) : (
                        <span className="px-2 py-1 rounded bg-emerald-950/50 border border-emerald-700/40 text-emerald-300 text-[10px] font-mono-cad">
                          Na schématu
                        </span>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onStartPlaceGate(part.name, gate.name);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold shadow"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        Vytáhnout
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="px-4 py-2.5 bg-[#14171D] border-t border-[#2A303C] flex items-center justify-between text-[11px] text-[#8B95A5]">
          <span>Tip: Nástroj INVOKE (klávesa K) nebo pravý klik na součástku</span>
          <button
            onClick={onClose}
            className="px-3 py-1 rounded bg-[#252A34] hover:bg-[#313846] text-[#E6E9EF] text-xs"
          >
            Zavřít
          </button>
        </div>
      </div>
    </div>
  );
};
