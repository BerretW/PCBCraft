import type {
  EagleDrcSettings,
  EagleElement,
  EaglePad,
  EagleSmd,
  EagleVia,
  EagleWire,
} from '../types/eagle';
import { resolveEagleDruConstraints } from './eagleDru';

export interface ResolvedViaGeometry {
  drillMm: number;
  diameterMm: number;
  minDiameterMm: number;
  ringMm: number;
  isLegal: boolean;
}

export interface ResolvedPadGeometry {
  x: number;
  y: number;
  rx: number;
  ry: number;
  rotationDeg: number;
  localRx: number;
  localRy: number;
  drillMm: number;
  diameterMm: number;
  ringMm: number;
  isRound: boolean;
  shape: EaglePad['shape'];
}

export interface ResolvedSmdGeometry {
  x: number;
  y: number;
  rx: number;
  ry: number;
  roundness: number;
  layer: number;
  isRound: boolean;
}

export interface AdaptiveRoutingPlan {
  globalStepMm: number;
  fineStepMm: number;
  localRadiusMm: number;
  fanoutMode: 'fine-pitch' | 'standard';
}

function finitePositive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function transformLocalPoint(
  lx: number,
  ly: number,
  element: EagleElement
): { x: number; y: number } {
  const mx = element.mirrored ? -lx : lx;
  const rad = (element.rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: element.x + mx * cos - ly * sin,
    y: element.y + mx * sin + ly * cos,
  };
}

export function selectAdaptiveRoutingStep(
  padPitch: number,
  userGridMm: number,
  traceWidthMm: number,
  clearanceMm: number,
  boardAreaMm2: number
): number {
  const pitch = Number.isFinite(padPitch) && padPitch > 0 ? padPitch : 2.54;
  const userGrid = Number.isFinite(userGridMm) && userGridMm > 0.05
    ? userGridMm
    : 0.254;
  const effectivePitch =
    boardAreaMm2 > 10000 && pitch >= 1.1
      ? pitch
      : pitch;

  let pitchStep: number;
  if (effectivePitch <= 0.68) {
    pitchStep = Math.max(0.05, effectivePitch / 5);
  } else if (effectivePitch < 0.95) {
    pitchStep = Math.max(0.1, effectivePitch / 3.5);
  } else {
    pitchStep = Math.min(0.254, Math.max(0.127, effectivePitch / 10));
  }

  const tracePitch = Math.max(0.05, traceWidthMm + clearanceMm);
  const alignedStep = pitch >= 1.1
    ? [1.27 / 8, 1.27 / 6, 1.27 / 5, 1.27 / 4, 1.27 / 3, 1.27 / 2]
      .filter((candidate) => candidate + 0.015 >= pitchStep)
      .reduce((best, candidate) =>
        Math.ceil(tracePitch / candidate) * candidate < Math.ceil(tracePitch / best) * best
          ? candidate
          : best,
      pitchStep)
    : pitchStep;

  return Math.max(0.05, Math.min(userGrid, alignedStep));
}

/** Effort controls search, not an affordable user-selected grid. The three
 * extra cells per dimension allow for lattice alignment and rounded bounds. */
