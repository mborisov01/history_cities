// Пътна мрежа, която се развива с епохите.
//
// Мрежата се строи автоматично от градовете на всяка епоха: минимално покриващо дърво (за да са свързани
// градовете на един континент) плюс връзки до най-близките съседи. Всеки път се търси с A* по суша
// (pathfind.ts) — заобикаля планините и водата и криволичи по долините.
// Всеки път е разделен на отсечки от ~10 км; изминатите стават зелени (както посетените градове).

import * as THREE from "three";
import type { City } from "./cities";
import { latLonToVec } from "./cityLayer";
import { findPath, type CostGrid, type PathResult } from "./pathfind";

const EARTH_RADIUS_KM = 6371;
const CHUNK_KM = 10; // дължина на отсечка (за оцветяване на изминатото)
const SNAP_MARGIN_KM = 8; // извън ръба на пътя — колко още се брои, че си на него
const MAX_KM = 2500; // най-далечен съсед, към когото се търси път
const CANDIDATES = 5; // към колко най-близки съседа търсим път
const NEIGHBOR_MAX_KM = 900; // допълнителни пътища (извън дървото) — само до близки съседи
const NEIGHBORS = 2;
const MAX_DETOUR = 3; // допълнителен път само ако не е над 3 пъти по-дълъг от правата линия

/** Как изглеждат пътищата и колко ускоряват според епохата (индекс в ERAS). */
export const ROAD_STYLES = [
  { upToEra: 2, name: "Керванна пътека", factor: 1.4, color: "#a37b4c", widthKm: 8 },
  { upToEra: 7, name: "Павиран път", factor: 1.7, color: "#8f8a82", widthKm: 10 },
  { upToEra: 8, name: "Пощенски път", factor: 1.8, color: "#7b6a58", widthKm: 10 },
  { upToEra: 9, name: "Шосе", factor: 2.0, color: "#4d443b", widthKm: 11 },
  { upToEra: 11, name: "Магистрала", factor: 2.3, color: "#2c2c30", widthKm: 12 },
];
export const roadStyle = (era: number) => ROAD_STYLES.find((s) => era <= s.upToEra) ?? ROAD_STYLES[ROAD_STYLES.length - 1];
const VISITED_COLOR = new THREE.Color("#4fb83f");

export type Road = {
  key: string; // "ГрадА~ГрадБ" (по азбучен ред) — общ за всички епохи, в които има такъв път
  a: City;
  b: City;
  km: number;
  points: THREE.Vector3[]; // по маршрута, през ~10 км, на единичната сфера (chunks + 1)
  center: THREE.Vector3;
  radius: number; // ъгъл от center до най-далечната точка (за бързо отхвърляне)
};

/** Пренарежда начупена линия в точки през равни разстояния (~CHUNK_KM). */
function resample(points: THREE.Vector3[]) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + points[i - 1].angleTo(points[i]));
  const total = lengths[lengths.length - 1];
  const n = Math.max(1, Math.round((total * EARTH_RADIUS_KM) / CHUNK_KM));
  const out: THREE.Vector3[] = [];
  let seg = 0;
  for (let k = 0; k <= n; k++) {
    const d = (k / n) * total;
    while (seg < points.length - 2 && lengths[seg + 1] < d) seg++;
    const span = lengths[seg + 1] - lengths[seg] || 1;
    const t = Math.min(1, Math.max(0, (d - lengths[seg]) / span));
    out.push(points[seg].clone().lerp(points[seg + 1], t).normalize());
  }
  return { points: out, km: total * EARTH_RADIUS_KM };
}

// Пътят между два града не зависи от епохата — пазим го (търсенето е скъпо).
const pathCache = new Map<string, PathResult | null>();
function pathBetween(grid: CostGrid, a: City, b: City) {
  const key = `${a.name}~${b.name}`;
  if (!pathCache.has(key)) pathCache.set(key, findPath(grid, [a.lat, a.lon], [b.lat, b.lon]));
  return pathCache.get(key)!;
}

/** Пътната мрежа на една епоха. */
export function buildRoadNetwork(cities: City[], grid: CostGrid): Road[] {
  const sorted = [...cities].sort((x, y) => (x.name < y.name ? -1 : 1)); // a < b по азбучен ред
  const pos = sorted.map((c) => latLonToVec(c.lat, c.lon));
  const km = (i: number, j: number) => pos[i].angleTo(pos[j]) * EARTH_RADIUS_KM;

  // кандидати: най-близките съседи на всеки град
  const pairs = new Map<string, { i: number; j: number; km: number; path: PathResult | null }>();
  for (let i = 0; i < sorted.length; i++) {
    const near = sorted
      .map((_, j) => ({ j, d: km(i, j) }))
      .filter((x) => x.j !== i && x.d <= MAX_KM)
      .sort((x, y) => x.d - y.d)
      .slice(0, CANDIDATES);
    for (const { j, d } of near) {
      const [a, b] = i < j ? [i, j] : [j, i];
      const k = `${a},${b}`;
      if (!pairs.has(k)) pairs.set(k, { i: a, j: b, km: d, path: pathBetween(grid, sorted[a], sorted[b]) });
    }
  }
  const usable = [...pairs.values()].filter((p) => p.path);

  // Минимално покриващо дърво (Крускал) по цената на пътя — свързва градовете на всеки континент.
  const parent = sorted.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const chosen = new Set<string>();
  for (const p of [...usable].sort((x, y) => x.path!.cost - y.path!.cost)) {
    if (find(p.i) === find(p.j)) continue;
    parent[find(p.i)] = find(p.j);
    chosen.add(`${p.i},${p.j}`);
  }
  // Допълнителни пътища до най-близките съседи — мрежата не е само дърво.
  for (let i = 0; i < sorted.length; i++) {
    usable
      .filter((p) => (p.i === i || p.j === i) && p.km <= NEIGHBOR_MAX_KM && p.path!.cost <= p.km * MAX_DETOUR)
      .sort((x, y) => x.km - y.km)
      .slice(0, NEIGHBORS)
      .forEach((p) => chosen.add(`${p.i},${p.j}`));
  }

  return [...chosen].map((k) => {
    const p = pairs.get(k)!;
    const route = resample(p.path!.points.map(([lat, lon]) => latLonToVec(lat, lon)));
    const center = route.points.reduce((acc, v) => acc.add(v), new THREE.Vector3()).normalize();
    const radius = Math.max(...route.points.map((v) => v.angleTo(center)));
    return { key: `${sorted[p.i].name}~${sorted[p.j].name}`, a: sorted[p.i], b: sorted[p.j], km: route.km, points: route.points, center, radius };
  });
}

