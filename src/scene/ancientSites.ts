// 3D cities and monuments of the Early Bronze Age (3000–2500 BC) in Mesopotamia and Egypt.
//
// Every site is one merged mesh (vertex colours, flat shading) built procedurally from boxes, frustums and pyramids,
// with a deterministic random generator — the same city every time.
// Scale: the traveller is 0.6 km tall, so the buildings are ~10× their real size (a stylised, "bigger than life" world).
// Local coordinates of a site: X east, Y north, Z up, in km.
//
// Styles:
//  - Sumer / Elam: mud-brick, a round-ish wall with towers and gates, dense flat-roofed houses, a ziggurat in a temple
//    precinct (the White Temple on top), palm gardens.
//  - Egypt: white walls (Memphis was called "White Walls"), temple with pylons and obelisks, mud-brick houses,
//    mastaba tombs; the pyramids of Giza with the Sphinx, Djoser's step pyramid at Saqqara.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { latLonToVec } from "../world/geo";
import { labelSprite } from "./cityLayer";
import { rng, type PalmLayer } from "./palms";

const EARTH_RADIUS_KM = 6371;
const SINK = 0.15; // buildings go this deep — the sphere's facets are slightly below the true surface
const MAX_ALTITUDE_KM = 450;

const C = {
  mud: ["#b08d62", "#a7845a", "#bb9769", "#9d7b53", "#c4a274"],
  wall: "#a07c52",
  tower: "#94714a",
  zig: ["#9c7650", "#a8835a", "#b38e62"],
  shrine: "#ece6d6",
  white: "#ebe4d2",
  limestone: "#e4d6b6",
  sandstone: "#d8c49c",
  granite: "#a5654f",
  gold: "#e0b84a",
  sphinx: "#cdb07f",
  egyptMud: ["#b99a70", "#a98b63", "#c2a47a", "#b08f66"],
};

/** Collects coloured primitives in local km coordinates and merges them into one geometry. */
class Builder {
  parts: THREE.BufferGeometry[] = [];

  private push(g: THREE.BufferGeometry, color: string) {
    const c = new THREE.Color(color);
    const n = g.getAttribute("position").count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    g.deleteAttribute("uv");
    this.parts.push(g.index ? g.toNonIndexed() : g);
  }

  /** Box: centre (x, y), size w (along X) × d (along Y), from z0 up to z0 + h, turned by `angle` around Z. */
  box(x: number, y: number, w: number, d: number, h: number, color: string, angle = 0, z0 = 0) {
    const bottom = z0 > 0 ? z0 : -SINK;
    const g = new THREE.BoxGeometry(w, d, z0 + h - bottom);
    g.translate(0, 0, (z0 + h + bottom) / 2);
    g.rotateZ(angle);
    g.translate(x, y, 0);
    this.push(g, color);
  }

  /** Frustum with a rectangular base w × d, top scaled by `top` (0 = pyramid). */
  frustum(x: number, y: number, w: number, d: number, h: number, top: number, color: string, angle = 0, z0 = 0) {
    const bottom = z0 > 0 ? z0 : -SINK;
    const extra = z0 > 0 ? 0 : SINK; // sunk part, keeping the slope
    const total = h + extra;
    const topR = Math.SQRT2 * top;
    const g = new THREE.CylinderGeometry(topR, Math.SQRT2 * (1 + (extra / h) * (1 - top)), total, 4, 1);
    g.rotateY(Math.PI / 4); // sides along the axes
    g.rotateX(Math.PI / 2); // axis along Z
    g.scale(w / 2, d / 2, 1);
    g.translate(0, 0, bottom + total / 2);
    g.rotateZ(angle);
    g.translate(x, y, 0);
    this.push(g, color);
  }

  pyramid(x: number, y: number, base: number, h: number, color: string, z0 = 0) {
    this.frustum(x, y, base, base, h, 0, color, 0, z0);
  }

  build() {
    return mergeGeometries(this.parts)!;
  }
}

type Grove = { x: number; y: number; r: number; n: number };

// ---------- Sumer / Elam ----------

