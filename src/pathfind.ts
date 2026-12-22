// Търсене на път по суша (A*) върху мрежа от клетки 0,25° (~28 км).
// Цената на клетка зависи от височината: равнините са евтини, планините — много скъпи, водата — непроходима.
// Така пътищата криволичат по долините и заобикалят планините (през тях минават само ако няма друг начин).

const RES = 0.25; // градуса на клетка
const W = 360 / RES;
const H = 180 / RES;
const KM_PER_CELL = 40075 / 360 * RES; // по меридиана
const SEARCH_MARGIN = 12 / RES; // колко клетки извън правоъгълника между градовете може да търси

export type CostGrid = Float32Array; // 0 = непроходимо (вода)

/**
 * Цена на всяка клетка. isWater и elevationM се питат за центъра на клетката.
 *   < 800 м — 1, хълмове 800–1300 м — 2,5, планини > 1300 м — 14, лед — 8.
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

/** Най-близката проходима клетка (градовете на брега понякога падат в морска клетка). */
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

/** Двоична купчина по приоритет (за A*). */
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
 * Най-евтиният път по суша между две точки (или null, ако няма — напр. различни континенти).
 * Пътят е изгладен (Чайкин) и започва/свършва точно в двете точки.
 */
export function findPath(grid: CostGrid, from: [number, number], to: [number, number]): PathResult | null {
  const a0 = cellOf(from[0], from[1]);
  const b0 = cellOf(to[0], to[1]);
  if (Math.abs(a0.x - b0.x) > W / 2) return null; // през линията на смяна на датата — не строим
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
  const h = (x: number, y: number) => Math.hypot((x - b.x) * kmX(y), (y - b.y) * KM_PER_CELL); // долна граница (цена ≥ 1)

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
        if (c === 0) continue; // вода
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

  // от целта назад до началото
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

/** Изглаждане на начупена линия (Чайкин): всеки ъгъл се „отрязва“; краищата остават. */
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