/** Изминатите отсечки: път → набор от номера на отсечки. */
export type VisitedRoads = Map<string, Set<number>>;

/** Изобразява пътищата на една епоха и следи по кои отсечки е минато. */
export class RoadLayer {
  readonly group = new THREE.Group();
  private roads: Road[] = [];
  private mesh: THREE.Mesh | null = null;
  private colors: Float32Array | null = null;
  private chunkStart = new Map<string, number>(); // път → индекс на първата му отсечка в геометрията
  private baseColor = new THREE.Color();
  private widthKm = 4;

  constructor(private visited: VisitedRoads) {}

  /** Сменя мрежата (при смяна на епохата). */
  show(roads: Road[], era: number) {
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.geometry.dispose();
      (this.mesh.material as THREE.Material).dispose();
    }
    this.roads = roads;
    const style = roadStyle(era);
    this.baseColor.set(style.color);
    this.widthKm = style.widthKm;
    const half = this.widthKm / 2 / EARTH_RADIUS_KM;
    const lift = 1 + 0.015 / EARTH_RADIUS_KM; // 15 м над повърхността

    const chunkCount = roads.reduce((n, r) => n + r.points.length - 1, 0);
    const positions = new Float32Array(chunkCount * 4 * 3);
    this.colors = new Float32Array(chunkCount * 4 * 3);
    const indices = new Uint32Array(chunkCount * 6);
    const side = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const mid = new THREE.Vector3();
    let c = 0;
    this.chunkStart.clear();
    for (const road of roads) {
      this.chunkStart.set(road.key, c);
      for (let k = 0; k < road.points.length - 1; k++, c++) {
        const p = road.points[k];
        const q = road.points[k + 1];
        mid.addVectors(p, q).normalize();
        dir.subVectors(q, p);
        side.crossVectors(mid, dir).normalize().multiplyScalar(half);
        const corners = [
          p.clone().add(side),
          p.clone().sub(side),
          q.clone().sub(side),
          q.clone().add(side),
        ];
        corners.forEach((v, n) => positions.set(v.normalize().multiplyScalar(lift).toArray(), (c * 4 + n) * 3));
        indices.set([c * 4, c * 4 + 1, c * 4 + 2, c * 4, c * 4 + 2, c * 4 + 3], c * 6);
        this.paintChunk(c, this.visited.get(road.key)?.has(k) ?? false);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(this.colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        polygonOffset: true, // над терена, без да "плава"
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    this.group.add(this.mesh);
  }

  private paintChunk(c: number, visited: boolean) {
    const col = visited ? VISITED_COLOR : this.baseColor;
    for (let n = 0; n < 4; n++) this.colors!.set([col.r, col.g, col.b], (c * 4 + n) * 3);
  }

  /**
   * Пътят под точката p (или null). Отсечките, близо до p, се отбелязват като изминати;
   * връща true в `changed`, ако има нова изминала отсечка (за запазване).
   */
  roadAt(p: THREE.Vector3): { road: Road; changed: boolean } | null {
    const snap = (this.widthKm / 2 + SNAP_MARGIN_KM) / EARTH_RADIUS_KM;
    let found: Road | null = null;
    let changed = false;
    const seg = new THREE.Line3();
    const closest = new THREE.Vector3();
    for (const road of this.roads) {
      if (p.angleTo(road.center) > road.radius + snap * 2) continue;
      for (let k = 0; k < road.points.length - 1; k++) {
        seg.set(road.points[k], road.points[k + 1]);
        seg.closestPointToPoint(p, true, closest);
        if (closest.distanceTo(p) > snap) continue;
        found = road;
        let set = this.visited.get(road.key);
        if (!set) this.visited.set(road.key, (set = new Set()));
        if (!set.has(k)) {
          set.add(k);
          changed = true;
          this.paintChunk(this.chunkStart.get(road.key)! + k, true);
        }
      }
    }
    if (changed && this.mesh) (this.mesh.geometry.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
    return found ? { road: found, changed } : null;
  }
}