export function routingGridBudgetFloor(spanX: number, spanY: number, requestedMm: number,
  effortBudget: number, totalCellCap: number, layers: number): number {
  const count = (step: number) => (Math.ceil(spanX / step) + 3) * (Math.ceil(spanY / step) + 3);
  const cap = Math.floor(totalCellCap / Math.max(1, layers));
  const budget = Math.min(cap, Math.max(effortBudget, count(requestedMm)));
  let lo = Math.sqrt(spanX * spanY / budget), hi = Math.max(lo,requestedMm);
  while (count(hi) > budget) hi *= 1.05;
  for (let i=0; i<32; i++) {
    const mid = (lo+hi)/2;
    if (count(mid)>budget) lo=mid; else hi=mid;
  }
  return hi;
}
export function buildAdaptiveRoutingPlan(
  padPitch: number,
  userGridMm: number,
  traceWidthMm: number,
  clearanceMm: number,
  boardAreaMm2: number
): AdaptiveRoutingPlan {
  const globalStepMm = selectAdaptiveRoutingStep(
    padPitch,
    userGridMm,
    traceWidthMm,
    clearanceMm,
    boardAreaMm2
  );
  const finePitch = Number.isFinite(padPitch) && padPitch > 0 && padPitch <= 0.68;
  const fineStepMm = finePitch
    ? Math.max(0.05, Math.min(0.127, padPitch / 5))
    : Math.max(0.127, globalStepMm);
  return {
    globalStepMm,
    fineStepMm,
    localRadiusMm: finePitch ? 4 + Math.max(traceWidthMm, clearanceMm) * 3 : 8,
    fanoutMode: finePitch ? 'fine-pitch' : 'standard',
  };
}

export function getRoutingBusKey(signalName: string, lengthGroup?: string): string {
  const explicit = lengthGroup?.trim();
  if (explicit) return `group:${explicit.toUpperCase()}`;
  const match = signalName.trim().match(/^(.+?)(\d+)$/);
  return match ? `numeric:${match[1].toUpperCase()}` : `name:${signalName.trim().toUpperCase()}`;
}

export function compareBusSignalNames(
  nameA: string,
  nameB: string,
  lengthGroupA?: string,
  lengthGroupB?: string
): number {
  const keyA = getRoutingBusKey(nameA, lengthGroupA);
  const keyB = getRoutingBusKey(nameB, lengthGroupB);
  if (keyA !== keyB) return keyA.localeCompare(keyB);
  const indexA = Number(nameA.match(/(\d+)$/)?.[1] ?? Number.MAX_SAFE_INTEGER);
  const indexB = Number(nameB.match(/(\d+)$/)?.[1] ?? Number.MAX_SAFE_INTEGER);
  if (indexA !== indexB) return indexA - indexB;
  return nameA.localeCompare(nameB);
}

// Distances are measured to copper, not to the rectangular spatial-index bounds.
type XY = { x: number; y: number };
function localPoint(x: number, y: number, cx: number, cy: number, rotationDeg: number): XY {
  const rad = rotationDeg * Math.PI / 180;
  const dx = x - cx;
  const dy = y - cy;
  return { x: dx * Math.cos(rad) + dy * Math.sin(rad), y: -dx * Math.sin(rad) + dy * Math.cos(rad) };
}
function pointSegment(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x-a.x)*dx + (p.y-a.y)*dy)/len)) : 0;
  return Math.hypot(p.x-a.x-t*dx, p.y-a.y-t*dy);
}
function segmentDistance(a: XY, b: XY, c: XY, d: XY): number {
  const cross = (u: XY, v: XY, w: XY) => (v.x-u.x)*(w.y-u.y)-(v.y-u.y)*(w.x-u.x);
  if (cross(a,b,c)*cross(a,b,d) < 0 && cross(c,d,a)*cross(c,d,b) < 0) return 0;
  return Math.min(pointSegment(a,c,d), pointSegment(b,c,d), pointSegment(c,a,b), pointSegment(d,a,b));
}
function polygonVertices(rx: number, ry: number, shape: EaglePad['shape']): XY[] {
  return shape === 'octagon'
    ? Array.from({ length: 8 }, (_, i) => ({ x: rx*Math.cos((i+0.5)*Math.PI/4), y: ry*Math.sin((i+0.5)*Math.PI/4) }))
    : [{x:-rx,y:-ry},{x:rx,y:-ry},{x:rx,y:ry},{x:-rx,y:ry}];
}
function insideConvex(p: XY, vertices: XY[]): boolean {
  return vertices.every((a, i) => {
    const b = vertices[(i+1)%vertices.length];
    return (b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x) >= -1e-10;
  });
}
export function pointToPadShapeDistance(
  px: number, py: number, cx: number, cy: number, rx: number, ry: number,
  shape: EaglePad['shape'] = 'round', rotationDeg = 0
): number {
  const p = localPoint(px,py,cx,cy,rotationDeg);
  if (shape === 'round') return Math.max(0, Math.hypot(p.x,p.y)-Math.max(rx,ry));
  if (shape === 'long') return Math.max(0, Math.hypot(Math.max(0, Math.abs(p.x)-Math.max(0,rx-ry)),p.y)-ry);
  if (shape === 'square') return Math.hypot(Math.max(0,Math.abs(p.x)-rx),Math.max(0,Math.abs(p.y)-ry));
  const vertices = polygonVertices(rx,ry,shape);
  if (insideConvex(p,vertices)) return 0;
  return Math.min(...vertices.map((a,i)=>pointSegment(p,a,vertices[(i+1)%vertices.length])));
}

