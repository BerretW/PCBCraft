import React, { useMemo, useRef, useState } from 'react';
import {
  Binary,
  Check,
  Copy,
  Cpu,
  Download,
  FileCode2,
  FileText,
  HardDrive,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { EaglePart, EaglePartAttachment, PartAttachmentKind } from '../types/eagle';

export const MAX_INLINE_ATTACHMENT_BYTES = 48 * 1024; // 48 KB inline XML / Firestore safe cap

export function detectAttachmentKind(fileName: string): PartAttachmentKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.bin') || lower.endsWith('.rom') || lower.endsWith('.epm') || lower.endsWith('.chr') || lower.endsWith('.prg')) {
    return 'rom_bin';
  }
  if (lower.endsWith('.jed')) {
    return 'gal_jed';
  }
  if (lower.endsWith('.pld') || lower.endsWith('.cupl') || lower.endsWith('.abl') || lower.endsWith('.v') || lower.endsWith('.vhd') || lower.endsWith('.eqn')) {
    return 'pld_logic';
  }
  if (lower.endsWith('.hex') || lower.endsWith('.s19') || lower.endsWith('.mot') || lower.endsWith('.elf') || lower.endsWith('.uf2')) {
    return 'firmware_hex';
  }
  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.pdf') || lower.endsWith('.csv')) {
    return 'datasheet';
  }
  return 'other';
}

export function getAttachmentKindBadge(kind: PartAttachmentKind): {
  label: string;
  shortTag: string;
  colorClass: string;
} {
  switch (kind) {
    case 'rom_bin':
      return {
        label: 'ROM / EPROM Binary (.bin)',
        shortTag: 'BIN',
        colorClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
      };
    case 'gal_jed':
      return {
        label: 'GAL / PAL JEDEC Fusemap (.jed)',
        shortTag: 'JED',
        colorClass: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40',
      };
    case 'pld_logic':
      return {
        label: 'PLD / WinCUPL / Logic (.pld)',
        shortTag: 'PLD',
        colorClass: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
      };
    case 'firmware_hex':
      return {
        label: 'Intel HEX / Motorola S-Record (.hex)',
        shortTag: 'HEX',
        colorClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
      };
    case 'datasheet':
      return {
        label: 'Dokumentace / Pinout (.txt)',
        shortTag: 'DOC',
        colorClass: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
      };
    default:
      return {
        label: 'Připojený soubor',
        shortTag: 'FILE',
        colorClass: 'bg-slate-500/20 text-slate-300 border-slate-500/40',
      };
  }
}

/**
 * Computes standard 16-bit programmer checksum (SUM16) and IEEE 802.3 CRC32 over raw bytes.
 */
export function computeByteChecksums(bytes: Uint8Array): { checksum16: string; crc32: string } {
  let sum16 = 0;
  let crc = 0xffffffff;

  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    sum16 = (sum16 + b) & 0xffff;
    crc ^= b;
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }

  const finalCrc = (crc ^ 0xffffffff) >>> 0;
  return {
    checksum16: `0x${sum16.toString(16).toUpperCase().padStart(4, '0')}`,
    crc32: `0x${finalCrc.toString(16).toUpperCase().padStart(8, '0')}`,
  };
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...Array.from(sub));
  }
  return btoa(binary);
}

export function base64ToUint8Array(b64: string): Uint8Array {
  try {
    const binString = atob(b64);
    const len = binString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binString.charCodeAt(i);
    }
    return bytes;
  } catch {
    return new Uint8Array(0);
  }
}