function sumerianCity(b: Builder, rand: () => number, radius: number, zig: [number, number], groves: Grove[]) {
  const phase = rand() * 6.28;
  const wallR = (a: number) => radius * (1 + 0.07 * Math.sin(3 * a + phase) + 0.04 * Math.sin(5 * a + phase * 2));
  // the wall, with towers and four gates
  const gates = [0.3, 1.9, 3.4, 4.9].map((g) => g + phase * 0.1);
  const n = Math.round((2 * Math.PI * radius) / 0.34);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const nearGate = gates.some((g) => Math.abs(Math.atan2(Math.sin(a - g), Math.cos(a - g))) * radius < 0.22);
    const r = wallR(a);
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    const next = ((i + 1) / n) * Math.PI * 2;
    const len = Math.hypot(Math.cos(next) * wallR(next) - x, Math.sin(next) * wallR(next) - y) + 0.04;
    if (nearGate) {
      continue;
    }
    b.box(x, y, 0.14, len, 0.3, C.wall, a);
    if (i % 4 === 0) b.box(x, y, 0.28, 0.28, 0.44, C.tower, a);
  }
  // gate towers
  for (const g of gates) {
    for (const s of [-1, 1]) {
      const a = g + (s * 0.26) / radius;
      b.box(Math.cos(a) * wallR(a), Math.sin(a) * wallR(a), 0.32, 0.32, 0.52, C.tower, a);
    }
  }

  // temple precinct with the ziggurat
  const [zx, zy] = zig;
  const za = rand() * 0.4 - 0.2;
  const rot = (x: number, y: number): [number, number] => [zx + x * Math.cos(za) - y * Math.sin(za), zy + x * Math.sin(za) + y * Math.cos(za)];
  for (const [x, y, w, d] of [[0, 1.05, 2.5, 0.1], [0, -1.05, 2.5, 0.1], [1.25, 0, 0.1, 2.2], [-1.25, 0, 0.1, 2.2]]) {
    b.box(...rot(x, y), w, d, 0.16, C.wall, za);
  }
  const tiers: [number, number, number][] = [[1.4, 1.05, 0.3], [1.0, 0.72, 0.26], [0.62, 0.44, 0.22]];
  let z = 0;
  tiers.forEach(([w, d, h], k) => {
    b.frustum(...rot(0, 0.12 * k), w, d, h, 0.92, C.zig[k], za, z);
    z += h;
  });
  b.box(...rot(0, 0.3), 0.34, 0.24, 0.18, C.shrine, za, z); // the White Temple on top
  // the great stairway up the front (south side) — steps
  for (let k = 0; k < 6; k++) {
    b.box(...rot(0, -0.52 - 0.12 * (5 - k)), 0.2, 0.13, 0.3 * ((k + 1) / 6), C.zig[1], za);
  }
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) b.box(...rot(s * (0.45 + 0.1 * (3 - k)), -0.53), 0.11, 0.1, 0.3 * ((k + 1) / 4), C.zig[2], za);

  // houses: dense, along a few streets, not inside the temple precinct
  const streetA = rand() * Math.PI;
  const count = Math.round(radius * radius * 11);
  for (let i = 0, placed = 0; i < count * 4 && placed < count; i++) {
    const a = rand() * Math.PI * 2;
    const rr = Math.sqrt(rand()) * radius * 0.9;
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (rr > wallR(a) - 0.3) continue;
    if (Math.abs(x - zx) < 1.45 && Math.abs(y - zy) < 1.25) continue;
    // two main streets crossing the city
    const u = x * Math.cos(streetA) + y * Math.sin(streetA);
    const v = -x * Math.sin(streetA) + y * Math.cos(streetA);
    if (Math.abs(u) < 0.12 || Math.abs(v) < 0.12) continue;
    // gardens: leave holes for palm groves
    if (groves.some((g) => Math.hypot(x - g.x, y - g.y) < g.r)) continue;
    const w = 0.12 + rand() * 0.2;
    const d = 0.12 + rand() * 0.2;
    b.box(x, y, w, d, 0.09 + rand() * 0.13, C.mud[Math.floor(rand() * C.mud.length)], streetA + (rand() - 0.5) * 0.15);
    placed++;
  }
}

// ---------- Egypt ----------