export function segmentToPadShapeDistance(
  x1: number, y1: number, x2: number, y2: number,
  cx: number, cy: number, rx: number, ry: number,
  shape: EaglePad['shape'] = 'round', rotationDeg = 0
): number {
  const a = localPoint(x1,y1,cx,cy,rotationDeg), b = localPoint(x2,y2,cx,cy,rotationDeg);
  if (shape === 'round') return Math.max(0,pointSegment({x:0,y:0},a,b)-Math.max(rx,ry));
  if (shape === 'long') {
    const half = Math.max(0,rx-ry);
    return Math.max(0,segmentDistance(a,b,{x:-half,y:0},{x:half,y:0})-ry);
  }
  const vertices = polygonVertices(rx,ry,shape);
  if (insideConvex(a,vertices) || insideConvex(b,vertices)) return 0;
  return Math.min(...vertices.map((v,i)=>segmentDistance(a,b,v,vertices[(i+1)%vertices.length])));
}

/** Common obstacle helpers: through-pad uses exact local shape, all other
 * rectangular or circular obstacles retain their axis-aligned representation. */
export interface PadObstacleGeometry {
  x: number; y: number; rx: number; ry: number; isRound?: boolean;
  padGeometry?: ResolvedPadGeometry;
}
export function obstaclePointDistance(p: PadObstacleGeometry, x: number, y: number): number {
  const g = p.padGeometry;
  return g ? pointToPadShapeDistance(x,y,g.x,g.y,g.localRx,g.localRy,g.shape,g.rotationDeg)
    : p.isRound ? Math.max(0,Math.hypot(x-p.x,y-p.y)-p.rx)
      : Math.hypot(Math.max(0,Math.abs(x-p.x)-p.rx),Math.max(0,Math.abs(y-p.y)-p.ry));
}
export function obstacleSegmentDistance(p: PadObstacleGeometry, x1: number,y1: number,x2: number,y2: number): number {
  const g = p.padGeometry;
  return g ? segmentToPadShapeDistance(x1,y1,x2,y2,g.x,g.y,g.localRx,g.localRy,g.shape,g.rotationDeg)
    : segmentToPadShapeDistance(x1,y1,x2,y2,p.x,p.y,p.rx,p.ry,p.isRound?'round':'square',0);
}

/** A Steiner search may start from any electrically connected copper island,
 * never merely nearby XY coordinates. Opposite-layer traces only join through
 * a real plated pad/via. Straight-segment tests use the actual copper radii.
 * Curves are conservatively joined at their endpoints rather than by a chord.
 */
