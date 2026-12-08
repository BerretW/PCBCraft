import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  RotateCw,
  Type,
  X,
} from 'lucide-react';
import type { EagleText } from '../types/eagle';

export interface RichTextFormValues {
  value: string;
  size: number;
  layer: number;
  rot: number;
  font: 'vector' | 'proportional' | 'fixed';
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  lineSpacing: number;
  color: string; // '' = default layer color
}

interface RichTextModalProps {
  open: boolean;
  mode: 'schematic' | 'board';
  title?: string;
  initialValues: Partial<EagleText>;
  onSave: (values: RichTextFormValues) => void;
  onClose: () => void;
}

const SCHEMATIC_TEXT_LAYERS = [
  { num: 97, label: '97 Info (Poznámky)' },
  { num: 94, label: '94 Symbols' },
  { num: 95, label: '95 Names' },
  { num: 96, label: '96 Values' },
];

const BOARD_TEXT_LAYERS = [
  { num: 21, label: '21 tPlace (Horní potisk)' },
  { num: 22, label: '22 bPlace (Spodní potisk)' },
  { num: 25, label: '25 tNames (Názvy Top)' },
  { num: 26, label: '26 bNames (Názvy Bot)' },
  { num: 51, label: '51 tDocu (Dokumentace Top)' },
  { num: 48, label: '48 Document (Výkres)' },
  { num: 1, label: '1 Top (Měď horní)' },
  { num: 16, label: '16 Bottom (Měď spodní)' },
];

const QUICK_COLORS = [
  { hex: '', label: 'Dle vrstvy' },
  { hex: '#F8FAFC', label: 'Bílá' },
  { hex: '#FACC15', label: 'Žlutá' },
  { hex: '#38BDF8', label: 'Azurová' },
  { hex: '#4ADE80', label: 'Zelená' },
  { hex: '#F87171', label: 'Červená' },
  { hex: '#C084FC', label: 'Fialová' },
  { hex: '#FB923C', label: 'Oranžová' },
];