/** Pylon temple facing `angle` (the gate side towards −Y before turning), centred at (x, y). */
function egyptianTemple(b: Builder, x: number, y: number, angle: number, scale = 1) {
  const s = scale;
  const at = (lx: number, ly: number): [number, number] => [x + (lx * Math.cos(angle) - ly * Math.sin(angle)) * s, y + (lx * Math.sin(angle) + ly * Math.cos(angle)) * s];
  // enclosure
  for (const [lx, ly, w, d] of [[0, 0.75, 1.3, 0.07], [0, -0.75, 1.3, 0.07], [0.65, 0, 0.07, 1.5], [-0.65, 0, 0.07, 1.5]]) {
    if (ly === -0.75) {
      b.box(...at(-0.42, ly), 0.46 * s, d * s, 0.16 * s, C.white, angle);
      b.box(...at(0.42, ly), 0.46 * s, d * s, 0.16 * s, C.white, angle);
    } else b.box(...at(lx, ly), w * s, d * s, 0.16 * s, C.white, angle);
  }
  // pylon: two sloping towers with the gate between
  for (const side of [-1, 1]) b.frustum(...at(side * 0.2, -0.35), 0.3 * s, 0.13 * s, 0.42 * s, 0.75, C.sandstone, angle);
  b.box(...at(0, -0.35), 0.1 * s, 0.1 * s, 0.3 * s, C.sandstone, angle);
  // court with columns
  for (const side of [-1, 1]) for (let k = 0; k < 5; k++) b.box(...at(side * 0.22, -0.2 + k * 0.08), 0.035 * s, 0.035 * s, 0.17 * s, C.limestone, angle);
  // hypostyle hall and sanctuary
  b.box(...at(0, 0.3), 0.55 * s, 0.3 * s, 0.22 * s, C.limestone, angle);
  b.box(...at(0, 0.55), 0.3 * s, 0.18 * s, 0.18 * s, C.sandstone, angle);
  // two obelisks before the pylon, gold-tipped
  for (const side of [-1, 1]) {
    const [ox, oy] = at(side * 0.1, -0.55);
    b.frustum(ox, oy, 0.045 * s, 0.045 * s, 0.42 * s, 0.6, C.granite, angle);
    b.frustum(ox, oy, 0.028 * s, 0.028 * s, 0.035 * s, 0, C.gold, angle, 0.42 * s);
  }
  // avenue of sphinxes
  for (let k = 1; k <= 6; k++) for (const side of [-1, 1]) b.box(...at(side * 0.11, -0.6 - k * 0.09), 0.04 * s, 0.07 * s, 0.035 * s, C.sphinx, angle);
}

function egyptianCity(b: Builder, rand: () => number, halfW: number, halfH: number, groves: Grove[], white: boolean) {
  const wallC = white ? C.white : C.wall;
  // rectangular wall with bastions and a gate in the middle of each side
  const step = 0.3;
  for (const [ax, ay, len, horizontal] of [[0, halfH, halfW, true], [0, -halfH, halfW, true], [halfW, 0, halfH, false], [-halfW, 0, halfH, false]] as const) {
    for (let t = -len; t < len; t += step) {
      const mid = t + step / 2;
      if (Math.abs(mid) < 0.2) continue; // gate
      const x = horizontal ? ax + mid : ax;
      const y = horizontal ? ay : ay + mid;
      b.box(x, y, horizontal ? step + 0.02 : 0.15, horizontal ? 0.15 : step + 0.02, 0.32, wallC);
      if (Math.round(mid / step) % 3 === 0) b.box(x, y, 0.24, 0.24, 0.4, wallC);
    }
  }
  // temple of Ptah in the middle, facing east (the river)
  egyptianTemple(b, 0, 0, Math.PI / 2, 1.1);
  // a palace
  b.box(-halfW * 0.5, halfH * 0.45, 0.6, 0.45, 0.2, C.limestone);
  b.box(-halfW * 0.5, halfH * 0.45, 0.3, 0.2, 0.3, C.sandstone);
  // houses in a loose grid
  const count = Math.round(halfW * halfH * 22);
  for (let i = 0, placed = 0; i < count * 4 && placed < count; i++) {
    const x = (rand() * 2 - 1) * (halfW - 0.3);
    const y = (rand() * 2 - 1) * (halfH - 0.3);
    if (Math.abs(x) < 1.0 && Math.abs(y) < 0.9) continue; // temple
    if (Math.abs(x + halfW * 0.5) < 0.45 && Math.abs(y - halfH * 0.45) < 0.35) continue; // palace
    if (Math.abs(x) < 0.12 || Math.abs(y) < 0.12) continue; // streets to the gates
    if (groves.some((g) => Math.hypot(x - g.x, y - g.y) < g.r)) continue;
    const gx = Math.round(x / 0.32) * 0.32 + (rand() - 0.5) * 0.06;
    const gy = Math.round(y / 0.32) * 0.32 + (rand() - 0.5) * 0.06;
    b.box(gx, gy, 0.16 + rand() * 0.12, 0.16 + rand() * 0.12, 0.08 + rand() * 0.14, C.egyptMud[Math.floor(rand() * C.egyptMud.length)]);
    placed++;
  }
}

