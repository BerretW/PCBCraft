import type { EagleText } from '../types/eagle';

export interface RichTextRenderOptions {
  defaultColor: string;
  scale: number;
  sizeFactor?: number;
  minFontPx?: number;
  maxFontPx?: number;
}

export function resolveCanvasFontFamily(font?: EagleText['font']): string {
  switch (font) {
    case 'proportional':
      return '"Inter", system-ui, -apple-system, sans-serif';
    case 'fixed':
      return '"IBM Plex Mono", ui-monospace, monospace';
    case 'vector':
    default:
      return '"IBM Plex Mono", "JetBrains Mono", monospace';
  }
}

interface TextSpan {
  text: string;
  bold: boolean;
  italic: boolean;
}

/**
 * Parses lightweight inline rich markers (**bold**, *italic*) while preserving plain text
 * and honoring block-level bold/italic defaults.
 */
function parseRichLineSpans(line: string, baseBold: boolean, baseItalic: boolean): TextSpan[] {
  const spans: TextSpan[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      spans.push({
        text: line.slice(lastIndex, match.index),
        bold: baseBold,
        italic: baseItalic,
      });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      spans.push({ text: token.slice(2, -2), bold: true, italic: baseItalic });
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      spans.push({ text: token.slice(1, -1), bold: baseBold, italic: true });
    } else {
      spans.push({ text: token, bold: baseBold, italic: baseItalic });
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < line.length || spans.length === 0) {
    spans.push({
      text: line.slice(lastIndex),
      bold: baseBold,
      italic: baseItalic,
    });
  }
  return spans;
}

/**
 * Renders multiline rich text onto an HTML5 Canvas at screen coordinate (sx, sy).
 * Supports multiline (\n), alignment, lineSpacing, bold, italic, font family, color override,
 * mirroring, rotation, and inline **bold** / *italic* spans.
 */
export function renderRichTextCanvas(
  ctx: CanvasRenderingContext2D,
  textObj: Pick<
    EagleText,
    'value' | 'size' | 'rot' | 'mirrored' | 'font' | 'bold' | 'italic' | 'align' | 'lineSpacing' | 'color'
  >,
  sx: number,
  sy: number,
  opts: RichTextRenderOptions
): void {
  const raw = textObj.value ?? '';
  if (!raw) return;

  const sizeFactor = opts.sizeFactor ?? 0.9;
  const minFontPx = opts.minFontPx ?? 5;
  const maxFontPx = opts.maxFontPx ?? 320;
  const fontPx = Math.max(minFontPx, Math.min(maxFontPx, (textObj.size || 1.27) * opts.scale * sizeFactor));
  const family = resolveCanvasFontFamily(textObj.font);
  const baseBold = Boolean(textObj.bold);
  const baseItalic = Boolean(textObj.italic);
  const align = textObj.align || 'left';
  const lineSpacing = Math.max(0.9, Math.min(2.6, textObj.lineSpacing || 1.32));
  const lineHeightPx = fontPx * lineSpacing;

  const lines = raw.replace(/\r\n/g, '\n').split('\n');

  ctx.save();
  ctx.translate(sx, sy);
  if (textObj.rot) ctx.rotate((-textObj.rot * Math.PI) / 180);
  if (textObj.mirrored) ctx.scale(-1, 1);

  ctx.fillStyle = textObj.color || opts.defaultColor;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const makeFont = (b: boolean, it: boolean) =>
    `${it ? 'italic ' : ''}${b ? '700' : '500'} ${fontPx}px ${family}`;

  // First line baseline sits at y = 0, subsequent lines step downward by +lineHeightPx
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const spans = parseRichLineSpans(line, baseBold, baseItalic);
    let totalW = 0;
    const widths: number[] = [];
    for (const sp of spans) {
      ctx.font = makeFont(sp.bold, sp.italic);
      const w = ctx.measureText(sp.text).width;
      widths.push(w);
      totalW += w;
    }

    let cursorX = align === 'center' ? -totalW / 2 : align === 'right' ? -totalW : 0;
    const y = i * lineHeightPx;
    for (let s = 0; s < spans.length; s++) {
      const sp = spans[s];
      ctx.font = makeFont(sp.bold, sp.italic);
      ctx.fillText(sp.text, cursorX, y);
      cursorX += widths[s];
    }
  }

  ctx.restore();
}

/**
 * Estimates bounding box (in mm, around origin x,y) for hit-testing multiline rich text.
 */
export function estimateRichTextHitBoxMm(
  textObj: Pick<EagleText, 'value' | 'size' | 'align' | 'lineSpacing'>
): { minX: number; maxX: number; minY: number; maxY: number } {
  const lines = (textObj.value || '').replace(/\r\n/g, '\n').split('\n');
  const maxChars = Math.max(1, ...lines.map((l) => l.replace(/\*\*/g, '').length));
  const size = Math.max(0.8, textObj.size || 1.27);
  const w = maxChars * size * 0.62;
  const lineH = size * (textObj.lineSpacing || 1.32);
  const align = textObj.align || 'left';
  const minX = align === 'center' ? -w / 2 : align === 'right' ? -w : 0;
  const maxX = minX + w;
  // First line sits above baseline (+size), subsequent lines go down (-Y in world coordinates)
  const maxY = size * 1.1;
  const minY = -(Math.max(0, lines.length - 1) * lineH) - size * 0.35;
  return { minX, maxX, minY, maxY };
}
