import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import type { EagleDeviceSet, EagleLibrary } from '../types/eagle';
import { drawDeviceSymbolPreview, drawPackageFootprintPreview } from '../engine/eaglePreview';
import { getDeviceVariantLabel, getDeviceVariants } from '../engine/deviceVariants';

interface AddPartDialogProps {
  open: boolean;
  libraries: EagleLibrary[];
  onClose: () => void;
  onSelectDevice: (library: EagleLibrary, deviceset: EagleDeviceSet, deviceName: string) => void;
  onCustomFootprint: (library: EagleLibrary, deviceset: EagleDeviceSet, deviceName: string) => void;
  onManageLibraries: () => void;
}

const libraryKey = (library: EagleLibrary) => library.name.replace(/\.lbr$/i, '').toLowerCase();
const entryKey = (library: EagleLibrary, deviceset: EagleDeviceSet, deviceName: string) =>
  JSON.stringify([libraryKey(library), deviceset.name, deviceName]);

export const AddPartDialog: React.FC<AddPartDialogProps> = ({
  open,
  libraries,
  onClose,
  onSelectDevice,
  onCustomFootprint,
  onManageLibraries,
}) => {
  const [query, setQuery] = useState('');
  const [expandedLibs, setExpandedLibs] = useState<Record<string, boolean>>({});
  const [expandedDevices, setExpandedDevices] = useState<Record<string, boolean>>({});
  const [packageFilter, setPackageFilter] = useState('all');
  const enabledLibraries = useMemo(() => libraries.filter((l) => l.enabled), [libraries]);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enabledLibraries
      .map((lib) => {
        const devices = Object.values(lib.devicesets)
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
          .map((deviceset) => {
            const familyMatches = !q || [deviceset.name, deviceset.description, lib.name].some((value) => value.toLowerCase().includes(q));
            const variants = getDeviceVariants(deviceset).filter((variant) => {
              const pkg = lib.packages[variant.packageName];
              const matchesPackage = packageFilter === 'all' ||
                (packageFilter === 'tht' && Boolean(pkg?.pads.length)) ||
                (packageFilter === 'smd' && Boolean(pkg?.smds.length)) ||
                (packageFilter === 'none' && (!variant.packageName || variant.packageName === 'SUPPLY_NONE'));
              return matchesPackage && (familyMatches ||
                [getDeviceVariantLabel(deviceset, variant), variant.name, variant.packageName].some((value) => value.toLowerCase().includes(q)));
            });
            return { deviceset, variants };
          })
          .filter(({ variants }) => variants.length > 0);
        return { library: lib, devices };
      })
      .filter((g) => g.devices.length > 0);
  }, [enabledLibraries, query, packageFilter]);

  const flatEntries = useMemo(
    () => grouped.flatMap((g) => g.devices.flatMap(({ deviceset, variants }) =>
      variants.map((variant) => ({ library: g.library, deviceset, variant })))),
    [grouped]
  );

  const [selectedKey, setSelectedKey] = useState<string>('');
  const selected =
    flatEntries.find((e) => entryKey(e.library, e.deviceset, e.variant.name) === selectedKey) || flatEntries[0] || null;

  const symCanvasRef = useRef<HTMLCanvasElement>(null);
  const pkgCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (open) {
      setExpandedLibs({});
      setExpandedDevices({});
      setQuery('');
      setPackageFilter('all');
      setSelectedKey('');
    }
  }, [open]);

  // Draw auto-fitted multi-gate Symbol & Footprint previews
  useEffect(() => {
    if (!open || !selected) return;
    if (symCanvasRef.current) {
      drawDeviceSymbolPreview(symCanvasRef.current, selected.library, selected.deviceset, false);
    }
    if (pkgCanvasRef.current) {
      const pkg = selected.library.packages[selected.variant.packageName];
      drawPackageFootprintPreview(pkgCanvasRef.current, pkg, selected.variant.packageName);
    }
  }, [open, selected]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label="Přidat součástku"
        aria-modal="true"
        className="w-full max-w-6xl h-[84vh] bg-[#1E2229] border border-[#343B47] rounded-lg shadow-2xl overflow-hidden flex flex-col"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
          if (e.key === 'Enter' && selected && !(e.target instanceof HTMLSelectElement) && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault();
            onSelectDevice(selected.library, selected.deviceset, selected.variant.name);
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

        <div className="p-3 border-t border-[#2E3440] order-2 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-52">
            <Search className="w-4 h-4 text-[#8B95A5] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Hledat součástku"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Hledat název, popis, knihovnu nebo pouzdro…"
              className="w-full bg-[#13161B] border border-[#343B47] rounded pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-[#2E7DDF]"
            />
          </div>
          <select aria-label="Typ pouzdra" value={packageFilter} onChange={(e) => setPackageFilter(e.target.value)} className="bg-[#13161B] border border-[#343B47] rounded px-2 py-2 text-xs text-white">
            <option value="all">Všechna pouzdra</option>
            <option value="tht">THT — vývodové</option>
            <option value="smd">SMD — povrchové</option>
            <option value="none">Bez pouzdra</option>
          </select>
          <span className="text-xs text-[#8B95A5]">{grouped.length} knihoven / {flatEntries.length} variant</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 flex-1 min-h-0 overflow-hidden">
          {/* Authentic Collapsible Library Tree */}
          <div className="md:col-span-7 border-r border-[#2E3440] overflow-y-auto p-2 space-y-1 text-xs select-none">
            <div className="sticky top-0 z-10 grid grid-cols-2 gap-2 px-2 py-2 bg-[#242A34] text-[#8B95A5] border-b border-[#343B47]">
              <span>Knihovna / součástka / varianta</span><span className="text-right">Pouzdro</span>
            </div>
            {grouped.length === 0 ? (
              <div className="text-xs text-[#8B95A5] p-4 text-center">
                Žádná součástka neodpovídá filtru. Zkontrolujte aktivní knihovny (USE) v Control Panelu.
              </div>
            ) : (
              grouped.map(({ library, devices }) => {
                const key = libraryKey(library);
                const isOpen = expandedLibs[key] ?? Boolean(query.trim());
                return (
                  <div key={key}>
                    <button
                      aria-expanded={isOpen}
                      onClick={() => setExpandedLibs((prev) => ({ ...prev, [key]: !isOpen }))}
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
                        {devices.map(({ deviceset: ds, variants }) => {
                          const familyKey = JSON.stringify([key, ds.name]);
                          const multiple = getDeviceVariants(ds).length > 1;
                          const expanded = expandedDevices[familyKey] ?? Boolean(query.trim());
                          const choose = (deviceName: string) => {
                            onSelectDevice(library, ds, deviceName);
                            onClose();
                          };
                          return (
                            <div key={familyKey}>
                              {multiple && (
                                <button
                                  aria-expanded={expanded}
                                  onClick={() => {
                                    setExpandedDevices((prev) => ({ ...prev, [familyKey]: !expanded }));
                                    if (selected?.deviceset !== ds) setSelectedKey(entryKey(library, ds, variants[0].name));
                                  }}
                                  className="w-full flex items-center gap-1 px-2 py-1.5 text-left text-[#C5CCD6] hover:bg-[#262C36] rounded font-mono-cad"
                                >
                                  {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                                  <span>{ds.name}</span>
                                  <span className="ml-auto text-[10px] text-[#8B95A5]">Varianty: {variants.length}</span>
                                </button>
                              )}
                              {(!multiple || expanded) && variants.map((variant) => {
                                const key = entryKey(library, ds, variant.name);
                                const isSel = selected && entryKey(selected.library, selected.deviceset, selected.variant.name) === key;
                                return (
                                  <button
                                    key={key}
                                    onClick={() => setSelectedKey(key)}
                                    onDoubleClick={() => choose(variant.name)}
                                    className={`w-full text-left px-2.5 py-1.5 rounded transition-colors ${multiple ? 'pl-7' : ''} ${
                                      isSel ? 'bg-[#2E7DDF] text-white' : 'text-[#C5CCD6] hover:bg-[#262C36]'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2 font-mono-cad">
                                      <span className="font-medium">{getDeviceVariantLabel(ds, variant)}</span>
                                      <span className={`text-[10px] ${isSel ? 'text-white/80' : 'text-[#8B95A5]'}`}>
                                        {variant.packageName === 'SUPPLY_NONE' ? 'Supply' : variant.packageName || 'Bez pouzdra'}
                                      </span>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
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
          <div className="md:col-span-5 p-4 flex flex-col gap-3 overflow-y-auto bg-[#181B20]">
            {selected ? (
              <>
                <label className="text-xs text-[#C5CCD6]">
                  Varianta zařízení
                  <select
                    aria-label="Varianta zařízení"
                    value={selected.variant.name}
                    onChange={(e) => {
                      const key = entryKey(selected.library, selected.deviceset, e.target.value);
                      setSelectedKey(key);
                      if (!flatEntries.some((entry) => entryKey(entry.library, entry.deviceset, entry.variant.name) === key)) {
                        setQuery('');
                        setPackageFilter('all');
                      }
                    }}
                    className="mt-1 w-full bg-[#13161B] border border-[#343B47] rounded px-2 py-1.5 text-white font-mono-cad"
                  >
                    {getDeviceVariants(selected.deviceset).map((variant) => (
                      <option key={variant.name} value={variant.name}>
                        {variant.name || '(výchozí)'} — {variant.packageName || 'Bez pouzdra'}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] text-[#8B95A5] mb-1 font-mono-cad">
                      Symbol: {selected.deviceset.symbolName}
                    </div>
                    <canvas
                      ref={symCanvasRef}
                      width={400}
                      height={320}
                      className="w-full h-auto rounded border border-[#2E3440]"
                    />
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8B95A5] mb-1 font-mono-cad">
                      Footprint: {selected.variant.packageName || 'Bez pouzdra'}
                    </div>
                    <canvas
                      ref={pkgCanvasRef}
                      width={400}
                      height={320}
                      className="w-full h-auto rounded border border-[#2E3440]"
                    />
                  </div>
                </div>
                <button onClick={() => onCustomFootprint(selected.library, selected.deviceset, selected.variant.name)} className="px-3 py-2 text-xs text-[#A6CFFF] border border-[#425875] rounded hover:bg-[#26384F]">
                  Vlastní footprint a mapování pinů…
                </button>
                <div className="text-xs space-y-1.5 text-[#C5CCD6] bg-[#1D2128] border border-[#2E3440] rounded p-3">
                  <div className="font-semibold text-white font-mono-cad">{selected.deviceset.name}</div>
                  <div>{selected.deviceset.description}</div>
                  <div className="font-mono-cad text-[11px] text-[#94A3B8] pt-1">
                    Knihovna: {selected.library.name} · Prefix: {selected.deviceset.prefix} · Piny:{' '}
                    {selected.variant.connects.length}
                  </div>
                </div>
              </>
            ) : (
              <div className="text-xs text-[#8B95A5]">Vyberte součástku pro náhled.</div>
            )}
          </div>
        </div>

        <div className="px-4 py-3 bg-[#16191F] border-t border-[#2E3440] order-3 flex flex-wrap gap-2 items-center justify-between text-xs">
          <div className="flex items-center gap-3">
            <button onClick={onManageLibraries} className="text-[#A6CFFF] hover:text-white">Správa knihoven</button>
            <button onClick={() => { setExpandedLibs(Object.fromEntries(grouped.map(({ library }) => [library.id, false]))); setExpandedDevices({}); }} className="text-[#8B95A5] hover:text-white">Sbalit vše</button>
            <span className="text-[#8B95A5] hidden lg:inline">Dvojklik nebo Enter vloží vybranou variantu.</span>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-4 py-1.5 bg-[#262C36] hover:bg-[#323A47] text-[#C5CCD6] font-medium rounded">
              Zrušit
            </button>
            <button
              disabled={!selected}
              onClick={() => {
                if (selected) {
                  onSelectDevice(selected.library, selected.deviceset, selected.variant.name);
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