function mastabas(b: Builder, rand: () => number, x0: number, y0: number, cols: number, rows: number, color = C.limestone) {
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      if (rand() < 0.15) continue;
      b.frustum(x0 + i * 0.3, y0 + j * 0.42, 0.18, 0.32, 0.07 + rand() * 0.03, 0.82, color);
    }
  }
}

function giza(b: Builder, rand: () => number) {
  // the three pyramids (~10× real size), sides facing the cardinal directions
  b.pyramid(0, 0, 2.3, 1.46, C.limestone); // Khufu
  b.frustum(0, 0, 0.06, 0.06, 0.02, 0, C.gold, 0, 1.44); // gilded capstone
  b.pyramid(-3.3, -3.45, 2.15, 1.43, C.limestone, 0.05); // Khafre, on higher ground
  b.box(-3.3, -3.45, 2.3, 2.3, 0.05, C.sandstone); // its rock platform
  b.frustum(-3.3, -3.45, 0.62, 0.62, 0.38, 0, "#f1ead8", 0, 1.06); // remains of the casing near the top
  b.pyramid(-5.9, -7.45, 1.05, 0.65, C.sandstone); // Menkaure
  // queens' pyramids east of Khufu and south of Menkaure
  for (const y of [0.5, -0.05, -0.6]) b.pyramid(1.75, y, 0.45, 0.29, C.sandstone);
  for (const x of [-6.9, -5.9, -4.9]) b.pyramid(x, -8.6, 0.42, 0.26, C.sandstone);
  // mastaba fields west and east of Khufu
  mastabas(b, rand, -3.4, -0.9, 6, 5);
  mastabas(b, rand, 2.3, -1.3, 4, 6);
  // causeways and valley temples
  b.box(-0.5, -6.5, 0.12, 4.5, 0.05, C.limestone, 0.6); // Khafre's causeway towards the Sphinx
  b.box(2.6, -2.4, 0.12, 3.2, 0.05, C.limestone, -0.25); // Khufu's
  b.box(3.6, -5.1, 0.55, 0.5, 0.14, C.granite); // valley temple
  // the Great Sphinx, facing east
  const [sx, sy] = [3.3, -4.3];
  b.box(sx, sy, 0.62, 0.17, 0.13, C.sphinx); // body
  b.box(sx - 0.24, sy, 0.16, 0.19, 0.17, C.sphinx); // haunches
  b.box(sx + 0.31, sy, 0.12, 0.13, 0.09, C.sphinx, 0, 0.13); // chest
  b.box(sx + 0.34, sy, 0.1, 0.1, 0.11, C.sphinx, 0, 0.2); // head
  b.frustum(sx + 0.32, sy, 0.14, 0.15, 0.06, 0.5, "#d9bc84", 0, 0.24); // nemes headdress
  for (const s of [-1, 1]) b.box(sx + 0.42, sy + s * 0.05, 0.2, 0.05, 0.04, C.sphinx); // paws
  // the quarry pit around the Sphinx
  for (const [x, y, w, d] of [[sx, sy + 0.25, 0.9, 0.05], [sx, sy - 0.25, 0.9, 0.05], [sx - 0.45, sy, 0.05, 0.5]]) b.box(x, y, w, d, 0.06, C.sandstone);
  // workers' town south of the plateau
  for (let i = 0; i < 70; i++) {
    const x = 0.5 + rand() * 2.2;
    const y = -8.5 + rand() * 1.4;
    b.box(x, y, 0.14 + rand() * 0.1, 0.12 + rand() * 0.1, 0.07 + rand() * 0.06, C.egyptMud[i % C.egyptMud.length]);
  }
}