export function attachmentToBytes(att: EaglePartAttachment): Uint8Array {
  if (att.encoding === 'base64') {
    return base64ToUint8Array(att.data);
  }
  return new TextEncoder().encode(att.data);
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(2)} KB`;
}

export function detectRomChipFit(sizeBytes: number): string | null {
  if (sizeBytes <= 0) return null;
  if (sizeBytes === 2048) return '2716 (2 KB × 8)';
  if (sizeBytes === 4096) return '2732 (4 KB × 8)';
  if (sizeBytes === 8192) return '27C64 / 28C64 (8 KB × 8)';
  if (sizeBytes === 16384) return '27C128 (16 KB × 8)';
  if (sizeBytes === 32768) return '27C256 / 28C256 (32 KB × 8)';
  if (sizeBytes === 65536) return '27C512 (64 KB × 8)';
  if (sizeBytes < 8192) return `Vejde se do 27C64 (8 KB, využito ${((sizeBytes / 8192) * 100).toFixed(1)}%)`;
  if (sizeBytes < 32768) return `Vejde se do 27C256 (32 KB, využito ${((sizeBytes / 32768) * 100).toFixed(1)}%)`;
  return `Obraz ${formatByteSize(sizeBytes)}`;
}

interface PartAttachmentModalProps {
  open: boolean;
  part: EaglePart;
  initialAttachmentId?: string;
  onClose: () => void;
  onUpdateAttachments: (partName: string, nextAttachments: EaglePartAttachment[]) => void;
}

export const PartAttachmentModal: React.FC<PartAttachmentModalProps> = ({
  open,
  part,
  initialAttachmentId,
  onClose,
  onUpdateAttachments,
}) => {
  const attachments = useMemo(() => part.attachments ?? [], [part.attachments]);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialAttachmentId || attachments[0]?.id || null
  );
  const [viewMode, setViewMode] = useState<'auto' | 'hex' | 'text'>('auto');
  const [copiedChecksum, setCopiedChecksum] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedAttachment = useMemo(
    () => attachments.find((a) => a.id === selectedId) || attachments[0] || null,
    [attachments, selectedId]
  );

  if (!open) return null;

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    const nextList = [...attachments];
    let lastAddedId: string | null = null;

    for (const file of Array.from(fileList)) {
      const arrayBuf = await file.arrayBuffer();
      let bytes = new Uint8Array(arrayBuf);
      let truncatedNote = '';
      if (bytes.length > MAX_INLINE_ATTACHMENT_BYTES) {
        bytes = bytes.slice(0, MAX_INLINE_ATTACHMENT_BYTES);
        truncatedNote = ` (výřez prvních 48 KB z ${formatByteSize(file.size)})`;
        setErrorMsg(
          `Soubor "${file.name}" (${formatByteSize(file.size)}) přesáhl limit 48 KB pro přímé uložení do projektu — bylo uloženo prvních 48 KB.`
        );
      }

      const kind = detectAttachmentKind(file.name);
      const isTextual =
        kind === 'gal_jed' ||
        kind === 'pld_logic' ||
        kind === 'firmware_hex' ||
        kind === 'datasheet' ||
        file.type.startsWith('text/');

      const { checksum16, crc32 } = computeByteChecksums(bytes);
      const encoding: 'base64' | 'utf8' = isTextual ? 'utf8' : 'base64';
      const data = isTextual ? new TextDecoder('utf-8', { fatal: false }).decode(bytes) : uint8ArrayToBase64(bytes);

      const defaultNote =
        kind === 'rom_bin'
          ? `${detectRomChipFit(file.size) || 'EPROM/ROM Image'}${truncatedNote}`
          : kind === 'gal_jed'
          ? `JEDEC Fusemap pro ${part.deviceset || part.name}`
          : kind === 'pld_logic'
          ? `WinCUPL / PLD logická definice (${part.name})`
          : `${part.deviceset || part.name}${truncatedNote}`;

      const newAtt: EaglePartAttachment = {
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fileName: file.name,
        kind,
        mimeType: file.type || (isTextual ? 'text/plain' : 'application/octet-stream'),
        sizeBytes: bytes.length,
        encoding,
        data,
        checksum16,
        crc32,
        targetNote: defaultNote,
        updatedAt: new Date().toISOString(),
      };
      nextList.push(newAtt);
      lastAddedId = newAtt.id;
    }

    onUpdateAttachments(part.name, nextList);
    if (lastAddedId) setSelectedId(lastAddedId);
  };

  const handleCreateTemplate = (templateType: 'gal_pld' | 'gal_jed' | 'rom_bin') => {
    setErrorMsg(null);
    let fileName = '';
    let kind: PartAttachmentKind = 'pld_logic';
    let encoding: 'utf8' | 'base64' = 'utf8';
    let data = '';
    let bytes: Uint8Array;
    let targetNote = '';

    if (templateType === 'gal_pld') {
      fileName = `${part.name.toLowerCase()}_decoder.pld`;
      kind = 'pld_logic';
      targetNote = `GAL16V8 / ATF16V8B Address Decoder (${part.name})`;
      data = [
        `Name     ${part.name}_DECODER ;`,
        `PartNo   01 ;`,
        `Date     ${new Date().toISOString().slice(0, 10)} ;`,
        `Revision 01 ;`,
        `Designer EAGLE Cloud EDA ;`,
        `Device   g16v8a ;`,
        ``,
        `/* *************** INPUT PINS *********************/`,
        `PIN 1  = A15 ;       /* Address bus high bits     */`,
        `PIN 2  = A14 ;`,
        `PIN 3  = A13 ;`,
        `PIN 4  = A12 ;`,
        `PIN 5  = !MREQ ;     /* Memory Request (active L) */`,
        `PIN 6  = !RD ;       /* Read Strobe (active L)    */`,
        `PIN 7  = !WR ;       /* Write Strobe (active L)   */`,
        ``,
        `/* *************** OUTPUT PINS ********************/`,
        `PIN 19 = !ROM_CS ;   /* 0x0000 - 0x3FFF (16KB ROM)*/`,
        `PIN 18 = !RAM_CS ;   /* 0x8000 - 0xFFFF (32KB RAM)*/`,
        `PIN 17 = !IO_CS ;    /* 0x4000 - 0x4FFF (I/O page)*/`,
        ``,
        `/* *************** BOOLEAN EQUATIONS **************/`,
        `ROM_CS = MREQ & RD & !A15 & !A14 ;`,
        `RAM_CS = MREQ & (RD # WR) & A15 ;`,
        `IO_CS  = MREQ & !A15 & A14 & !A13 & !A12 ;`,
        ``,
      ].join('\n');
      bytes = new TextEncoder().encode(data);
    } else if (templateType === 'gal_jed') {
      fileName = `${part.name.toLowerCase()}_fusemap.jed`;
      kind = 'gal_jed';
      targetNote = `JEDEC Fusemap (${part.value || part.deviceset || 'GAL16V8D'})`;
      data = [
        `JEDEC file generated for ${part.name} (${part.value || part.deviceset})*`,
        `QP20* QF2194* QV0* F0* X0*`,
        `NOTE Address Decoder & Glue Logic for ${part.name}*`,
        `L0000 10110111111111111111111111111111*`,
        `L0032 01101011011111111111111111111111*`,
        `L0256 10111011111111111111111111111111*`,
        `L0512 11010111011011111111111111111111*`,
        `L2048 01001100*`,
        `L2120 1111111111111111111111111111111111111111111111111111111111111111*`,
        `L2192 11*`,
        `C1A4E*`,
        ``,
      ].join('\n');
      bytes = new TextEncoder().encode(data);
    } else {
      fileName = `${part.name.toLowerCase()}_firmware.bin`;
      kind = 'rom_bin';
      encoding = 'base64';
      targetNote = `27C256 EPROM @ 0x0000 (${part.name})`;
      // Create a realistic 256-byte boot ROM vector + Z80/6502/AVR machine code + ASCII banner
      bytes = new Uint8Array(256);
      bytes.fill(0xff);
      const header = [0xf3, 0x31, 0xff, 0xff, 0xc3, 0x20, 0x00, 0x00, 0xc9, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
      header.forEach((b, idx) => (bytes[idx] = b));
      const banner = new TextEncoder().encode(`EAGLE-EDA ROM [${part.name}:${part.value || part.deviceset}] BOOT v1.0\0`);
      bytes.set(banner, 0x10);
      const code = [0x21, 0x10, 0x00, 0x7e, 0xb7, 0x28, 0x06, 0xd3, 0x01, 0x23, 0x18, 0xf7, 0x76, 0xc9];
      bytes.set(code, 0x48);
      // Reset vector at 0xFC..0xFF
      bytes[0xfc] = 0x00;
      bytes[0xfd] = 0x80;
      bytes[0xfe] = 0x20;
      bytes[0xff] = 0x00;
      data = uint8ArrayToBase64(bytes);
    }

    const { checksum16, crc32 } = computeByteChecksums(bytes);
    const newAtt: EaglePartAttachment = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      fileName,
      kind,
      mimeType: encoding === 'utf8' ? 'text/plain' : 'application/octet-stream',
      sizeBytes: bytes.length,
      encoding,
      data,
      checksum16,
      crc32,
      targetNote,
      updatedAt: new Date().toISOString(),
    };

    const nextList = [...attachments, newAtt];
    onUpdateAttachments(part.name, nextList);
    setSelectedId(newAtt.id);
  };

  const handleDownloadAttachment = (att: EaglePartAttachment) => {
    const bytes = attachmentToBytes(att);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: att.mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = att.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDeleteAttachment = (id: string) => {
    const nextList = attachments.filter((a) => a.id !== id);
    onUpdateAttachments(part.name, nextList);
    if (selectedId === id) {
      setSelectedId(nextList[0]?.id || null);
    }
  };

  const handleUpdateTextContent = (att: EaglePartAttachment, nextText: string) => {
    const bytes = new TextEncoder().encode(nextText);
    const { checksum16, crc32 } = computeByteChecksums(bytes);
    const nextList = attachments.map((item) =>
      item.id === att.id
        ? {
            ...item,
            encoding: 'utf8' as const,
            data: nextText,
            sizeBytes: bytes.length,
            checksum16,
            crc32,
            updatedAt: new Date().toISOString(),
          }
        : item
    );
    onUpdateAttachments(part.name, nextList);
  };

  const handleUpdateNote = (att: EaglePartAttachment, nextNote: string) => {
    const nextList = attachments.map((item) =>
      item.id === att.id
        ? {
            ...item,
            targetNote: nextNote,
            updatedAt: new Date().toISOString(),
          }
        : item
    );
    onUpdateAttachments(part.name, nextList);
  };

  const selectedBytes = selectedAttachment ? attachmentToBytes(selectedAttachment) : new Uint8Array(0);
  const effectiveMode: 'hex' | 'text' =
    viewMode === 'auto'
      ? selectedAttachment?.encoding === 'base64' || selectedAttachment?.kind === 'rom_bin'
        ? 'hex'
        : 'text'
      : viewMode;

  // Build 16-byte rows for Hex Dump Viewer (up to first 256 rows = 4096 bytes for fast rendering)
  const hexRows = useMemo(() => {
    if (!selectedAttachment || effectiveMode !== 'hex') return [];
    const maxBytes = Math.min(selectedBytes.length, 4096);
    const rows: { offsetHex: string; hexCols: string[]; ascii: string }[] = [];
    for (let offset = 0; offset < maxBytes; offset += 16) {
      const slice = selectedBytes.subarray(offset, Math.min(offset + 16, maxBytes));
      const hexCols: string[] = [];
      let ascii = '';
      for (let i = 0; i < 16; i++) {
        if (i < slice.length) {
          const b = slice[i];
          hexCols.push(b.toString(16).toUpperCase().padStart(2, '0'));
          ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '·';
        } else {
          hexCols.push('  ');
          ascii += ' ';
        }
      }
      rows.push({
        offsetHex: offset.toString(16).toUpperCase().padStart(4, '0'),
        hexCols,
        ascii,
      });
    }
    return rows;
  }, [selectedAttachment, selectedBytes, effectiveMode]);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-[#181C23] border border-[#2F3744] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh] text-xs">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#12151B] border-b border-[#282F3B] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-300">
              <Cpu className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-sm font-semibold text-white">
                  Soubory součástky {part.name}
                </h2>
                <span className="px-2 py-0.5 rounded bg-[#232A35] text-[#C5CCD6] font-mono-cad text-[11px]">
                  {part.value || part.deviceset} ({part.device || 'STD'})
                </span>
              </div>
              <p className="text-[11px] text-[#8B95A5]">
                Přiřazení obrazů pamětí ROM/EPROM (.bin, .hex), logických definic GAL/PAL (.jed, .pld, WinCUPL) a poznámek k programování
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="text-[#8B95A5] hover:text-white p-1.5 rounded-lg hover:bg-[#232A35]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-12 divide-x divide-[#282F3B]">
          {/* Left column: Attachment list & quick generators */}
          <div className="col-span-5 flex flex-col min-h-0 bg-[#151920]">
            <div className="p-3 border-b border-[#282F3B] space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".bin,.rom,.hex,.jed,.pld,.cupl,.abl,.v,.vhd,.txt,.md,.s19,.uf2,*/*"
                className="hidden"
                onChange={(e) => {
                  void handleUploadFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2 px-3 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white font-medium rounded-lg flex items-center justify-center gap-2 transition-colors shadow-xs"
              >
                <Upload className="w-3.5 h-3.5" />
                Nahrát soubor (.bin, .jed, .pld, .hex…)
              </button>

              <div className="pt-1">
                <div className="text-[10px] uppercase tracking-wider text-[#7A8494] mb-1.5 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-amber-400" />
                  Vytvořit šablonu přímo v editoru:
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCreateTemplate('gal_pld')}
                    className="px-2 py-1.5 bg-[#202631] hover:bg-[#2A3240] border border-[#313A49] rounded text-[11px] text-cyan-300 font-mono-cad flex items-center justify-center gap-1"
                    title="Vytvořit editovatelnou WinCUPL (.pld) šablonu adresového dekodéru pro GAL16V8/22V10"
                  >
                    <Plus className="w-3 h-3" />
                    GAL .pld
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCreateTemplate('gal_jed')}
                    className="px-2 py-1.5 bg-[#202631] hover:bg-[#2A3240] border border-[#313A49] rounded text-[11px] text-fuchsia-300 font-mono-cad flex items-center justify-center gap-1"
                    title="Vytvořit JEDEC fusemap (.jed) pro programátor"
                  >
                    <Plus className="w-3 h-3" />
                    GAL .jed
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCreateTemplate('rom_bin')}
                    className="px-2 py-1.5 bg-[#202631] hover:bg-[#2A3240] border border-[#313A49] rounded text-[11px] text-amber-300 font-mono-cad flex items-center justify-center gap-1"
                    title="Vytvořit ukázkový 256B binární obraz EPROM (.bin)"
                  >
                    <Plus className="w-3 h-3" />
                    ROM .bin
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="p-2 rounded bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px]">
                  {errorMsg}
                </div>
              )}
            </div>

            {/* List of attached files */}
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {attachments.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 text-[#6E7785]">
                  <HardDrive className="w-8 h-8 mb-2 opacity-40" />
                  <div className="text-xs font-medium text-[#9CA3AF]">Žádný připojený soubor</div>
                  <p className="text-[11px] mt-1">
                    Připojte k součástce <b>{part.name}</b> konkrétní obraz EPROM/FLASH (<code>.bin</code>,{' '}
                    <code>.hex</code>) nebo logickou definici hradlového pole GAL/CPLD (<code>.jed</code>,{' '}
                    <code>.pld</code>).
                  </p>
                </div>
              ) : (
                attachments.map((att) => {
                  const badge = getAttachmentKindBadge(att.kind);
                  const isSel = selectedAttachment?.id === att.id;
                  return (
                    <div
                      key={att.id}
                      onClick={() => setSelectedId(att.id)}
                      className={`p-2.5 rounded-lg border cursor-pointer transition-colors ${
                        isSel
                          ? 'bg-[#222936] border-blue-500/60'
                          : 'bg-[#1A1F28] border-[#2A313D] hover:bg-[#1F2530]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-cad font-semibold shrink-0 ${badge.colorClass}`}
                          >
                            {badge.shortTag}
                          </span>
                          <span className="font-mono-cad text-white font-medium truncate" title={att.fileName}>
                            {att.fileName}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDownloadAttachment(att);
                            }}
                            className="p-1 text-[#8B95A5] hover:text-white rounded hover:bg-[#2D3544]"
                            title="Stáhnout soubor pro programátor (TL866 / XGecu / Galep)"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteAttachment(att.id);
                            }}
                            className="p-1 text-[#8B95A5] hover:text-rose-400 rounded hover:bg-[#2D3544]"
                            title="Odebrat soubor ze součástky"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#8B95A5] font-mono-cad">
                        <span>{formatByteSize(att.sizeBytes)}</span>
                        <span>SUM16: {att.checksum16}</span>
                        <span>CRC32: {att.crc32}</span>
                      </div>
                      {att.targetNote && (
                        <div className="mt-1 text-[10px] text-[#A4B0C0] truncate">{att.targetNote}</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right column: Hex dump / Logic editor & Programmer metadata */}
          <div className="col-span-7 flex flex-col min-h-0 bg-[#12151B]">
            {selectedAttachment ? (
              <>
                {/* Metadata bar */}
                <div className="p-3 bg-[#181C24] border-b border-[#282F3B] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-white font-mono-cad flex items-center gap-2">
                        {selectedAttachment.fileName}
                        <span className="text-[11px] font-normal text-[#8B95A5]">
                          ({formatByteSize(selectedAttachment.sizeBytes)})
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8B95A5]">
                        {getAttachmentKindBadge(selectedAttachment.kind).label}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex rounded-lg bg-[#111419] p-0.5 border border-[#2B3240]">
                        <button
                          type="button"
                          onClick={() => setViewMode('hex')}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-mono-cad flex items-center gap-1 ${
                            effectiveMode === 'hex'
                              ? 'bg-[#263040] text-amber-300 font-medium'
                              : 'text-[#8B95A5] hover:text-white'
                          }`}
                        >
                          <Binary className="w-3 h-3" />
                          HEX Dump
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('text')}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-mono-cad flex items-center gap-1 ${
                            effectiveMode === 'text'
                              ? 'bg-[#263040] text-cyan-300 font-medium'
                              : 'text-[#8B95A5] hover:text-white'
                          }`}
                        >
                          <FileCode2 className="w-3 h-3" />
                          Zdroj / Text
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDownloadAttachment(selectedAttachment)}
                        className="px-2.5 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 rounded-lg font-medium flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Stáhnout
                      </button>
                    </div>
                  </div>

                  {/* Checksum & Target Note */}
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <div className="col-span-7">
                      <label className="block text-[10px] text-[#8B95A5] mb-0.5">
                        Cílový obvod / Adresní rozsah / Poznámka pro osazení &amp; programátor
                      </label>
                      <input
                        type="text"
                        value={selectedAttachment.targetNote || ''}
                        onChange={(e) => handleUpdateNote(selectedAttachment, e.target.value)}
                        placeholder="např. 27C256 @ 0x8000-0xFFFF nebo GAL16V8D IC3"
                        className="w-full bg-[#11141A] border border-[#2E3644] rounded px-2 py-1 text-white font-mono-cad text-[11px]"
                      />
                    </div>
                    <div className="col-span-5">
                      <label className="block text-[10px] text-[#8B95A5] mb-0.5">
                        Kontrolní součet programátoru
                      </label>
                      <div className="flex items-center justify-between bg-[#11141A] border border-[#2E3644] rounded px-2 py-1 font-mono-cad text-[11px]">
                        <span className="text-amber-300">SUM16: {selectedAttachment.checksum16}</span>
                        <span className="text-[#8B95A5]">·</span>
                        <span className="text-cyan-300" title={`CRC32: ${selectedAttachment.crc32}`}>
                          {selectedAttachment.crc32}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(
                              `${selectedAttachment.fileName} SUM16=${selectedAttachment.checksum16} CRC32=${selectedAttachment.crc32}`
                            );
                            setCopiedChecksum(true);
                            setTimeout(() => setCopiedChecksum(false), 1800);
                          }}
                          className="text-[#8B95A5] hover:text-white ml-1"
                          title="Kopírovat kontrolní součet"
                        >
                          {copiedChecksum ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Main Viewer Area */}
                <div className="flex-1 min-h-0 overflow-y-auto p-3 font-mono-cad">
                  {effectiveMode === 'hex' ? (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-[#7A8494] pb-1 border-b border-[#232A35]">
                        <span>OFFSET   00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F   ASCII</span>
                        {detectRomChipFit(selectedAttachment.sizeBytes) && (
                          <span className="text-amber-300">
                            {detectRomChipFit(selectedAttachment.sizeBytes)}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] leading-5 select-text">
                        {hexRows.map((row) => (
                          <div
                            key={row.offsetHex}
                            className="flex items-center gap-3 hover:bg-[#1B212B] px-1 rounded"
                          >
                            <span className="text-amber-400/90 shrink-0">{row.offsetHex}:</span>
                            <span className="text-[#D5DCE6] tracking-wider shrink-0">
                              {row.hexCols.slice(0, 8).join(' ')} &nbsp;{row.hexCols.slice(8, 16).join(' ')}
                            </span>
                            <span className="text-emerald-300/90 pl-2 border-l border-[#262E3B] whitespace-pre">
                              {row.ascii}
                            </span>
                          </div>
                        ))}
                        {selectedBytes.length > 4096 && (
                          <div className="mt-2 p-2 rounded bg-[#1B2029] text-[#8B95A5] text-center text-[11px]">
                            Zobrazeny první 4 KB ({4096} B) z celkových {formatByteSize(selectedBytes.length)}.
                            Celý obraz je uložen a připraven ke stažení.
                          </div>
                        )}
                      </div>
                    </div>
                  ) : selectedAttachment.encoding === 'utf8' ? (
                    <div className="h-full flex flex-col">
                      <div className="flex items-center justify-between text-[10px] text-[#8B95A5] mb-1.5">
                        <span className="flex items-center gap-1">
                          <FileText className="w-3 h-3 text-cyan-400" />
                          Živý editor definice (WinCUPL / JEDEC / Intel HEX / Poznámky) — změny automaticky přepočítají SUM16 &amp; CRC32
                        </span>
                      </div>
                      <textarea
                        value={selectedAttachment.data}
                        onChange={(e) => handleUpdateTextContent(selectedAttachment, e.target.value)}
                        spellCheck={false}
                        className="flex-1 w-full min-h-[280px] bg-[#0E1116] border border-[#28303E] rounded-lg p-3 text-[11px] leading-relaxed text-[#E2E8F0] font-mono-cad focus:outline-hidden focus:border-cyan-500/60 resize-none"
                      />
                    </div>
                  ) : (
                    <div className="p-4 text-[#8B95A5] text-center">
                      Tento soubor je uložen v binárním formátu. Přepněte na <b>HEX Dump</b> pro prohlížení jednotlivých bajtů.
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[#6E7785]">
                <Binary className="w-10 h-10 mb-2 opacity-35" />
                <div className="text-sm font-medium text-[#9CA3AF]">
                  Vyberte nebo nahrajte soubor v levém panelu
                </div>
                <p className="text-xs mt-1 max-w-md">
                  Pro každou paměť EPROM/EEPROM/FLASH nebo programovatelné hradlové pole GAL/PAL/CPLD můžete
                  přiřadit konkrétní binární obraz nebo logické rovnice. Soubory se ukládají přímo do projektu
                  a synchronizují se s cloudem i exportem <code>.sch</code>.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#12151B] border-t border-[#282F3B] flex items-center justify-between text-[11px] text-[#8B95A5]">
          <div>
            Uloženo přímo v atributech součástky <b>{part.name}</b> (kompatibilní s EAGLE XML &amp; Cloud Sync)
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-[#262E3B] hover:bg-[#313B4B] text-white font-medium rounded-lg"
          >
            Hotovo
          </button>
        </div>
      </div>
    </div>
  );
};