export function buildSteinerIslands(wires: EagleWire[], bridges: (PadObstacleGeometry & {layerMask:number})[],
  layerMask: (layer:number)=>number) {
  const EPS=0.0005;
  const parent=Array.from({length:wires.length+bridges.length},(_,i)=>i);
  const root=(i:number):number=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
  const union=(i:number,j:number)=>{parent[root(j)]=root(i);};
  const points=(w:EagleWire):[XY,XY]=>[{x:w.x1,y:w.y1},{x:w.x2,y:w.y2}];
  const distanceToWire=(x:number,y:number,w:EagleWire)=>{
    const [a,b]=points(w);
    return w.curve ? Math.min(Math.hypot(x-a.x,y-a.y),Math.hypot(x-b.x,y-b.y)) : pointSegment({x,y},a,b);
  };
  const wireTouches=(a:EagleWire,b:EagleWire)=>{
    if(a.layer!==b.layer) return false;
    const r=(a.width+b.width)/2+EPS;
    if(Math.max(a.x1,a.x2)+r<Math.min(b.x1,b.x2)||Math.max(b.x1,b.x2)+r<Math.min(a.x1,a.x2)||
      Math.max(a.y1,a.y2)+r<Math.min(b.y1,b.y2)||Math.max(b.y1,b.y2)+r<Math.min(a.y1,a.y2))return false;
    const [a1,a2]=points(a),[b1,b2]=points(b);
    if(a.curve||b.curve) return Math.min(distanceToWire(a1.x,a1.y,b),distanceToWire(a2.x,a2.y,b),
      distanceToWire(b1.x,b1.y,a),distanceToWire(b2.x,b2.y,a))<=r;
    return segmentDistance(a1,a2,b1,b2)<=r;
  };
  for(let i=0;i<wires.length;i++) {
    for(let j=i+1;j<wires.length;j++) if(root(i)!==root(j)&&wireTouches(wires[i],wires[j]))union(i,j);
    const w=wires[i],r=w.width/2+EPS;
    for(let j=0;j<bridges.length;j++){
      const p=bridges[j];
      if(!(p.layerMask&layerMask(w.layer))||root(i)===root(wires.length+j))continue;
      if(Math.max(w.x1,w.x2)+r<p.x-p.rx||Math.min(w.x1,w.x2)-r>p.x+p.rx||
        Math.max(w.y1,w.y2)+r<p.y-p.ry||Math.min(w.y1,w.y2)-r>p.y+p.ry)continue;
      const d=w.curve ? Math.min(obstaclePointDistance(p,w.x1,w.y1),obstaclePointDistance(p,w.x2,w.y2))
        : obstacleSegmentDistance(p,w.x1,w.y1,w.x2,w.y2);
      if(d<=r)union(i,wires.length+j);
    }
  }
  for(let i=0;i<bridges.length;i++)for(let j=i+1;j<bridges.length;j++){
    const a=bridges[i],b=bridges[j];
    if(!(a.layerMask&b.layerMask)||root(wires.length+i)===root(wires.length+j))continue;
    if(Math.abs(a.x-b.x)>a.rx+b.rx+EPS||Math.abs(a.y-b.y)>a.ry+b.ry+EPS)continue;
    if(obstaclePointDistance(a,b.x,b.y)<=(b.isRound?b.rx:0)+EPS||
      obstaclePointDistance(b,a.x,a.y)<=(a.isRound?a.rx:0)+EPS)union(wires.length+i,wires.length+j);
  }
  return (x:number,y:number,mask:number):Set<number>=>{
    const roots=new Set<number>();
    for(let i=0;i<wires.length;i++)if((mask&layerMask(wires[i].layer))&&distanceToWire(x,y,wires[i])<=wires[i].width/2+EPS)roots.add(root(i));
    for(let j=0;j<bridges.length;j++)if((mask&bridges[j].layerMask)&&obstaclePointDistance(bridges[j],x,y)<=EPS)roots.add(root(wires.length+j));
    return new Set(wires.map((_,i)=>i).filter(i=>roots.has(root(i))));
  };
}