function saqqara(b: Builder, rand: () => number) {
  // Djoser's step pyramid: six steps
  let w = 1.21;
  let d = 1.09;
  let z = 0;
  for (let k = 0; k < 6; k++) {
    const h = 0.105;
    b.frustum(0, 0, w, d, h, 0.94, k % 2 ? C.limestone : "#ddd0b0", 0, z);
    z += h;
    w -= 0.17;
    d -= 0.15;
  }
  // the long enclosure wall with bastions (white limestone)
  const hw = 1.05;
  const hh = 2.15;
  for (const [ax, ay, len, horizontal] of [[0, hh, hw, true], [0, -hh, hw, true], [hw, 0, hh, false], [-hw, 0, hh, false]] as const) {
    for (let t = -len; t < len; t += 0.18) {
      const mid = t + 0.09;
      const x = horizontal ? ax + mid : ax;
      const y = horizontal ? ay : ay + mid;
      const bastion = Math.round(mid / 0.18) % 2 === 0;
      b.box(x, y, horizontal ? 0.2 : bastion ? 0.15 : 0.11, horizontal ? (bastion ? 0.15 : 0.11) : 0.2, 0.2, C.white);
    }
  }
  // courtyard buildings: the heb-sed chapels, the south tomb, the mortuary temple
  for (let k = 0; k < 6; k++) b.box(0.7, -0.9 - k * 0.18, 0.14, 0.12, 0.12, C.limestone);
  b.box(0, -1.9, 0.9, 0.18, 0.16, C.limestone);
  b.box(0, 0.85, 0.7, 0.3, 0.14, C.limestone);
  mastabas(b, rand, 1.5, -1.2, 3, 6);
}

// ---------- Sites ----------

type Site = {
  name: string; // label (or the city name for cities — the label is drawn by CityLayer then)
  lat: number;
  lon: number;
  eras: number[];
  label: boolean;
  build: (b: Builder, rand: () => number, groves: Grove[]) => void;
};

/** Gardens inside a city: groves that the houses leave free. */
function gardens(rand: () => number, radius: number, n: number): Grove[] {
  return Array.from({ length: n }, () => {
    const a = rand() * 6.28;
    const r = (0.35 + rand() * 0.45) * radius;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, r: 0.35 + rand() * 0.3, n: 10 + Math.floor(rand() * 10) };
  });
}

const sumer = (radius: number, zig: [number, number]) => (b: Builder, rand: () => number, groves: Grove[]) => {
  groves.push(...gardens(rand, radius, 5));
  // palm gardens outside the walls too
  for (let k = 0; k < 6; k++) {
    const a = rand() * 6.28;
    const r = radius * (1.15 + rand() * 0.5);
    groves.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, r: 0.6 + rand() * 0.6, n: 20 + Math.floor(rand() * 20) });
  }
  sumerianCity(b, rand, radius, zig, groves);
};

