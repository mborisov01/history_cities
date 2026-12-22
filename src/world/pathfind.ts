// Land pathfinding (A*) on a grid of 0.25° cells (~28 km).
// A cell's cost depends on its elevation: plains are cheap, mountains very expensive, water impassable.
// So roads wind through valleys and go around mountains (crossing them only if there is no other way).

const RES = 0.25; // degrees per cell
const W = 360 / RES;
const H = 180 / RES;
const KM_PER_CELL = 40075 / 360 * RES; // along the meridian
const SEARCH_MARGIN = 12 / RES; // how many cells outside the rectangle between the cities the search may use

export type CostGrid = Float32Array; // 0 = impassable (water)

/**
 * Cost of every cell. isWater and elevationM are queried at the cell centre.
 *   < 800 m — 1, hills 800–1300 m — 2.5, mountains > 1300 m — 14, ice — 8.
 */
export function buildCostGrid(isWater: (lat: number, lon: number) => boolean, elevationM: (lat: number, lon: number) => number, isIce: (lat: number, lon: number) => boolean): CostGrid {
  const grid = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const lat = 90 - (y + 0.5) * RES;
    for (let x = 0; x < W; x++) {
      const lon = -180 + (x + 0.5) * RES;
      if (isWater(lat, lon)) continue;
      const e = elevationM(lat, lon);
      grid[y * W + x] = isIce(lat, lon) ? 8 : e > 1300 ? 14 : e > 800 ? 2.5 : 1;
    }
  }
  return grid;
}

const cellOf = (lat: number, lon: number) => {
  const x = Math.min(W - 1, Math.max(0, Math.floor((lon + 180) / RES)));
  const y = Math.min(H - 1, Math.max(0, Math.floor((90 - lat) / RES)));
  return { x, y };
};

/** Nearest passable cell (coastal cities sometimes fall into a sea cell). */
function nearestLand(grid: CostGrid, x: number, y: number) {
  for (let r = 0; r <= 3; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < W && ny >= 0 && ny < H && grid[ny * W + nx] > 0) return { x: nx, y: ny };
      }
    }
  }
  return null;
}

/** Binary priority heap (for A*). */
class Heap {
  private items: number[] = [];
  private prio: number[] = [];
  get size() {
    return this.items.length;
  }
  push(item: number, p: number) {
    const a = this.items;
    const q = this.prio;
    a.push(item);
    q.push(p);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (q[parent] <= q[i]) break;
      [a[i], a[parent]] = [a[parent], a[i]];
      [q[i], q[parent]] = [q[parent], q[i]];
      i = parent;
    }
  }
  pop() {
    const a = this.items;
    const q = this.prio;
    const top = a[0];
    const lastItem = a.pop()!;
    const lastPrio = q.pop()!;
    if (a.length) {
      a[0] = lastItem;
      q[0] = lastPrio;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && q[l] < q[m]) m = l;
        if (r < a.length && q[r] < q[m]) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        [q[i], q[m]] = [q[m], q[i]];
        i = m;
      }
    }
    return top;
  }
}

export type PathResult = { points: [number, number][]; cost: number }; // [lat, lon]

/**
 * The cheapest land path between two points (or null if there is none — e.g. different continents).
 * The path is smoothed (Chaikin) and starts/ends exactly at the two points.
 */
export function findPath(grid: CostGrid, from: [number, number], to: [number, number]): PathResult | null {
  const a0 = cellOf(from[0], from[1]);
  const b0 = cellOf(to[0], to[1]);
  if (Math.abs(a0.x - b0.x) > W / 2) return null; // across the date line — we don't build those
  const a = nearestLand(grid, a0.x, a0.y);
  const b = nearestLand(grid, b0.x, b0.y);
  if (!a || !b) return null;

  const minX = Math.max(0, Math.min(a.x, b.x) - SEARCH_MARGIN);
  const maxX = Math.min(W - 1, Math.max(a.x, b.x) + SEARCH_MARGIN);
  const minY = Math.max(0, Math.min(a.y, b.y) - SEARCH_MARGIN);
  const maxY = Math.min(H - 1, Math.max(a.y, b.y) + SEARCH_MARGIN);
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const local = (x: number, y: number) => (y - minY) * bw + (x - minX);
  const g = new Float64Array(bw * bh).fill(Infinity);
  const came = new Int32Array(bw * bh).fill(-1);
  const closed = new Uint8Array(bw * bh);
  const kmX = (y: number) => KM_PER_CELL * Math.max(0.05, Math.cos(((90 - (y + 0.5) * RES) * Math.PI) / 180));
  const h = (x: number, y: number) => Math.hypot((x - b.x) * kmX(y), (y - b.y) * KM_PER_CELL); // lower bound (cost ≥ 1)

  const heap = new Heap();
  g[local(a.x, a.y)] = 0;
  heap.push(local(a.x, a.y), h(a.x, a.y));
  const target = local(b.x, b.y);
  while (heap.size) {
    const cur = heap.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === target) break;
    const cx = (cur % bw) + minX;
    const cy = Math.floor(cur / bw) + minY;
    const here = grid[cy * W + cx];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
        const c = grid[ny * W + nx];
        if (c === 0) continue; // water
        const n = local(nx, ny);
        if (closed[n]) continue;
        const stepKm = Math.hypot(dx * kmX(cy), dy * KM_PER_CELL);
        const cost = g[cur] + stepKm * (here + c) * 0.5;
        if (cost < g[n]) {
          g[n] = cost;
          came[n] = cur;
          heap.push(n, cost + h(nx, ny));
        }
      }
    }
  }
  if (!closed[target]) return null;

  // from the target back to the start
  const cells: [number, number][] = [];
  for (let n = target; n !== -1; n = came[n]) {
    const x = (n % bw) + minX;
    const y = Math.floor(n / bw) + minY;
    cells.push([90 - (y + 0.5) * RES, -180 + (x + 0.5) * RES]);
  }
  cells.reverse();
  cells[0] = [from[0], from[1]];
  cells[cells.length - 1] = [to[0], to[1]];
  return { points: chaikin(chaikin(cells)), cost: g[target] };
}

/** Smoothing a polyline (Chaikin): every corner is "cut"; the ends stay. */
function chaikin(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const out: [number, number][] = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const [la, lo] = pts[i];
    const [lb, lob] = pts[i + 1];
    out.push([la * 0.75 + lb * 0.25, lo * 0.75 + lob * 0.25], [la * 0.25 + lb * 0.75, lo * 0.25 + lob * 0.75]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}
