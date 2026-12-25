import type { EagleRouteConfig, EagleSignal } from '../types/eagle';
import { pointTouchesRestrictZone, type BoardRestrictZone } from './eagleCadOps';
import { obstaclePointDistance, type PadObstacleGeometry } from './routingGeometry';

type Pad = PadObstacleGeometry & { layerMask: number; sigId: number };
// Conservatively fit the octagon even when the footprint diameter
// is interpreted as the distance across flats instead of vertices.
export function octagonRoutingMargin(p: PadObstacleGeometry) {
  return p.padGeometry?.shape === 'octagon' ? Math.max(p.rx, p.ry) * (1 / Math.cos(Math.PI / 8) - 1) : 0;
}
type Point = { x: number; y: number };
type Branch = {
  sigId: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  startMask: number;
  endMask: number;
  length: number;
};
type Profile = { width: number; drill: number; diameter: number };
type Grid = { left: number; bottom: number; right: number; top: number; step: number; cols: number; rows: number };

// Snap the minimum legal parallel pitch to two grid intervals. Never
// silently coarsen the grid or assume an irregular outline is rectangular.
export function channelGrid(rings: Point[][], pitch: number, requested: number): Grid | undefined {
  if (rings.length !== 1 || rings[0].length !== 4) return;
  const ring = rings[0];
  if (!ring.every((p, i) => p.x === ring[(i + 1) % 4].x || p.y === ring[(i + 1) % 4].y)) return;
  const left = Math.min(...ring.map((p) => p.x)),
    right = Math.max(...ring.map((p) => p.x));
  const bottom = Math.min(...ring.map((p) => p.y)),
    top = Math.max(...ring.map((p) => p.y));
  const step = Math.min(requested, Math.ceil((pitch * 10000) / 2 - 1e-8) / 10000);
  const cols = Math.floor((right - left) / step) + 1,
    rows = Math.floor((top - bottom) / step) + 1;
  if (!Number.isSafeInteger(cols * rows) || step < 0.05 || cols < 4 || rows < 4 || cols * rows > 3_000_000) return;
  return { left, bottom, right, top, step, cols, rows };
}