export function resolveViaGeometry(
  via: Pick<EagleVia, 'drill' | 'diameter'>,
  drc: EagleDrcSettings | undefined
): ResolvedViaGeometry {
  const dru = resolveEagleDruConstraints(drc);
  const drillMm = Math.max(dru.minDrillMm, finitePositive(via.drill, dru.minDrillMm));
  const rvOuter = Math.max(0.01, dru.rvViaOuter);
  const ringMm = Math.max(dru.rlMinViaOuterMm, Math.min(dru.rlMaxViaOuterMm, drillMm * rvOuter));
  const minDiameterMm = drillMm + 2 * ringMm;
  const diameterMm = finitePositive(via.diameter, minDiameterMm);
  return {
    drillMm,
    diameterMm,
    minDiameterMm,
    ringMm,
    isLegal: diameterMm + 0.00001 >= minDiameterMm,
  };
}

export function resolvePadGeometry(
  pad: EaglePad,
  element: EagleElement,
  drc: EagleDrcSettings | undefined
): ResolvedPadGeometry {
  const pt = transformLocalPoint(pad.x, pad.y, element);
  const dru = resolveEagleDruConstraints(drc);
  const drillMm = finitePositive(pad.drill, dru.minDrillMm);
  const ringMm = Math.max(dru.rlMinPadTopMm, Math.min(dru.rlMaxPadTopMm, drillMm * dru.rvPadTop));

  const legacyAutoDiameter = pad.diameterAuto ?? (
    Math.abs(pad.diameter - drillMm * 1.8) < 0.03 || pad.diameter > drillMm + 0.62);
  const diameterMm = Math.max(drillMm + 2 * ringMm,
    legacyAutoDiameter ? 0 : finitePositive(pad.diameter, 0));
  const shape = pad.shape ?? 'round';
  const r = diameterMm / 2;
  const elongation = Number(drc?.eagleParams?.psElongationLong ?? 100);
  const halfAxis = shape === 'long' ? r * (Number.isFinite(elongation) ? Math.max(0,elongation) : 100) / 100 : 0;
  const localRx = r + halfAxis, localRy = r;
  const padRot = (element.rot + (element.mirrored ? -(pad.rot ?? 0) : pad.rot ?? 0)) % 360;
  const rad = padRot * Math.PI / 180, c = Math.abs(Math.cos(rad)), sn = Math.abs(Math.sin(rad));
  const rx = shape === 'long' ? r + halfAxis*c : shape === 'square' ? r*(c+sn) : r;
  const ry = shape === 'long' ? r + halfAxis*sn : shape === 'square' ? r*(c+sn) : r;

  return {
    x: pt.x,
    y: pt.y,
    rx,
    ry,
    rotationDeg: padRot,
    localRx, localRy,
    drillMm,
    diameterMm,
    ringMm,
    isRound: shape === 'round',
    shape,
  };
}

export function resolveSmdGeometry(
  smd: EagleSmd,
  element: EagleElement
): ResolvedSmdGeometry {
  const pt = transformLocalPoint(smd.x, smd.y, element);
  const totalRot = (((element.rot + (smd.rot ?? 0)) % 180) + 180) % 180;
  const swapped = Math.abs(totalRot - 90) < 45;
  let rx = (swapped ? smd.dy : smd.dx) / 2;
  let ry = (swapped ? smd.dx : smd.dy) / 2;
  if (!Number.isFinite(rx) || rx < 0) rx = 0.1;
  if (!Number.isFinite(ry) || ry < 0) ry = 0.1;
  const roundness = Math.max(0, Math.min(100, finitePositive(smd.roundness, 0)));
  const effLayer = element.mirrored
    ? smd.layer === 1 ? 16 : smd.layer === 16 ? 1 : smd.layer
    : smd.layer;
  return {
    x: pt.x,
    y: pt.y,
    rx,
    ry,
    roundness,
    layer: effLayer,
    isRound: roundness >= 85 && Math.abs(rx - ry) < 0.05,
  };
}
