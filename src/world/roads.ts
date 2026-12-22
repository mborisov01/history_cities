// Road network that evolves with the eras.
//
// The network is built automatically from the cities of each era: a minimum spanning tree (so that the cities
// of a continent are connected) plus links to the nearest neighbours. Each road is found with A* over land
// (pathfind.ts) — it avoids mountains and water and winds through valleys.
// Each road is split into ~10 km segments; travelled ones turn green (like visited cities).

import * as THREE from "three";
import type { City } from "../data/cities";
import { latLonToVec } from "./geo";
import { findPath, type CostGrid, type PathResult } from "./pathfind";

const EARTH_RADIUS_KM = 6371;
const CHUNK_KM = 10; // segment length (for colouring what has been travelled)
const SNAP_MARGIN_KM = 3; // beyond the road edge — how much further still counts as being on it
const MAX_KM = 2500; // farthest neighbour we search a road to
const CANDIDATES = 5; // to how many nearest neighbours we search a road
const NEIGHBOR_MAX_KM = 900; // extra roads (outside the tree) — only to close neighbours
const NEIGHBORS = 2;
const MAX_DETOUR = 3; // extra road only if it is at most 3 times longer than the straight line

/** How roads look and how much they speed you up depending on the era (index into ERAS). */
export const ROAD_STYLES = [
  { upToEra: 2, name: "Керванна пътека", factor: 1.4, color: "#a37b4c", widthKm: 1.2 },
  { upToEra: 7, name: "Павиран път", factor: 1.7, color: "#8f8a82", widthKm: 1.6 },
  { upToEra: 8, name: "Пощенски път", factor: 1.8, color: "#7b6a58", widthKm: 1.6 },
  { upToEra: 9, name: "Шосе", factor: 2.0, color: "#4d443b", widthKm: 1.8 },
  { upToEra: 11, name: "Магистрала", factor: 2.3, color: "#2c2c30", widthKm: 2 },
];
export const roadStyle = (era: number) => ROAD_STYLES.find((s) => era <= s.upToEra) ?? ROAD_STYLES[ROAD_STYLES.length - 1];
const VISITED_COLOR = new THREE.Color("#4fb83f");

export type Road = {
  key: string; // "CityA~CityB" (alphabetical) — shared by all eras that have this road
  a: City;
  b: City;
  km: number;
  points: THREE.Vector3[]; // along the route, every ~10 km, on the unit sphere (chunks + 1)
  center: THREE.Vector3;
  radius: number; // angle from center to the farthest point (for quick rejection)
};

/** Resamples a polyline into points at equal distances (~CHUNK_KM). */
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

// The road between two cities doesn't depend on the era — cache it (the search is expensive).
const pathCache = new Map<string, PathResult | null>();
function pathBetween(grid: CostGrid, a: City, b: City) {
  const key = `${a.name}~${b.name}`;
  if (!pathCache.has(key)) pathCache.set(key, findPath(grid, [a.lat, a.lon], [b.lat, b.lon]));
  return pathCache.get(key)!;
}

/** The road network of one era. */
export function buildRoadNetwork(cities: City[], grid: CostGrid): Road[] {
  const sorted = [...cities].sort((x, y) => (x.name < y.name ? -1 : 1)); // a < b alphabetically
  const pos = sorted.map((c) => latLonToVec(c.lat, c.lon));
  const km = (i: number, j: number) => pos[i].angleTo(pos[j]) * EARTH_RADIUS_KM;

  // candidates: each city's nearest neighbours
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

  // Minimum spanning tree (Kruskal) by road cost — connects the cities of each continent.
  const parent = sorted.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const chosen = new Set<string>();
  for (const p of [...usable].sort((x, y) => x.path!.cost - y.path!.cost)) {
    if (find(p.i) === find(p.j)) continue;
    parent[find(p.i)] = find(p.j);
    chosen.add(`${p.i},${p.j}`);
  }
  // Extra roads to the nearest neighbours — the network is not just a tree.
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

/** Travelled segments: road → set of segment numbers. */
export type VisitedRoads = Map<string, Set<number>>;

/** Draws the roads of one era and tracks which segments have been travelled. */
export class RoadLayer {
  readonly group = new THREE.Group();
  private roads: Road[] = [];
  private mesh: THREE.Mesh | null = null;
  private colors: Float32Array | null = null;
  private chunkStart = new Map<string, number>(); // road → index of its first segment in the geometry
  private baseColor = new THREE.Color();
  private widthKm = 4;

  constructor(private visited: VisitedRoads) {}

  /** Swaps the network (when the era changes). */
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
    const lift = 1 + 0.015 / EARTH_RADIUS_KM; // 15 m above the surface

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
        polygonOffset: true, // above the terrain, without "floating"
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
   * The road under point p (or null). Segments close to p are marked as travelled;
   * returns true in `changed` if there is a newly travelled segment (so it gets saved).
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