// The first pass of fine two-layer routing shares one occupancy map between
// branches. Each pixel stores the only net allowed to enter, zero for free,
// or -1 for a keepout. A via has its own mask, including same-net pads.
export function routeChannels(
  grid: Grid,
  tasks: Branch[],
  signals: EagleSignal[],
  pads: Pad[],
  profiles: Profile[],
  zones: BoardRestrictZone[],
  clearance: number,
  edge: number,
  directions: string[],
  viaCost: number,
  viaShape: EagleRouteConfig['viaShape'],
  stamp: string,
  optimize: boolean,
  progress?: (label: string, done: number, round: number, preview: () => EagleSignal[]) => void,
) {
  const { bottom, right, top, step, cols, rows } = grid;
  // Offset the lattice from the outline so the tracks do not systematically
  // align with the edges of pads on common component pitches.
  const left = grid.left - step * 0.35;
  const size = cols * rows,
    count = size * 2;
  const gx = (x: number) => Math.round((x - left) / step);
  const gy = (y: number) => Math.round((y - bottom) / step);
  const wx = (x: number) => left + x * step;
  const wy = (y: number) => bottom + y * step;
  const inGrid = (x: number, y: number) => x >= 0 && x < cols && y >= 0 && y < rows;
  const wireMap = new Int32Array(count),
    viaMap = new Int32Array(size);
  const reserve = (map: Int32Array, i: number, id: number) => {
    if (map[i] !== id) map[i] = map[i] === 0 ? id : -1;
  };
  const maxRadius = Math.max(...profiles.map((p) => Math.max(p.width, p.diameter) / 2));
  const forBox = (x0: number, y0: number, x1: number, y1: number, fn: (x: number, y: number, i: number) => void) => {
    const sx = Math.max(0, gx(x0)),
      ex = Math.min(cols - 1, gx(x1));
    const ey = Math.min(rows - 1, gy(y1));
    for (let y = Math.max(0, gy(y0)); y <= ey; y++) for (let x = sx; x <= ex; x++) fn(wx(x), wy(y), y * cols + x);
  };
  const blockLayer = (i: number, mask: number, id: number) => {
    if (mask & 1) reserve(wireMap, i, id);
    if (mask & 2) reserve(wireMap, i + size, id);
  };
  // At a diagonal step the closest point can be half a step between samples.
  const swept = (r: number) => Math.sqrt(r * r + (step * step) / 2);
  // Reserve alternating escape directions along rows of fine-pitch SMDs.
  // These are search constraints only. No via is emitted until used.
  const fans = new Map<Pad, number>();
  for (const p of pads) {
    if (p.layerMask === 3 || p.sigId <= 0 || Math.min(p.rx, p.ry) > 0.21) continue;
    const horizontal = p.rx > p.ry;
    const row = pads.filter(
      (q) =>
        q.layerMask === p.layerMask &&
        Math.abs(p.rx - q.rx) + Math.abs(p.ry - q.ry) < 0.001 &&
        (horizontal
          ? Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 12
          : Math.abs(p.y - q.y) < 0.01 && Math.abs(p.x - q.x) < 12),
    );
    if (row.length < 10) continue;
    const i = row.sort((a, b) => (horizontal ? a.y - b.y : a.x - b.x)).indexOf(p);
    fans.set(p, i % 2 === 0 ? -1 : 1);
  }
  const init = (hw: number, vr: number) => {
    wireMap.fill(0);
    viaMap.fill(0);
    forBox(left, bottom, right, top, (x, y, i) => {
      const d = Math.min(x - grid.left, right - x, y - bottom, top - y);
      if (d < hw + edge || i % cols === cols - 1 || i >= size - cols) blockLayer(i, 3, -1);
      if (d < vr + edge) viaMap[i] = -1;
    });
    for (const p of pads) {
      const extra = octagonRoutingMargin(p);
      const viaGap = vr + clearance + extra,
        wireGap = swept(hw + clearance) + extra;
      const r = Math.max(viaGap, wireGap);
      if (p.layerMask !== 3 && p.sigId > 0 && Math.min(p.rx, p.ry) < 0.38 && Math.max(p.rx, p.ry) > 0.52) {
        const horiz = p.rx > p.ry;
        for (const sign of fans.has(p) ? [fans.get(p)!] : [-1, 1]) {
          if (fans.has(p)) {
            const x = gx(p.x + (horiz ? (p.rx + 0.9) * sign : 0)),
              y = gy(p.y + (horiz ? 0 : (p.ry + 0.9) * sign));
            const i = y * cols + x;
            const viaR = profiles[p.sigId - 1].diameter / 2;
            const extent = Math.ceil((viaR + Math.max(hw, vr) + clearance + step) / step);
            for (let yy = -extent; yy <= extent; yy++)
              for (let xx = -extent; xx <= extent; xx++) {
                if (!inGrid(x + xx, y + yy)) continue;
                const d = Math.hypot(xx, yy) * step;
                if (d < swept(viaR + hw + clearance)) blockLayer(i + yy * cols + xx, 3, p.sigId);
                if (d < viaR + vr + clearance) reserve(viaMap, i + yy * cols + xx, p.sigId);
              }
          }
          const start = horiz ? p.rx : p.ry;
          for (let offset = start; offset < start + (fans.has(p) ? 0.9 : 1.25); offset += step / 2) {
            const x = gx(p.x + (horiz ? offset * sign : 0)),
              y = gy(p.y + (horiz ? 0 : offset * sign));
            const i = y * cols + x;
            for (let d = -3; d <= 3; d++) {
              if (!inGrid(horiz ? x : x + d, horiz ? y + d : y)) continue;
              const j = i + (horiz ? d * cols : d);
              if (Math.abs(d) <= 1) blockLayer(j, p.layerMask, p.sigId);
              reserve(viaMap, j, p.sigId);
            }
          }
        }
      }
      forBox(p.x - p.rx - r, p.y - p.ry - r, p.x + p.rx + r, p.y + p.ry + r, (x, y, i) => {
        const d = obstaclePointDistance(p, x, y);
        if (d < wireGap) blockLayer(i, p.layerMask, p.sigId);
        if (d < viaGap) viaMap[i] = -1;
      });
    }
    for (const z of zones) {
      const margin = Math.max(vr, hw) + clearance;
      const points = z.vertices || [
        { x: z.x1!, y: z.y1! },
        { x: z.x2!, y: z.y2! },
      ];
      const xs = points.map((p) => p.x),
        ys = points.map((p) => p.y);
      const r = margin + (z.width || 0) / 2;
      const owner = z.platedSlotSignal ? signals.findIndex((s) => s.name === z.platedSlotSignal) + 1 : 0;
      forBox(Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r, (x, y, i) => {
        if (pointTouchesRestrictZone(x, y, vr, z)) viaMap[i] = -1;
        if ((z.blocksTop || z.blocksBottom) && pointTouchesRestrictZone(x, y, swept(hw), z))
          blockLayer(i, (z.blocksTop ? 1 : 0) | (z.blocksBottom ? 2 : 0), owner || -1);
      });
    }
  };

  const offsets = [1, -1, cols, -cols, cols + 1, cols - 1, 1 - cols, -cols - 1];
  const weights = directions.map((d) => [
    d === '|' ? 2.8 : 1,
    d === '|' ? 2.8 : 1,
    d === '-' ? 2.8 : 1,
    d === '-' ? 2.8 : 1,
    ...Array(4).fill(d === '*' ? 1.4143 : 2.1),
  ]);
  const visited = new Int32Array(count),
    goals = new Int32Array(count);
  const parent = new Int32Array(count),
    dist = new Float32Array(count);
  const heap = new Int32Array(Math.min(count * 2, 500000)),
    f = new Float32Array(heap.length);
  let length = 0,
    token = 0;
  const push = (node: number, cost: number) => {
    if (length >= heap.length) return;
    let j = length++;
    while (j > 0) {
      const p = (j - 1) >> 1;
      if (f[p] <= cost) break;
      f[j] = f[p];
      heap[j] = heap[p];
      j = p;
    }
    heap[j] = node;
    f[j] = cost;
  };
  const pop = () => {
    const result = heap[0],
      end = heap[--length],
      cost = f[length];
    let j = 0;
    while (2 * j + 1 < length) {
      let k = 2 * j + 1;
      if (k + 1 < length && f[k + 1] < f[k]) k++;
      if (f[k] >= cost) break;
      heap[j] = heap[k];
      f[j] = f[k];
      j = k;
    }
    heap[j] = end;
    f[j] = cost;
    return result;
  };
  // Only provisional paths may cross a movable trace at a penalty. A
  // provisional path is never exported without a hard occupancy check.
  const history = new Float32Array(count);
  let fixedWire: Int32Array | undefined, fixedVia: Int32Array | undefined;
  let polishing = false;
  const find = (id: number, from: number[], to: number[], tx: number, ty: number, soft = false) => {
    token++;
    length = 0;
    const h = (i: number) => {
      const x = Math.abs((i % cols) - tx),
        y = Math.abs((((i % size) / cols) | 0) - ty);
      return (polishing ? 1.18 : 2.1) * (Math.max(x, y) + 0.4142 * Math.min(x, y));
    };
    for (const i of to) goals[i] = token;
    for (const i of from) {
      if (visited[i] === token || (wireMap[i] && wireMap[i] !== id)) continue;
      visited[i] = token;
      dist[i] = 0;
      parent[i] = -1;
      push(i, h(i));
    }
    let expanded = 0;
    while (length && expanded < (polishing ? 105000 : soft ? 600000 : 1300000)) {
      const i = pop();
      if (visited[i] === -token) continue;
      if (goals[i] === token) {
        const path: number[] = [];
        for (let p = i; p >= 0; p = parent[p]) path.push(p);
        return path;
      }
      visited[i] = -token;
      expanded++;
      const layer = i >= size ? 1 : 0,
        local = i - layer * size,
        prev = parent[i] < 0 ? 0 : i - parent[i];
      for (let d = 0; d <= 8; d++) {
        const via = d === 8;
        let penalty = 0;
        if (via && viaMap[local] && viaMap[local] !== id) {
          if (!soft || (fixedVia![local] && fixedVia![local] !== id)) continue;
          penalty = 170;
        }
        const delta = via ? (layer ? -size : size) : offsets[d],
          j = i + delta;
        if (visited[j] === -token) continue;
        if (wireMap[j] && wireMap[j] !== id) {
          if (!soft || (fixedWire![j] && fixedWire![j] !== id)) continue;
          penalty += 32;
        }
        const turn = prev && prev !== delta && Math.abs(prev) !== size ? 2 : 0;
        const g = Math.fround(
          dist[i] +
            (polishing
              ? via
                ? viaCost * 1.7
                : (d < 4 ? 1 : 1.415) + turn * 1.5
              : via
                ? viaCost
                : weights[layer][d] + turn) +
            penalty +
            (soft ? history[j] : 0),
        );
        if (visited[j] === token && g >= dist[j]) continue;
        visited[j] = token;
        dist[j] = g;
        parent[j] = i;
        push(j, g + h(j));
      }
    }
  };

  type Route = { id: number; path: number[]; task: Branch };
  const stampPath = (path: number[], id: number, hw: number, vr: number, previous = false) => {
    const profile = profiles[id - 1];
    const radius = Math.ceil((maxRadius + Math.max(hw, vr) + clearance + step) / step);
    const ww = (profile.width / 2 + hw + clearance) / step;
    const wv = swept(profile.width / 2 + vr + clearance) / step;
    const vw = swept(profile.diameter / 2 + hw + clearance) / step;
    const vv = (profile.diameter / 2 + vr + clearance) / step;
    for (let p = 0; p < path.length; p++) {
      const i = path[p],
        local = i % size;
      const via = p > 0 && Math.abs(path[p - 1] - i) === size;
      // Clip in both axes. Flat index arithmetic alone would stamp the
      // opposite edge or even the opposite copper layer at the outline.
      const x = local % cols,
        y = Math.floor(local / cols);
      for (let dy = Math.max(-y, -radius); dy <= Math.min(rows - 1 - y, radius); dy++)
        for (let dx = Math.max(-x, -radius); dx <= Math.min(cols - 1 - x, radius); dx++) {
          const d = dx * dx + dy * dy,
            k = local + dy * cols + dx;
          if (via) {
            if (d < vw * vw) blockLayer(k, 3, id);
            if (d < vv * vv) reserve(viaMap, k, previous ? id : -1);
          } else {
            if (d < ww * ww - 1e-7) reserve(wireMap, i + dy * cols + dx, id);
            if (d < wv * wv) reserve(viaMap, k, id);
          }
        }
    }
  };

  // Tap any cell of the connected tree, on its own layer. Through pads
  // and actual vias are the only links between the two layers.
  const islands = new Map<string, number[]>();
  const endpoint = (id: number, x: number, y: number, mask: number) => {
    if (!inGrid(gx(x), gy(y))) return [];
    const i = gy(y) * cols + gx(x),
      key = id + '_' + i + '_' + mask;
    if (!islands.has(key)) islands.set(key, [...(mask & 1 ? [i] : []), ...(mask & 2 ? [i + size] : [])]);
    return islands.get(key)!;
  };
  const rank = (t: Branch) => t.length + (t.startMask !== 3 || t.endMask !== 3 ? -40 : 0);
  // The prefix of each replay contains short SMD connections and wide
  // nets. Its occupancy is kept fixed for the uniform-width negotiation.
  const narrowest = tasks.reduce((a, t) => (profiles[t.sigId - 1].width < profiles[a.sigId - 1].width ? t : a));
  const normal = profiles[narrowest.sigId - 1];
  const shortEscape = (t: Branch) =>
    (t.startMask !== 3 || t.endMask !== 3) && t.length < 3 && profiles[t.sigId - 1].width <= step * 2;
  const ordinary = (t: Branch) =>
    profiles[t.sigId - 1].width === normal.width &&
    profiles[t.sigId - 1].diameter === normal.diameter &&
    !shortEscape(t);
  const priority = (t: Branch) => {
    const aligned = Math.min(Math.abs(t.x1 - t.x2), Math.abs(t.y1 - t.y2)) < step;
    return shortEscape(t) ? t.length : rank(t) - profiles[t.sigId - 1].width * 2000 - (aligned ? 25 : 0);
  };
  let ordered = [...tasks].sort(
    (a, b) =>
      Number(shortEscape(b)) - Number(shortEscape(a)) ||
      Number(ordinary(a)) - Number(ordinary(b)) ||
      profiles[b.sigId - 1].width - profiles[a.sigId - 1].width ||
      priority(a) - priority(b),
  );
  const deferred = new Set<Branch>();
  const cached = new Map<Branch, number[]>();
  let best: Route[] = [];
  let iterations = 0;
  // Rebuild electrical islands on each replay. A cached branch is usable
  // only if both ends still touch the islands they originally connected.

  for (let round = 0; round < 18; round++) {
    const paths: Route[] = [];
    const lost: Branch[] = [];
    islands.clear();

    let hw = 0,
      vr = 0;
    iterations = round;
    if (round) {
      hw = normal.width / 2;
      vr = normal.diameter / 2;
      wireMap.set(fixedWire!);
      viaMap.set(fixedVia!);
    }
    for (const t of ordered) {
      const id = t.sigId,
        r = profiles[id - 1];
      if (!round && (r.width / 2 !== hw || r.diameter / 2 !== vr)) {
        hw = r.width / 2;
        vr = r.diameter / 2;
        init(hw, vr);
        for (const old of paths) stampPath(old.path, old.id, hw, vr);
      }
      if (!round && !fixedWire && ordinary(t)) {
        fixedWire = wireMap.slice();
        fixedVia = viaMap.slice();
      }
      const a = endpoint(id, t.x1, t.y1, t.startMask),
        b = endpoint(id, t.x2, t.y2, t.endMask);
      if (a === b) continue;
      const old = cached.get(t);
      const reusable =
        old &&
        (!ordinary(t) ||
          (((a.includes(old[0]) && b.includes(old[old.length - 1])) ||
            (b.includes(old[0]) && a.includes(old[old.length - 1]))) &&
            old.every(
              (i, k) =>
                (!wireMap[i] || wireMap[i] === id) &&
                (!k || Math.abs(i - old[k - 1]) !== size || !viaMap[i % size] || viaMap[i % size] === id),
            )));
      if (round && !reusable && !deferred.has(t)) {
        lost.push(t);
        continue;
      }
      const path = reusable
        ? old
        : round && !ordinary(t)
          ? undefined
          : a.length >= b.length
            ? find(id, a, b, gx(t.x2), gy(t.y2))
            : find(id, b, a, gx(t.x1), gy(t.y1));
      if (!path) {
        lost.push(t);
        continue;
      }
      cached.set(t, path);
      const merged = a.concat(b, path);
      for (const [k, v] of islands) if (v === a || v === b) islands.set(k, merged);
      paths.push({ id, path, task: t });
      if (!round || ordinary(t)) stampPath(path, id, hw, vr);
      if (!round && paths.length % 32 === 0) progress?.('Jemné trasování', paths.length, round, () => render(paths));
    }
    progress?.(round ? 'Přeložení tras ' + round : 'Jemné trasování', paths.length, round, () => render(paths));
    if (paths.length > best.length) best = paths;
    if (!lost.length || !fixedWire || round === 17) break;
    const candidates: Route[] = [];
    const keep = new Set<Branch>();
    const displaced = new Set<Branch>();
    // Find low-conflict routes through dynamic copper; no fixed obstacle is negotiable.
    for (const t of lost) {
      if (!ordinary(t) || candidates.length >= 5) continue;
      const id = t.sigId;
      const a = endpoint(id, t.x1, t.y1, t.startMask),
        b = endpoint(id, t.x2, t.y2, t.endMask);
      const path =
        a.length >= b.length ? find(id, a, b, gx(t.x2), gy(t.y2), true) : find(id, b, a, gx(t.x1), gy(t.y1), true);
      if (!path) continue;
      candidates.push({ task: t, id, path });
      for (const i of path) if (wireMap[i] && wireMap[i] !== id) history[i] += 28;
    }
    if (!candidates.length && !round) break;
    wireMap.fill(0);
    viaMap.fill(0);
    const clear = (id: number, path: number[]) =>
      path.every(
        (i, k) =>
          (!wireMap[i] || wireMap[i] === id) &&
          (!k || Math.abs(i - path[k - 1]) !== size || !viaMap[i % size] || viaMap[i % size] === id),
      );
    for (const { id, path, task } of candidates) {
      if (!clear(id, path)) continue;
      stampPath(path, id, hw, vr);
      cached.set(task, path);
      keep.add(task);
    }
    for (const { id, path, task } of paths) if (ordinary(task) && !clear(id, path)) displaced.add(task);
    deferred.clear();
    ordered = [...paths.map((p) => p.task).filter((t) => !displaced.has(t)), ...keep];
    for (const t of lost) if (!keep.has(t)) deferred.add(t);
    for (const t of displaced) deferred.add(t);
    ordered.push(...deferred);
  }
  // Re-route complete trees with a higher via and turn cost. New attempts
  // are made against all other copper. Replace a tree only as a unit.
  const metric = (routes: Route[]) => {
    let vias = 0,
      mm = 0,
      turns = 0;
    for (const { path } of routes) {
      for (let j = 1; j < path.length; j++) {
        const d = Math.abs(path[j] - path[j - 1]);
        if (d === size) vias++;
        else mm += (d === 1 || d === cols ? 1 : Math.SQRT2) * step;
        if (j > 1 && path[j] - path[j - 1] !== path[j - 1] - path[j - 2]) turns++;
      }
    }
    return { vias, mm, turns };
  };
  if (optimize && best.length === tasks.length) {
    polishing = true;
    const hw = normal.width / 2,
      vr = normal.diameter / 2;
    const viaSnapshot = new Int32Array(size);
    for (let pass = 0; pass < 2; pass++) {
      init(hw, vr);
      for (const path of best) stampPath(path.path, path.id, hw, vr, true);
      const nets = [...new Set(best.filter((r) => ordinary(r.task)).map((p) => p.id))];
      for (const id of nets) {
        const paths = best.filter((p) => p.id === id);
        const before = metric(paths);
        if (!before.vias && before.turns < 6) continue;
        islands.clear();
        viaSnapshot.set(viaMap);
        const next: Route[] = [];
        for (const { task: t } of paths) {
          const a = endpoint(id, t.x1, t.y1, t.startMask),
            b = endpoint(id, t.x2, t.y2, t.endMask);
          const path = a.length >= b.length ? find(id, a, b, gx(t.x2), gy(t.y2)) : find(id, b, a, gx(t.x1), gy(t.y1));
          if (!path) break;
          const merged = a.concat(b, path);
          for (const [k, v] of islands) if (v === a || v === b) islands.set(k, merged);
          next.push({ id, path, task: t });
          for (let j = 1; j < path.length; j++)
            if (Math.abs(path[j] - path[j - 1]) === size) {
              const r = (2 * vr + clearance) / step;
              const local = path[j] % size;
              for (let y = -Math.ceil(r); y <= r; y++)
                for (let x = -Math.ceil(r); x <= r; x++) {
                  if (x * x + y * y < r * r && inGrid((local % cols) + x, Math.floor(local / cols) + y)) {
                    viaMap[local + y * cols + x] = -1;
                  }
                }
            }
        }
        viaMap.set(viaSnapshot);
        if (next.length !== paths.length) continue;
        const after = metric(next);
        if (
          after.vias <= before.vias &&
          after.mm + after.turns * 0.25 + after.vias * 5 < before.mm + before.turns * 0.25 + before.vias * 5
        ) {
          best = best.filter((r) => r.id !== id).concat(next);
          for (const path of next) stampPath(path.path, path.id, hw, vr, true);
        }
      }
      progress?.('Optimalizace tras ' + (pass + 1), best.length, iterations, () => render(best));
    }
  }
  return { signals: render(best), routed: best.length, iterations };

  function render(routes: Route[]) {
    const output = signals.map((s): EagleSignal => ({ ...s, wires: [], vias: [] }));
    let seq = 0;
    for (const { id, path } of routes) {
      const r = profiles[id - 1],
        s = output[id - 1];
      const x = (i: number) => Number(wx(i % cols).toFixed(4));
      const y = (i: number) => Number(wy(((i % size) / cols) | 0).toFixed(4));
      for (let i = 1; i < path.length;) {
        const start = path[i - 1],
          delta = path[i] - start;
        if (Math.abs(delta) === size) {
          s.vias.push({
            id: 'ar_channel_v_' + stamp + '_' + seq++,
            x: x(start),
            y: y(start),
            drill: r.drill,
            diameter: r.diameter,
            shape: viaShape,
            extent: '1-16',
          });
        } else {
          while (i + 1 < path.length && path[i + 1] - path[i] === delta) i++;
          s.wires.push({
            id: 'ar_channel_w_' + stamp + '_' + seq++,
            x1: x(start),
            y1: y(start),
            x2: x(path[i]),
            y2: y(path[i]),
            layer: start >= size ? 16 : 1,
            width: r.width,
          });
        }
        i++;
      }
    }
    return output;
  }
}
