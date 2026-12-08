import type { EagleDeviceSet, EagleLibrary, EaglePackage, EagleSymbol } from '../types/eagle';

function pinLengthMm(len: 'point' | 'short' | 'middle' | 'long'): number {
  switch (len) {
    case 'point':
      return 0;
    case 'short':
      return 2.54;
    case 'middle':
      return 5.08;
    case 'long':
      return 7.62;
  }
}

function symbolBounds(sym: EagleSymbol): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const include = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (const w of sym.wires) {
    include(w.x1, w.y1);
    include(w.x2, w.y2);
  }
  for (const r of sym.rects) {
    include(r.x1, r.y1);
    include(r.x2, r.y2);
  }
  for (const c of sym.circles) {
    include(c.x - c.radius, c.y - c.radius);
    include(c.x + c.radius, c.y + c.radius);
  }
  for (const p of sym.pins) {
    const l = pinLengthMm(p.length);
    const rad = (p.rot * Math.PI) / 180;
    include(p.x, p.y);
    include(p.x + Math.cos(rad) * l, p.y + Math.sin(rad) * l);
  }
  for (const t of sym.texts) {
    include(t.x, t.y);
  }

  if (!Number.isFinite(minX)) {
    return { minX: -5, maxX: 5, minY: -5, maxY: 5 };
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Renders all gates of a deviceset (single or multi-gate like 8BIT_3V3_INTERFACE)
 * auto-fitted and centered inside the target canvas, matching Autodesk EAGLE Preview.
 */
export function drawDeviceSymbolPreview(
  canvas: HTMLCanvasElement,
  library: EagleLibrary,
  deviceset: EagleDeviceSet,
  darkBg = false
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const W = canvas.width;
  const H = canvas.height;
  ctx.fillStyle = darkBg ? '#13171E' : '#F8FAFC';
  ctx.fillRect(0, 0, W, H);

  const gates =
    deviceset.gates && deviceset.gates.length > 0
      ? deviceset.gates
      : [{ name: 'G$1', symbol: deviceset.symbolName, x: 0, y: 0 }];

  const gateItems: { sym: EagleSymbol; ox: number; oy: number; bounds: ReturnType<typeof symbolBounds> }[] = [];

  // Check if gates already have distinct non-overlapping positions in the library definition
  const hasDistinctCoords =
    gates.length > 1 &&
    gates.some((g, idx) => idx > 0 && (Math.abs(g.x - gates[0].x) > 2 || Math.abs(g.y - gates[0].y) > 2));

  let cursorX = 0;
  for (const gate of gates) {
    const sym = library.symbols[gate.symbol] || library.symbols[deviceset.symbolName];
    if (!sym) continue;
    const b = symbolBounds(sym);
    if (hasDistinctCoords) {
      gateItems.push({ sym, ox: gate.x, oy: gate.y, bounds: b });
    } else {
      const w = Math.max(4, b.maxX - b.minX);
      const ox = cursorX - b.minX;
      const oy = -(b.minY + b.maxY) / 2;
      gateItems.push({ sym, ox, oy, bounds: b });
      cursorX += w + 8;
    }
  }

  if (gateItems.length === 0) {
    ctx.fillStyle = '#64748B';
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('Žádný symbol', W / 2, H / 2 + 4);
    ctx.textAlign = 'start';
    return;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const item of gateItems) {
    minX = Math.min(minX, item.ox + item.bounds.minX);
    maxX = Math.max(maxX, item.ox + item.bounds.maxX);
    minY = Math.min(minY, item.oy + item.bounds.minY);
    maxY = Math.max(maxY, item.oy + item.bounds.maxY);
  }

  const spanX = Math.max(4, maxX - minX);
  const spanY = Math.max(4, maxY - minY);
  const padPx = 16;
  const sc = Math.min((W - padPx * 2) / spanX, (H - padPx * 2) / spanY, 16);
  const cx = W / 2 - ((minX + maxX) / 2) * sc;
  const cy = H / 2 + ((minY + maxY) / 2) * sc;

  const toX = (x: number) => cx + x * sc;
  const toY = (y: number) => cy - y * sc;

  for (const { sym, ox, oy } of gateItems) {
    // Rectangles
    ctx.fillStyle = darkBg ? 'rgba(239, 68, 68, 0.25)' : 'rgba(153, 27, 27, 0.14)';
    ctx.strokeStyle = darkBg ? '#F87171' : '#991B1B';
    ctx.lineWidth = Math.max(1, Math.min(2, sc * 0.16));
    for (const r of sym.rects) {
      const rx1 = toX(ox + r.x1);
      const ry1 = toY(oy + r.y1);
      const rx2 = toX(ox + r.x2);
      const ry2 = toY(oy + r.y2);
      ctx.fillRect(Math.min(rx1, rx2), Math.min(ry1, ry2), Math.abs(rx2 - rx1), Math.abs(ry2 - ry1));
      ctx.strokeRect(Math.min(rx1, rx2), Math.min(ry1, ry2), Math.abs(rx2 - rx1), Math.abs(ry2 - ry1));
    }

    // Symbol wires
    ctx.strokeStyle = darkBg ? '#F87171' : '#991B1B';
    ctx.lineCap = 'round';
    for (const w of sym.wires) {
      ctx.beginPath();
      ctx.moveTo(toX(ox + w.x1), toY(oy + w.y1));
      ctx.lineTo(toX(ox + w.x2), toY(oy + w.y2));
      ctx.stroke();
    }

    // Circles
    for (const cir of sym.circles) {
      ctx.beginPath();
      ctx.arc(toX(ox + cir.x), toY(oy + cir.y), Math.max(1.5, cir.radius * sc), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Pins
    ctx.strokeStyle = darkBg ? '#4ADE80' : '#16A34A';
    ctx.fillStyle = darkBg ? '#4ADE80' : '#16A34A';
    for (const p of sym.pins) {
      const l = pinLengthMm(p.length);
      const rad = (p.rot * Math.PI) / 180;
      const px1 = toX(ox + p.x);
      const py1 = toY(oy + p.y);
      const px2 = toX(ox + p.x + Math.cos(rad) * l);
      const py2 = toY(oy + p.y + Math.sin(rad) * l);
      ctx.beginPath();
      ctx.moveTo(px1, py1);
      ctx.lineTo(px2, py2);
      ctx.stroke();

      if (sc >= 3.2) {
        ctx.beginPath();
        ctx.arc(px1, py1, Math.min(2.2, sc * 0.25), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
}

/**
 * Renders a PCB footprint (package) auto-fitted and centered inside the target canvas.
 */
export function drawPackageFootprintPreview(
  canvas: HTMLCanvasElement,
  pkg: EaglePackage | undefined,
  packageName: string
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const W = canvas.width;
  const H = canvas.height;
  ctx.fillStyle = '#090C10';
  ctx.fillRect(0, 0, W, H);

  if (!pkg || !packageName || packageName === 'SUPPLY_NONE') {
    ctx.fillStyle = '#64748B';
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(packageName === 'SUPPLY_NONE' ? 'Supply Symbol (No PCB)' : 'Bez pouzdra (No Package)', W / 2, H / 2 + 4);
    ctx.textAlign = 'start';
    return;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const include = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (const s of pkg.smds) {
    const rad = ((s.rot || 0) * Math.PI) / 180;
    const hw = (Math.abs(s.dx * Math.cos(rad)) + Math.abs(s.dy * Math.sin(rad))) / 2;
    const hh = (Math.abs(s.dx * Math.sin(rad)) + Math.abs(s.dy * Math.cos(rad))) / 2;
    include(s.x - hw, s.y - hh);
    include(s.x + hw, s.y + hh);
  }
  for (const p of pkg.pads) {
    const r = Math.max(p.diameter, p.drill) / 2;
    include(p.x - r, p.y - r);
    include(p.x + r, p.y + r);
  }
  for (const h of pkg.holes) {
    const r = h.drill / 2;
    include(h.x - r, h.y - r);
    include(h.x + r, h.y + r);
  }
  for (const w of pkg.wires) {
    include(w.x1, w.y1);
    include(w.x2, w.y2);
  }
  for (const r of pkg.rects) {
    include(r.x1, r.y1);
    include(r.x2, r.y2);
  }
  for (const c of pkg.circles) {
    include(c.x - c.radius, c.y - c.radius);
    include(c.x + c.radius, c.y + c.radius);
  }

  if (!Number.isFinite(minX)) {
    ctx.fillStyle = '#64748B';
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('Prázdné pouzdro', W / 2, H / 2 + 4);
    ctx.textAlign = 'start';
    return;
  }

  const spanX = Math.max(2, maxX - minX);
  const spanY = Math.max(2, maxY - minY);
  const padPx = 16;
  const sc = Math.min((W - padPx * 2) / spanX, (H - padPx * 2) / spanY, 26);
  const cx = W / 2 - ((minX + maxX) / 2) * sc;
  const cy = H / 2 + ((minY + maxY) / 2) * sc;

  const toX = (x: number) => cx + x * sc;
  const toY = (y: number) => cy - y * sc;

  // Package rectangles (tDocu / tPlace / Top)
  for (const r of pkg.rects) {
    ctx.fillStyle = r.layer === 1 ? 'rgba(204, 41, 41, 0.7)' : 'rgba(148, 163, 184, 0.35)';
    const rx1 = toX(r.x1);
    const ry1 = toY(r.y1);
    const rx2 = toX(r.x2);
    const ry2 = toY(r.y2);
    ctx.fillRect(Math.min(rx1, rx2), Math.min(ry1, ry2), Math.abs(rx2 - rx1), Math.abs(ry2 - ry1));
  }

  // SMD pads (with rotation support)
  for (const s of pkg.smds) {
    ctx.save();
    ctx.translate(toX(s.x), toY(s.y));
    if (s.rot) ctx.rotate((-s.rot * Math.PI) / 180);
    ctx.fillStyle = s.layer === 16 ? '#2952CC' : '#CC2929';
    const w = Math.max(1.5, s.dx * sc);
    const h = Math.max(1.5, s.dy * sc);
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }

  // Through-hole pads
  for (const p of pkg.pads) {
    const px = toX(p.x);
    const py = toY(p.y);
    const outerR = Math.max(2, (p.diameter / 2) * sc);
    const drillR = Math.max(0.8, (p.drill / 2) * sc);
    ctx.fillStyle = '#1FA65A';
    if (p.shape === 'square') {
      ctx.fillRect(px - outerR, py - outerR, outerR * 2, outerR * 2);
    } else if (p.shape === 'long') {
      ctx.save();
      ctx.translate(px, py);
      if (p.rot) ctx.rotate((-p.rot * Math.PI) / 180);
      ctx.beginPath();
      ctx.roundRect(-outerR * 1.4, -outerR * 0.85, outerR * 2.8, outerR * 1.7, outerR * 0.85);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(px, py, outerR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#090C10';
    ctx.beginPath();
    ctx.arc(px, py, Math.min(drillR, outerR * 0.72), 0, Math.PI * 2);
    ctx.fill();
  }

  // Mounting holes
  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 1;
  for (const h of pkg.holes) {
    ctx.beginPath();
    ctx.arc(toX(h.x), toY(h.y), Math.max(1.5, (h.drill / 2) * sc), 0, Math.PI * 2);
    ctx.stroke();
  }

  // Silkscreen & doc wires
  ctx.lineWidth = Math.max(1, Math.min(1.6, sc * 0.12));
  for (const w of pkg.wires) {
    ctx.strokeStyle = w.layer === 51 ? '#94A3B8' : w.layer === 22 ? '#5EA3B8' : '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(toX(w.x1), toY(w.y1));
    ctx.lineTo(toX(w.x2), toY(w.y2));
    ctx.stroke();
  }

  for (const c of pkg.circles) {
    ctx.strokeStyle = c.layer === 51 ? '#94A3B8' : '#E2E8F0';
    ctx.beginPath();
    ctx.arc(toX(c.x), toY(c.y), Math.max(1.5, c.radius * sc), 0, Math.PI * 2);
    ctx.stroke();
  }

  // Subtle scale dimension bar in bottom-left (like real EAGLE Control Panel)
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = '10px "IBM Plex Mono", monospace';
  ctx.fillText(`${spanX.toFixed(1)} × ${spanY.toFixed(1)} mm`, 8, H - 7);
}
