// Пътна мрежа, която се развива с епохите.
//
// Мрежата се строи автоматично от градовете на всяка епоха: минимално покриващо дърво (за да са свързани
// градовете на един континент) плюс връзки до най-близките съседи. Път има само ако минава по суша.
// Всеки път е разделен на отсечки от ~10 км; изминатите стават зелени (както посетените градове).

import * as THREE from "three";
import type { City } from "./cities";
import { latLonToVec } from "./cityLayer";

const EARTH_RADIUS_KM = 6371;
const CHUNK_KM = 10; // дължина на отсечка (за оцветяване на изминатото)
const SAMPLE_KM = 15; // стъпка при проверка дали пътят е по суша
const SNAP_KM = 7; // на какво разстояние от пътя се брои, че си на него
const MST_MAX_KM = 2500; // най-дълъг път в дървото
const NEIGHBOR_MAX_KM = 900; // най-дълъг допълнителен път до съсед
const NEIGHBORS = 2;

/** Как изглеждат пътищата и колко ускоряват според епохата (индекс в ERAS). */
export const ROAD_STYLES = [
  { upToEra: 2, name: "Керванна пътека", factor: 1.4, color: "#a37b4c", widthKm: 3 },
  { upToEra: 7, name: "Павиран път", factor: 1.7, color: "#8f8a82", widthKm: 4 },
  { upToEra: 8, name: "Пощенски път", factor: 1.8, color: "#7b6a58", widthKm: 4 },
  { upToEra: 9, name: "Шосе", factor: 2.0, color: "#4d443b", widthKm: 4.5 },
  { upToEra: 11, name: "Магистрала", factor: 2.3, color: "#2c2c30", widthKm: 5 },
];
export const roadStyle = (era: number) => ROAD_STYLES.find((s) => era <= s.upToEra) ?? ROAD_STYLES[ROAD_STYLES.length - 1];
const VISITED_COLOR = new THREE.Color("#4fb83f");

export type Road = {
  key: string; // "ГрадА|ГрадБ" (по азбучен ред) — общ за всички епохи, в които има такъв път
  a: City;
  b: City;
  km: number;
  points: THREE.Vector3[]; // точки по големия кръг, на единичната сфера (chunks + 1)
  center: THREE.Vector3;
  halfAngle: number; // половината дължина в радиани (за бързо отхвърляне)
};

function greatCircle(a: THREE.Vector3, b: THREE.Vector3, steps: number) {
  const pts: THREE.Vector3[] = [];
  const angle = a.angleTo(b);
  const s = Math.sin(angle);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (s < 1e-9) pts.push(a.clone());
    else pts.push(a.clone().multiplyScalar(Math.sin((1 - t) * angle) / s).addScaledVector(b, Math.sin(t * angle) / s));
  }
  return pts;
}

/** Пътят върви ли по суша? Позволява само кратки участъци вода (проливи, реки). */
function overLand(a: THREE.Vector3, b: THREE.Vector3, km: number, isWater: (p: THREE.Vector3) => boolean) {
  const steps = Math.max(2, Math.ceil(km / SAMPLE_KM));
  let run = 0;
  for (const p of greatCircle(a, b, steps)) {
    run = isWater(p) ? run + 1 : 0;
    if (run > 2) return false; // над ~30 км вода
  }
  return true;
}

/** Пътната мрежа на една епоха. */
export function buildRoadNetwork(cities: City[], isWater: (p: THREE.Vector3) => boolean): Road[] {
  const pos = cities.map((c) => latLonToVec(c.lat, c.lon));
  const pairs: { i: number; j: number; km: number }[] = [];
  for (let i = 0; i < cities.length; i++) {
    for (let j = i + 1; j < cities.length; j++) {
      const km = pos[i].angleTo(pos[j]) * EARTH_RADIUS_KM;
      if (km <= MST_MAX_KM) pairs.push({ i, j, km });
    }
  }
  pairs.sort((x, y) => x.km - y.km);
  const land = new Map<string, boolean>();
  const isLandPair = (i: number, j: number, km: number) => {
    const k = `${i},${j}`;
    if (!land.has(k)) land.set(k, overLand(pos[i], pos[j], km, isWater));
    return land.get(k)!;
  };

  // Минимално покриващо дърво (Крускал) — свързва градовете на всеки континент.
  const parent = cities.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const chosen = new Set<string>();
  for (const { i, j, km } of pairs) {
    if (find(i) === find(j) || !isLandPair(i, j, km)) continue;
    parent[find(i)] = find(j);
    chosen.add(`${i},${j}`);
  }
  // Допълнителни пътища до най-близките съседи — мрежата не е само дърво.
  for (let i = 0; i < cities.length; i++) {
    const near = pairs.filter((p) => (p.i === i || p.j === i) && p.km <= NEIGHBOR_MAX_KM).slice(0, NEIGHBORS);
    for (const p of near) if (isLandPair(p.i, p.j, p.km)) chosen.add(`${p.i},${p.j}`);
  }

  return [...chosen].map((k) => {
    const [i, j] = k.split(",").map(Number);
    const [a, b] = cities[i].name < cities[j].name ? [i, j] : [j, i];
    const km = pos[a].angleTo(pos[b]) * EARTH_RADIUS_KM;
    const points = greatCircle(pos[a], pos[b], Math.max(1, Math.round(km / CHUNK_KM)));
    return {
      key: `${cities[a].name}|${cities[b].name}`,
      a: cities[a],
      b: cities[b],
      km,
      points,
      center: pos[a].clone().add(pos[b]).normalize(),
      halfAngle: pos[a].angleTo(pos[b]) / 2,
    };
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
    const snap = SNAP_KM / EARTH_RADIUS_KM;
    let found: Road | null = null;
    let changed = false;
    const seg = new THREE.Line3();
    const closest = new THREE.Vector3();
    for (const road of this.roads) {
      if (p.angleTo(road.center) > road.halfAngle + snap * 2) continue;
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