export const ANCIENT_SITES: Site[] = [
  { name: "Урук", lat: 31.322, lon: 45.636, eras: [0], label: false, build: sumer(5.2, [0.8, 0.6]) },
  { name: "Ур", lat: 30.9625, lon: 46.1031, eras: [0], label: false, build: sumer(3.8, [-0.6, 0.9]) },
  { name: "Лагаш", lat: 31.41, lon: 46.41, eras: [0], label: false, build: sumer(4.3, [0.3, -0.4]) },
  { name: "Киш", lat: 32.55, lon: 44.65, eras: [0], label: false, build: sumer(3.9, [-0.2, 0.3]) },
  { name: "Суза", lat: 32.19, lon: 48.2575, eras: [0], label: false, build: sumer(3.6, [0.5, 0.2]) },
  {
    name: "Мемфис",
    lat: 29.8444,
    lon: 31.2503,
    eras: [0],
    label: false,
    build: (b, rand, groves) => {
      groves.push({ x: 1.2, y: -1.0, r: 0.35, n: 14 }, { x: -1.3, y: -0.9, r: 0.3, n: 10 });
      for (let k = 0; k < 8; k++) groves.push({ x: 2.6 + rand() * 1.2, y: (rand() * 2 - 1) * 3, r: 0.6, n: 25 }); // along the Nile
      egyptianCity(b, rand, 2.0, 1.5, groves, true);
    },
  },
  {
    name: "Абидос",
    lat: 26.185,
    lon: 31.919,
    eras: [0],
    label: false,
    build: (b, rand, groves) => {
      groves.push({ x: 0.9, y: 0.6, r: 0.3, n: 10 });
      for (let k = 0; k < 5; k++) groves.push({ x: 2.2 + rand() * 1.0, y: (rand() * 2 - 1) * 2, r: 0.6, n: 22 });
      egyptianCity(b, rand, 1.4, 1.1, groves, false);
      mastabas(b, rand, -3.2, -1.2, 5, 6); // the royal cemetery in the desert (Umm el-Qa'ab)
      b.box(-2.2, 1.6, 0.7, 0.35, 0.18, C.egyptMud[0]); // Shunet ez-Zebib, a mud-brick funerary enclosure
    },
  },
  { name: "Пирамидите в Гиза", lat: 29.9792, lon: 31.1342, eras: [0], label: true, build: (b, rand) => giza(b, rand) },
  { name: "Стъпаловидната пирамида на Джосер", lat: 29.8713, lon: 31.2164, eras: [0], label: true, build: (b, rand) => saqqara(b, rand) },
];

/** Whether a city has a 3D model in this era (then CityLayer draws only a faint square under it). */
export const has3DModel = (cityName: string, era: number) => ANCIENT_SITES.some((s) => !s.label && s.name === cityName && s.eras.includes(era));

type Placed = { site: Site; center: THREE.Vector3; object: THREE.Object3D; label: THREE.Sprite | null };

export class AncientLayer {
  readonly group = new THREE.Group();
  private placed: Placed[] = [];
  private era = -1;

  constructor(worldScale: number, palms: PalmLayer) {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    ANCIENT_SITES.forEach((site, i) => {
      const rand = rng(1234 + i * 7919);
      const b = new Builder();
      const groves: Grove[] = [];
      site.build(b, rand, groves);
      const center = latLonToVec(site.lat, site.lon);
      const east = new THREE.Vector3(0, 1, 0).cross(center).normalize();
      const north = new THREE.Vector3().crossVectors(center, east);
      const mesh = new THREE.Mesh(b.build(), material);
      mesh.matrixAutoUpdate = false;
      const k = 1 / EARTH_RADIUS_KM;
      mesh.matrix.makeBasis(east.clone().multiplyScalar(k), north.clone().multiplyScalar(k), center.clone().multiplyScalar(k)).setPosition(center);
      this.group.add(mesh);
      for (const g of groves) {
        const p = center
          .clone()
          .addScaledVector(east, g.x / EARTH_RADIUS_KM)
          .addScaledVector(north, g.y / EARTH_RADIUS_KM)
          .normalize();
        palms.grove(p, g.r, g.n, rand);
      }
      let label: THREE.Sprite | null = null;
      if (site.label) {
        label = labelSprite(`🏛 ${site.name}`, worldScale);
        label.position.copy(center).multiplyScalar(1 + 1.8 / EARTH_RADIUS_KM);
        this.group.add(label);
      }
      this.placed.push({ site, center, object: mesh, label });
    });
    palms.flush();
  }

  setEra(era: number) {
    this.era = era;
  }

  /** cameraPos in unit-sphere units; isRevealed — whether the place is out of the fog of war. */
  update(cameraPos: THREE.Vector3, isRevealed: (lat: number, lon: number) => boolean) {
    const altitudeKm = (cameraPos.length() - 1) * EARTH_RADIUS_KM;
    for (const p of this.placed) {
      const shown = p.site.eras.includes(this.era) || this.era < 0;
      p.object.visible = shown && altitudeKm < MAX_ALTITUDE_KM;
      if (p.label) p.label.visible = shown && altitudeKm < 1500 && p.center.dot(cameraPos) > 1.0005 && isRevealed(p.site.lat, p.site.lon);
    }
  }
}
