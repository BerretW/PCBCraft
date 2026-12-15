import type { EagleBoard, EaglePolygon, EagleWire } from '../types/eagle';
import { findTraceRestrictZone, pointTouchesRestrictZone, type BoardRestrictZone } from './eagleCadOps';

export const isLimitsLayer = (layer: number) => layer >= 201 && layer <= 205;
export const ROUTING_RULES_COMMENT = 'PCBCraft-routing:';

export function parseRoutingRegionRules(value: unknown): NonNullable<EaglePolygon['routingRules']> {
  if (!value || typeof value !== 'object' || !('noVias' in value) || typeof value.noVias !== 'boolean') throw new Error('Neplatná pravidla oblasti autorouteru.');
  const rules: NonNullable<EaglePolygon['routingRules']> = { noVias: value.noVias };
  if ('minWidthMm' in value && value.minWidthMm !== undefined) {
    if (typeof value.minWidthMm !== 'number' || !Number.isFinite(value.minWidthMm) || value.minWidthMm < 0.05 || value.minWidthMm > 10) throw new Error('Šířka v oblasti autorouteru musí být 0.05–10 mm.');
    rules.minWidthMm = value.minWidthMm;
  }
  if ('traceStyle' in value && value.traceStyle !== undefined) {
    if (value.traceStyle !== 'standard' && value.traceStyle !== 'rounded' && value.traceStyle !== 'hand_drawn') throw new Error('Neplatný styl tras oblasti autorouteru.');
    rules.traceStyle = value.traceStyle;
  }
  if ('traceDirection' in value && value.traceDirection !== undefined) {
    if (value.traceDirection !== 'horizontal' && value.traceDirection !== 'vertical') throw new Error('Neplatný směr tras oblasti autorouteru.');
    rules.traceDirection = value.traceDirection;
  }
  return rules;
}

export function getRoutingRegions(board: EagleBoard) {
  return (board.plainPolygons || []).filter(polygon => polygon.routingRules && isLimitsLayer(polygon.layer)).map(polygon => ({
    polygon,
    rules: polygon.routingRules!,
    zone: {
      kind: 'polygon', layer: 46, layerName: `limits${polygon.layer - 200}`,
      blocksTop: true, blocksBottom: true, blocksVias: true, vertices: polygon.vertices,
    } satisfies BoardRestrictZone,
    bounds: polygon.vertices.reduce((bounds, point) => ({
      minX: Math.min(bounds.minX, point.x),
      maxX: Math.max(bounds.maxX, point.x),
      minY: Math.min(bounds.minY, point.y),
      maxY: Math.max(bounds.maxY, point.y),
    }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }),
  }));
}

type RoutingRegion = ReturnType<typeof getRoutingRegions>[number];

function segmentPassesThroughRegion(x1: number, y1: number, x2: number, y2: number, region: RoutingRegion): boolean {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  if (maxX < region.bounds.minX || minX > region.bounds.maxX ||
    maxY < region.bounds.minY || minY > region.bounds.maxY) return false;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const sampleCount = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.25));
  for (let index = 0; index < sampleCount; index++) {
    const t = (index + 0.5) / sampleCount;
    if (pointTouchesRestrictZone(x1 + dx * t, y1 + dy * t, 0, region.zone)) return true;
  }
  return false;
}

export function isRegionalTraceDirectionAllowed(
  regions: ReturnType<typeof getRoutingRegions>,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const horizontal = Math.abs(dy) < 1e-5;
  const vertical = Math.abs(dx) < 1e-5;

  for (const region of regions) {
    const direction = region.rules.traceDirection;
    if (direction && segmentPassesThroughRegion(x1, y1, x2, y2, region) &&
      (direction === 'horizontal' ? !horizontal : !vertical)) return false;
  }
  return true;
}

export function findViaRoutingRegion(board: EagleBoard, via: { x: number; y: number; diameter: number }) {
  return getRoutingRegions(board).find(region => region.rules.noVias && pointTouchesRestrictZone(via.x, via.y, via.diameter / 2, region.zone));
}

export function regionalMinWidth(board: EagleBoard, wire: EagleWire): number {
  return getRoutingRegions(board).reduce((width, region) =>
    region.rules.minWidthMm && findTraceRestrictZone([region.zone], wire, '')
      ? Math.max(width, region.rules.minWidthMm) : width, 0);
}

export function regionalTraceStyle(board: EagleBoard, wire: EagleWire, fallback: 'standard' | 'rounded' | 'hand_drawn' = 'standard') {
  const regions = getRoutingRegions(board);
  if (regions.some(region => region.rules.traceDirection &&
    segmentPassesThroughRegion(wire.x1, wire.y1, wire.x2, wire.y2, region))) return 'standard';
  const region = regions.filter(region => region.rules.traceStyle &&
    pointTouchesRestrictZone((wire.x1 + wire.x2) / 2, (wire.y1 + wire.y2) / 2, 0, region.zone))
    .sort((a, b) => b.polygon.layer - a.polygon.layer)[0];
  return region?.rules.traceStyle ?? fallback;
}

export function applyRegionalWidths(board: EagleBoard, wire: EagleWire): EagleWire[] {
  const regions = getRoutingRegions(board).filter(region => region.rules.minWidthMm || region.rules.traceStyle);
  if (!regions.length || wire.layer < 1 || wire.layer > 16) return [wire];
  if (wire.curve) return [{ ...wire, width: Math.max(wire.width, regionalMinWidth(board, wire)) }];
  const dx = wire.x2 - wire.x1, dy = wire.y2 - wire.y1;
  const length = Math.hypot(dx, dy);
  const cuts = new Set([0, 1]);
  for (const { polygon } of regions) {
    polygon.vertices.forEach((point, index) => {
      const next = polygon.vertices[(index + 1) % polygon.vertices.length];
      const ex = next.x - point.x, ey = next.y - point.y;
      const determinant = dx * ey - dy * ex;
      if (Math.abs(determinant) < 1e-10) return;
      const t = ((point.x - wire.x1) * ey - (point.y - wire.y1) * ex) / determinant;
      const u = ((point.x - wire.x1) * dy - (point.y - wire.y1) * dx) / determinant;
      if (t <= 0 || t >= 1 || u < 0 || u > 1) return;
      // Widen before entering the region so the entire trace cross-section complies.
      const margin = wire.width / 2 / Math.max(length, 0.001) + 0.0001;
      cuts.add(Math.max(0, t - margin)); cuts.add(Math.min(1, t + margin));
    });
  }
  const positions = [...cuts].sort((a, b) => a - b);
  return positions.slice(1).flatMap((t, index) => {
    const start = positions[index];
    if ((t - start) * length < 0.00001) return [];
    const segment = { ...wire, id: `${wire.id}_limits_${index}`, x1: wire.x1 + dx * start, y1: wire.y1 + dy * start, x2: wire.x1 + dx * t, y2: wire.y1 + dy * t };
    return [{ ...segment, width: Math.max(wire.width, regionalMinWidth(board, segment)) }];
  });
}
