// Turn-based travel: a route over land is planned with A* (world/pathfind.ts) and walked day by day.
// The route is resampled to ~1 km and every sample carries its "effort" — how many days it takes to get there,
// given the vehicle and the terrain. One travel day covers one unit of effort (less when hungry or thirsty).

import * as THREE from "three";
import { findPath, type CostGrid } from "../world/pathfind";
import { latLonToVec } from "../world/geo";
import type { TransportKind } from "./progress";

const EARTH_RADIUS_KM = 6371;
const SAMPLE_KM = 1;
const RIVER_EVERY = 4; // the river check is slower — every few samples

/** Km per day of travel on easy ground. */
export const DAY_KM: Record<TransportKind, number> = {
  foot: 30,
  camel: 45,
  horse: 60,
  train: 400,
  car: 500,
  plane: 4000,
  boat: 60,
  galley: 90,
  caravel: 150,
  steamship: 350,
};

export type Route = {
  points: THREE.Vector3[];
  /** Cumulative days of effort at every point (0 at the start). */
  effort: number[];
  desert: boolean[];
  river: boolean[];
  km: number;
};

export type RouteEstimate = { days: number; food: number; water: number };

export type RouteEnv = {
  /** Terrain speed multiplier at a point (1 = easy ground). */
  factor: (p: THREE.Vector3) => number;
  isDesert: (p: THREE.Vector3) => boolean;
  byRiver: (p: THREE.Vector3) => boolean;
};

const toLatLon = (v: THREE.Vector3): [number, number] => [
  THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(v.y, -1, 1))),
  THREE.MathUtils.radToDeg(Math.atan2(v.x, v.z)),
];

/** The land route between two points, or null if there is none (water in between, another continent). */
export function planRoute(grid: CostGrid, from: THREE.Vector3, to: THREE.Vector3, kind: TransportKind, env: RouteEnv): Route | null {
  const path = findPath(grid, toLatLon(from), toLatLon(to));
  if (!path) return null;
  const coarse = path.points.map(([lat, lon]) => latLonToVec(lat, lon));
  coarse[0] = from.clone();
  coarse[coarse.length - 1] = to.clone();

  // resample to ~1 km
  const points: THREE.Vector3[] = [coarse[0].clone()];
  for (let i = 1; i < coarse.length; i++) {
    const a = coarse[i - 1];
    const b = coarse[i];
    const n = Math.max(1, Math.ceil((a.angleTo(b) * EARTH_RADIUS_KM) / SAMPLE_KM));
    for (let k = 1; k <= n; k++) points.push(a.clone().lerp(b, k / n).normalize());
  }

  const dayKm = DAY_KM[kind];
  const effort = [0];
  const desert: boolean[] = [];
  const river: boolean[] = [];
  let km = 0;
  let nearRiver = false;
  points.forEach((p, i) => {
    desert.push(env.isDesert(p));
    if (i % RIVER_EVERY === 0) nearRiver = env.byRiver(p);
    river.push(nearRiver);
    if (i === 0) return;
    const seg = p.angleTo(points[i - 1]) * EARTH_RADIUS_KM;
    km += seg;
    effort.push(effort[i - 1] + seg / (dayKm * env.factor(p)));
  });
  return { points, effort, desert, river, km };
}

/** Index of the last point at or before a given effort. */
export function indexAt(route: Route, effort: number) {
  let lo = 0;
  let hi = route.effort.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (route.effort[mid] <= effort) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The position (and direction of travel) at a given effort. */
export function pointAt(route: Route, effort: number, outPos: THREE.Vector3, outDir: THREE.Vector3) {
  const last = route.points.length - 1;
  const i = Math.min(indexAt(route, effort), last - 1);
  const a = route.points[i];
  const b = route.points[Math.min(i + 1, last)];
  const span = route.effort[i + 1] - route.effort[i];
  const t = span > 0 ? THREE.MathUtils.clamp((effort - route.effort[i]) / span, 0, 1) : 1;
  outPos.copy(a).lerp(b, t).normalize();
  outDir.copy(b).sub(a);
  outDir.addScaledVector(outPos, -outDir.dot(outPos));
  if (outDir.lengthSq() > 1e-16) outDir.normalize();
  return outPos;
}

/** Is a day spent between two efforts a desert day (most of it in the desert, no river to drink from)? */
export function dayInDesert(route: Route, fromEffort: number, toEffort: number) {
  const a = indexAt(route, fromEffort);
  const b = Math.max(a, indexAt(route, toEffort));
  let sand = 0;
  for (let i = a; i <= b; i++) {
    if (route.river[i]) return false;
    if (route.desert[i]) sand++;
  }
  return sand * 2 > b - a + 1;
}

/** Days, food and water the journey will take (with full supplies). */
export function estimate(route: Route): RouteEstimate {
  const total = route.effort[route.effort.length - 1];
  const days = Math.max(1, Math.ceil(total - 0.05));
  let water = 0;
  for (let d = 0; d < days; d++) if (dayInDesert(route, d, Math.min(total, d + 1))) water++;
  return { days, food: days, water };
}
