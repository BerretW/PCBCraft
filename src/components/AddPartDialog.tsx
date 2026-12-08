import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import type { EagleDeviceSet, EagleLibrary } from '../types/eagle';
import { drawDeviceSymbolPreview, drawPackageFootprintPreview } from '../engine/eaglePreview';

interface AddPartDialogProps {
  open: boolean;
  libraries: EagleLibrary[];
  onClose: () => void;
  onSelectDevice: (library: EagleLibrary, deviceset: EagleDeviceSet) => void;
}

export const AddPartDialog: React.FC<AddPartDialogProps> = ({
  open,
  libraries,
  onClose,
  onSelectDevice,
}) => {
  const [query, setQuery] = useState('');
  const [expandedLibs, setExpandedLibs] = useState<Record<string, boolean>>({});
  const enabledLibraries = useMemo(() => libraries.filter((l) => l.enabled), [libraries]);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enabledLibraries
      .map((lib) => {
        const devices = Object.values(lib.devicesets)
          .filter(
            (ds) =>
              !q ||
              ds.name.toLowerCase().includes(q) ||
              ds.description.toLowerCase().includes(q) ||
              lib.name.toLowerCase().includes(q) ||
              ds.packageName.toLowerCase().includes(q)
          )
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        return { library: lib, devices };
      })
      .filter((g) => g.devices.length > 0);
  }, [enabledLibraries, query]);

  const flatEntries = useMemo(
    () => grouped.flatMap((g) => g.devices.map((deviceset) => ({ library: g.library, deviceset }))),
    [grouped]
  );

  const [selectedKey, setSelectedKey] = useState<string>('');
  const selected =
    flatEntries.find((e) => `${e.library.id}::${e.deviceset.name}` === selectedKey) || flatEntries[0] || null;

  const symCanvasRef = useRef<HTMLCanvasElement>(null);
  const pkgCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (open) {
      const initExpanded: Record<string, boolean> = {};
      enabledLibraries.forEach((l) => {
        initExpanded[l.id] = true;
      });
      setExpandedLibs(initExpanded);
    }
  }, [open, enabledLibraries.length]);

  useEffect(() => {
    if (flatEntries.length > 0 && !flatEntries.some((e) => `${e.library.id}::${e.deviceset.name}` === selectedKey)) {
      setSelectedKey(`${flatEntries[0].library.id}::${flatEntries[0].deviceset.name}`);
    }
  }, [flatEntries, selectedKey]);

  // Draw auto-fitted multi-gate Symbol & Footprint previews
  useEffect(() => {
    if (!open || !selected) return;
    if (symCanvasRef.current) {
      drawDeviceSymbolPreview(symCanvasRef.current, selected.library, selected.deviceset, false);
    }
    if (pkgCanvasRef.current) {
      const pkg = selected.library.packages[selected.deviceset.packageName];
      drawPackageFootprintPreview(pkgCanvasRef.current, pkg, selected.deviceset.packageName);
    }
  }, [open, selected]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div
        className="w-full max-w-3xl bg-[#1E2229] border border-[#343B47] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[84vh]"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          if (e.key === 'Enter' && selected) {
            onSelectDevice(selected.library, selected.deviceset);
            onClose();
          }
        }}
      >
        <div className="px-4 py-3 bg-[#16191F] border-b border-[#2E3440] flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-white">ADD — Přidat součástku z knihoven (.lbr)</h2>
          <button onClick={onClose} className="text-[#8B95A5] hover:text-white p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 border-b border-[#2E3440]">
          <div className="relative">
            <Search className="w-4 h-4 text-[#8B95A5] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Hledat *součástku* (např. GND, +3V3, 0603, 2N7002, SOIC-8, ESP32, USB-C)..."
              className="w-full bg-[#13161B] border border-[#343B47] rounded pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-[#2E7DDF]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 flex-1 min-h-0 overflow-hidden">
          {/* Authentic Collapsible Library Tree */}
          <div className="md:col-span-6 border-r border-[#2E3440] overflow-y-auto p-2 space-y-1 text-xs select-none">
            {grouped.length === 0 ? (
              <div className="text-xs text-[#8B95A5] p-4 text-center">
                Žádná součástka neodpovídá filtru. Zkontrolujte aktivní knihovny (USE) v Control Panelu.
              </div>
            ) : (
              grouped.map(({ library, devices }) => {
                const isOpen = expandedLibs[library.id] ?? true;
                return (
                  <div key={library.id}>
                    <button
                      onClick={() => setExpandedLibs((prev) => ({ ...prev, [library.id]: !isOpen }))}
                      className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded text-left font-semibold text-[#E6E9EF] hover:bg-[#262C36]"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[#8B95A5]" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[#8B95A5]" />
                      )}
                      <BookOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="font-mono-cad truncate">{library.name}</span>
                      <span className="text-[10px] text-[#8B95A5] ml-auto">({devices.length})</span>
                    </button>

                    {isOpen && (
                      <div className="pl-5 mt-0.5 space-y-0.5">
                        {devices.map((ds) => {
                          const key = `${library.id}::${ds.name}`;
                          const isSel = selected && `${selected.library.id}::${selected.deviceset.name}` === key;
                          return (
                            <button
                              key={key}
                              onClick={() => setSelectedKey(key)}
                              onDoubleClick={() => {
                                onSelectDevice(library, ds);
                                onClose();
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded transition-colors ${
                                isSel ? 'bg-[#2E7DDF] text-white' : 'text-[#C5CCD6] hover:bg-[#262C36]'
                              }`}
                            >
                              <div className="flex items-center justify-between font-mono-cad">
                                <span className="font-medium">{ds.name}</span>
                                <span className={`text-[10px] ${isSel ? 'text-white/80' : 'text-[#8B95A5]'}`}>
                                  {ds.packageName === 'SUPPLY_NONE' ? 'Supply' : ds.packageName}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Dual Symbol + Footprint Preview */}
          <div className="md:col-span-6 p-4 flex flex-col gap-3 overflow-y-auto bg-[#181B20]">
            {selected ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] text-[#8B95A5] mb-1 font-mono-cad">
                      Symbol: {selected.deviceset.symbolName}
                    </div>
                    <canvas
                      ref={symCanvasRef}
                      width={185}
                      height={145}
                      className="w-full h-[145px] rounded border border-[#2E3440]"
                    />
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8B95A5] mb-1 font-mono-cad">
                      Footprint: {selected.deviceset.packageName}
                    </div>
                    <canvas
                      ref={pkgCanvasRef}
                      width={185}
                      height={145}
                      className="w-full h-[145px] rounded border border-[#2E3440]"
                    />
                  </div>
                </div>
                <div className="text-xs space-y-1.5 text-[#C5CCD6] bg-[#1D2128] border border-[#2E3440] rounded p-3">
                  <div className="font-semibold text-white font-mono-cad">{selected.deviceset.name}</div>
                  <div>{selected.deviceset.description}</div>
                  <div className="font-mono-cad text-[11px] text-[#94A3B8] pt-1">
                    Knihovna: {selected.library.name} · Prefix: {selected.deviceset.prefix} · Piny:{' '}
                    {selected.deviceset.connects.length || selected.library.symbols[selected.deviceset.symbolName]?.pins.length || 0}
                  </div>
                </div>
              </>
            ) : (
              <div className="text-xs text-[#8B95A5]">Vyberte součástku pro náhled.</div>
            )}
          </div>
        </div>

        <div className="px-4 py-3 bg-[#16191F] border-t border-[#2E3440] flex items-center justify-between text-xs">
          <span className="text-[#8B95A5]">Tip: Dvojklikem nebo klávesou Enter součástku ihned vyberete (Pravé tlačítko = otočit)</span>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-4 py-1.5 bg-[#262C36] hover:bg-[#323A47] text-[#C5CCD6] font-medium rounded">
              Zrušit
            </button>
            <button
              disabled={!selected}
              onClick={() => {
                if (selected) {
                  onSelectDevice(selected.library, selected.deviceset);
                  onClose();
                }
              }}
              className="px-4 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] disabled:opacity-40 text-white font-medium rounded"
            >
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