export const RichTextModal: React.FC<RichTextModalProps> = ({
  open,
  mode,
  title,
  initialValues,
  onSave,
  onClose,
}) => {
  const defaultLayer = mode === 'board' ? 21 : 97;
  const defaultSize = mode === 'board' ? 1.27 : 2.2;

  const [value, setValue] = useState('');
  const [size, setSize] = useState(defaultSize);
  const [layer, setLayer] = useState(defaultLayer);
  const [rot, setRot] = useState(0);
  const [font, setFont] = useState<'vector' | 'proportional' | 'fixed'>('vector');
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [align, setAlign] = useState<'left' | 'center' | 'right'>('left');
  const [lineSpacing, setLineSpacing] = useState(1.32);
  const [color, setColor] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setValue(initialValues.value ?? '');
    setSize(initialValues.size ?? defaultSize);
    setLayer(initialValues.layer ?? defaultLayer);
    setRot(initialValues.rot ?? 0);
    setFont(initialValues.font ?? 'vector');
    setBold(Boolean(initialValues.bold));
    setItalic(Boolean(initialValues.italic));
    setAlign(initialValues.align ?? 'left');
    setLineSpacing(initialValues.lineSpacing ?? 1.32);
    setColor(initialValues.color ?? '');
    window.setTimeout(() => textareaRef.current?.focus(), 20);
  }, [open, initialValues, defaultLayer, defaultSize]);

  if (!open) return null;

  const layerOptions = mode === 'board' ? BOARD_TEXT_LAYERS : SCHEMATIC_TEXT_LAYERS;

  const wrapSelection = (marker: '**' | '*') => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) {
      const next = value.slice(0, start) + `${marker}text${marker}` + value.slice(end);
      setValue(next);
      window.setTimeout(() => {
        el.focus();
        el.setSelectionRange(start + marker.length, start + marker.length + 4);
      }, 0);
      return;
    }
    const selected = value.slice(start, end);
    const next = value.slice(0, start) + `${marker}${selected}${marker}` + value.slice(end);
    setValue(next);
    window.setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + marker.length, end + marker.length);
    }, 0);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!value.trim()) return;
    onSave({
      value,
      size: Math.max(0.4, Math.min(25, size || defaultSize)),
      layer,
      rot: ((rot % 360) + 360) % 360,
      font,
      bold,
      italic,
      align,
      lineSpacing: Math.max(0.9, Math.min(2.6, lineSpacing || 1.32)),
      color,
    });
  };

  const previewLines = (value || 'Ukázka textu\n**Tučný řádek** · *Kurzíva*').split('\n');
  const previewFontClass =
    font === 'proportional' ? 'font-sans' : 'font-mono-cad';

  const renderPreviewLine = (line: string) => {
    const parts = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return <strong key={idx} className="font-bold">{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        return <em key={idx} className="italic">{part.slice(1, -1)}</em>;
      }
      return <span key={idx}>{part}</span>;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-xl bg-[#1A1E26] border border-[#343C4A] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#14171D] border-b border-[#2A303C] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Type className="w-4 h-4 text-amber-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                {title || (mode === 'board' ? 'Vložit / upravit text na desku (PCB)' : 'Vložit / upravit text do schématu')}
              </h3>
              <p className="text-[11px] text-[#8B95A5]">
                Podporuje více řádků (Enter), zarovnání, písmo a formátování <code className="text-amber-300">**tučně**</code> / <code className="text-sky-300">*kurzíva*</code>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#8B95A5] hover:text-white rounded hover:bg-[#252A34]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Rich Text Formatting Toolbar */}
        <div className="px-4 py-2 bg-[#161A22] border-b border-[#2A303C] flex flex-wrap items-center gap-1.5 text-xs">
          <div className="flex items-center gap-1 bg-[#11141A] border border-[#2C3340] rounded p-0.5">
            <button
              type="button"
              onClick={() => setBold((b) => !b)}
              title="Tučně celý blok"
              className={`p-1.5 rounded transition-colors ${
                bold ? 'bg-[#2E7DDF] text-white' : 'text-[#9AA5B4] hover:text-white hover:bg-[#242B36]'
              }`}
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setItalic((i) => !i)}
              title="Kurzíva celý blok"
              className={`p-1.5 rounded transition-colors ${
                italic ? 'bg-[#2E7DDF] text-white' : 'text-[#9AA5B4] hover:text-white hover:bg-[#242B36]'
              }`}
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1 bg-[#11141A] border border-[#2C3340] rounded p-0.5">
            <button
              type="button"
              onClick={() => wrapSelection('**')}
              title="Označit vybranou část jako **tučnou**"
              className="px-1.5 py-1 rounded text-[11px] font-mono-cad text-amber-300 hover:bg-[#242B36]"
            >
              **B**
            </button>
            <button
              type="button"
              onClick={() => wrapSelection('*')}
              title="Označit vybranou část jako *kurzívu*"
              className="px-1.5 py-1 rounded text-[11px] font-mono-cad italic text-sky-300 hover:bg-[#242B36]"
            >
              *I*
            </button>
          </div>

          <div className="flex items-center gap-0.5 bg-[#11141A] border border-[#2C3340] rounded p-0.5">
            {(
              [
                { id: 'left', icon: AlignLeft, title: 'Zarovnat vlevo' },
                { id: 'center', icon: AlignCenter, title: 'Na střed' },
                { id: 'right', icon: AlignRight, title: 'Zarovnat vpravo' },
              ] as const
            ).map((a) => {
              const Icon = a.icon;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setAlign(a.id)}
                  title={a.title}
                  className={`p-1.5 rounded transition-colors ${
                    align === a.id ? 'bg-[#2E7DDF] text-white' : 'text-[#9AA5B4] hover:text-white hover:bg-[#242B36]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}
          </div>

          <select
            value={font}
            onChange={(e) => setFont(e.target.value as RichTextFormValues['font'])}
            title="Typ písma"
            className="bg-[#11141A] border border-[#2C3340] rounded px-2 py-1 text-[#E6E9EF] text-[11px]"
          >
            <option value="vector">Vector (EAGLE)</option>
            <option value="proportional">Proportional (Sans)</option>
            <option value="fixed">Fixed (Mono)</option>
          </select>

          <button
            type="button"
            onClick={() => setRot((r) => (r + 90) % 360)}
            title="Otočit o 90°"
            className="inline-flex items-center gap-1 px-2 py-1 bg-[#11141A] hover:bg-[#242B36] border border-[#2C3340] rounded text-[#E6E9EF] font-mono-cad text-[11px]"
          >
            <RotateCw className="w-3 h-3" />
            {rot}°
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3 overflow-y-auto text-xs">
          {/* Multiline Textarea */}
          <div>
            <label className="block text-[11px] text-[#9AA5B4] mb-1">
              Obsah textu (Enter = nový řádek · Ctrl+Enter = uložit)
            </label>
            <textarea
              ref={textareaRef}
              rows={4}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={'Např.:\n**REV 2.1 — Napájecí blok**\nVstup: 5V / 2A USB-C\n*Pozor na polaritu C1*'}
              className="w-full bg-[#11141A] border border-[#343C4A] focus:border-[#2E7DDF] rounded px-3 py-2 text-white font-mono-cad text-xs leading-relaxed focus:outline-none resize-y"
            />
          </div>

          {/* Numeric / Layer parameters */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] text-[#9AA5B4] mb-1">Velikost písma (mm)</label>
              <input
                type="number"
                step="0.2"
                min="0.4"
                max="25"
                value={size}
                onChange={(e) => setSize(parseFloat(e.target.value) || defaultSize)}
                className="w-full bg-[#11141A] border border-[#343C4A] rounded px-2.5 py-1.5 text-white font-mono-cad"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9AA5B4] mb-1">Řádkování</label>
              <select
                value={lineSpacing}
                onChange={(e) => setLineSpacing(parseFloat(e.target.value))}
                className="w-full bg-[#11141A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad"
              >
                <option value={1.1}>1.1× (Kompaktní)</option>
                <option value={1.32}>1.32× (Standard)</option>
                <option value={1.6}>1.6× (Volné)</option>
                <option value={2.0}>2.0× (Dvojité)</option>
              </select>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-[11px] text-[#9AA5B4] mb-1">Vrstva (Layer)</label>
              <select
                value={layer}
                onChange={(e) => setLayer(parseInt(e.target.value, 10))}
                className="w-full bg-[#11141A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad text-[11px]"
              >
                {layerOptions.map((opt) => (
                  <option key={opt.num} value={opt.num}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Color override swatches */}
          <div>
            <label className="block text-[11px] text-[#9AA5B4] mb-1.5">Barva textu</label>
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_COLORS.map((c) => (
                <button
                  key={c.hex || 'default'}
                  type="button"
                  onClick={() => setColor(c.hex)}
                  title={c.label}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] transition-colors ${
                    color === c.hex
                      ? 'border-amber-400 bg-[#252C38] text-white'
                      : 'border-[#2E3542] bg-[#141820] text-[#9AA5B4] hover:text-white'
                  }`}
                >
                  {c.hex ? (
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/30"
                      style={{ backgroundColor: c.hex }}
                    />
                  ) : (
                    <span className="w-2.5 h-2.5 rounded-full bg-gradient-to-tr from-slate-400 to-amber-300" />
                  )}
                  <span>{c.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Live Preview */}
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#8B95A5] mb-1">Náhled</div>
            <div
              className={`rounded border border-[#2C3442] px-4 py-3 min-h-[64px] overflow-x-auto ${
                mode === 'board' ? 'bg-[#0B0E14]' : 'bg-[#F8FAFC]'
              }`}
              style={{
                textAlign: align,
                lineHeight: lineSpacing,
                color: color || (mode === 'board' ? '#D4D8DF' : '#1E293B'),
                fontWeight: bold ? 700 : 500,
                fontStyle: italic ? 'italic' : 'normal',
                fontSize: `${Math.max(11, Math.min(22, size * 6.5))}px`,
              }}
            >
              <div className={previewFontClass}>
                {previewLines.map((line, i) => (
                  <div key={i} className="min-h-[1em]">
                    {line ? renderPreviewLine(line) : '\u00A0'}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-[#14171D] border-t border-[#2A303C] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 bg-[#252A34] hover:bg-[#313846] text-[#C5CCD6] text-xs rounded"
          >
            Zrušit
          </button>
          <button
            type="submit"
            disabled={!value.trim()}
            className="px-4 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8AEB] disabled:opacity-40 text-white text-xs font-semibold rounded"
          >
            Uložit text
          </button>
        </div>
      </form>
    </div>
  );
};
