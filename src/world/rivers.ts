// Rivers of Mesopotamia and Egypt (Nile, Euphrates, Tigris…) — ribbons of water on the ground.
//
// The data comes from Natural Earth (scripts/build-rivers.mjs → public/map/rivers.json).
// Each river is a triangle strip; the width is set in km and grows when the camera climbs, so the
// rivers can still be seen from high above. The water reflects the sun and fades in the haze like the ground.

import * as THREE from "three";
import { latLonToVec } from "./geo";
import { sunUniforms } from "./atmosphere";

const EARTH_RADIUS_KM = 6371;
const LIFT = 1 + 0.02 / EARTH_RADIUS_KM; // 20 m above the sphere

export type River = { name: string; width: number; lines: [number, number][][] };

const vertexShader = /* glsl */ `
  attribute vec3 side;     // unit vector across the river (in the tangent plane)
  attribute float edgePos; // -1 … 1 across the river
  attribute float halfWidth; // in unit-sphere units
  uniform float widthScale;
  varying float vEdge;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  #include <fog_pars_vertex>
  void main() {
    vec3 p = position + side * edgePos * halfWidth * widthScale;
    vEdge = edgePos;
    vNormalView = normalize(normalMatrix * position);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vViewPos = mv.xyz;
    gl_Position = projectionMatrix * mv;
    vec4 mvPosition = mv;
    #include <fog_vertex>
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 sunDirView;
  varying float vEdge;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  #include <fog_pars_fragment>
  void main() {
    float e = abs(vEdge);
    vec3 deep = vec3(0.16, 0.36, 0.42);  // green-blue river water
    vec3 bank = vec3(0.42, 0.52, 0.40);  // shallow, reedy margins
    vec3 col = mix(deep, bank, smoothstep(0.55, 1.0, e));
    vec3 n = normalize(vNormalView);
    vec3 L = normalize(sunDirView);
    vec3 V = normalize(-vViewPos);
    float diffuse = max(dot(n, L), 0.0);
    float spec = pow(max(dot(n, normalize(L + V)), 0.0), 40.0);
    col = col * (vec3(0.45, 0.5, 0.58) + vec3(1.0, 0.9, 0.76) * 0.7 * diffuse) + vec3(1.0, 0.85, 0.6) * spec * 0.6;
    gl_FragColor = vec4(col, 1.0 - smoothstep(0.85, 1.0, e) * 0.6);
    #include <fog_fragment>
  }
`;

// Cultivated land along the rivers: a band of small irrigated fields, palms and silt ("the black land").
const fieldsFragment = /* glsl */ `
  uniform vec3 sunDirView;
  varying float vEdge;
  varying vec3 vNormalView;
  varying vec2 vField; // (km along the river, km across) / field size
  #include <fog_pars_fragment>
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  void main() {
    float e = abs(vEdge);
    vec2 cell = floor(vField);
    float h = hash(vec3(cell, 0.0));
    vec3 col = h < 0.35 ? vec3(0.36, 0.47, 0.21) : h < 0.6 ? vec3(0.47, 0.53, 0.26) : h < 0.85 ? vec3(0.55, 0.5, 0.3) : vec3(0.42, 0.36, 0.24);
    col = mix(col, vec3(0.30, 0.42, 0.20), smoothstep(0.35, 0.0, e) * 0.5); // greener by the water
    float diffuse = max(dot(normalize(vNormalView), normalize(sunDirView)), 0.0);
    col *= vec3(0.42, 0.46, 0.55) + vec3(1.0, 0.9, 0.76) * 0.85 * diffuse;
    // ragged outer edge
    float edgeNoise = hash(vec3(floor(vField.x * 0.5), 0.0, 3.0)) * 0.25;
    // dark lines between the plots (dykes and canals)
    vec2 f = abs(fract(vField) - 0.5);
    col *= 1.0 - 0.18 * smoothstep(0.44, 0.5, max(f.x, f.y));
    gl_FragColor = vec4(col, 1.0 - smoothstep(0.7 - edgeNoise, 1.0 - edgeNoise, e));
    #include <fog_fragment>
  }
`;

const fieldsVertex = vertexShader
  .replace("varying float vEdge;", "attribute float along;\n  varying float vEdge;\n  varying vec2 vField;")
  .replace("vEdge = edgePos;", "vEdge = edgePos;\n    vField = vec2(along / 0.9, edgePos * halfWidth * 6371.0 / 0.7); // ~0.9 × 0.7 km plots");

/** Width of the cultivated band on each side, relative to the river width. */
const FIELDS_PER_WIDTH = 5;

export class RiverLayer {
  readonly group = new THREE.Group();
  rivers: River[] = [];
  /** Points along all rivers (unit sphere) — for "is there a river nearby". */
  private points: THREE.Vector3[] = [];
  private material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...sunUniforms,
      widthScale: { value: 1 },
    },
    fog: true,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    polygonOffset: true, // above the fields, below the roads
    polygonOffsetFactor: -1.5,
    polygonOffsetUnits: -1.5,
  });
  private fieldsMaterial = new THREE.ShaderMaterial({
    vertexShader: fieldsVertex,
    fragmentShader: fieldsFragment,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...sunUniforms,
      widthScale: { value: 1 },
    },
    fog: true,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  readonly ready: Promise<void>;

  constructor() {
    this.ready = fetch("/map/rivers.json")
      .then((r) => r.json())
      .then((rivers: River[]) => this.build(rivers));
  }

  private build(rivers: River[]) {
    this.rivers = rivers;
    for (const river of rivers) for (const line of river.lines) this.points.push(...this.resample(line.map(([lat, lon]) => latLonToVec(lat, lon)), 2));
    const fields = new THREE.Mesh(this.strip(rivers, (r) => (r.width * (0.5 + FIELDS_PER_WIDTH)) / EARTH_RADIUS_KM), this.fieldsMaterial);
    const water = new THREE.Mesh(this.strip(rivers, (r) => r.width / 2 / EARTH_RADIUS_KM), this.material);
    fields.renderOrder = 0;
    water.renderOrder = 1;
    this.group.add(fields, water);
  }

  /** A triangle strip along every river line; halfWidth in unit-sphere units. */
  private strip(rivers: River[], halfWidth: (r: River) => number) {
    const pos: number[] = [];
    const side: number[] = [];
    const edge: number[] = [];
    const half: number[] = [];
    const index: number[] = [];
    const along: number[] = [];
    const t = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (const river of rivers) {
      const h = halfWidth(river);
      for (const line of river.lines) {
        const pts = this.resample(line.map(([lat, lon]) => latLonToVec(lat, lon)), 3);
        const base = pos.length / 3;
        let km = 0;
        pts.forEach((p, i) => {
          if (i > 0) km += p.angleTo(pts[i - 1]) * EARTH_RADIUS_KM;
          t.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]);
          s.crossVectors(p, t).normalize();
          for (const e of [-1, 1]) {
            pos.push(p.x * LIFT, p.y * LIFT, p.z * LIFT);
            side.push(s.x, s.y, s.z);
            edge.push(e);
            half.push(h);
            along.push(km);
          }
          if (i > 0) {
            const a = base + (i - 1) * 2;
            index.push(a, a + 1, a + 3, a, a + 3, a + 2);
          }
        });
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("side", new THREE.Float32BufferAttribute(side, 3));
    g.setAttribute("edgePos", new THREE.Float32BufferAttribute(edge, 1));
    g.setAttribute("halfWidth", new THREE.Float32BufferAttribute(half, 1));
    g.setAttribute("along", new THREE.Float32BufferAttribute(along, 1));
    g.setIndex(index);
    return g;
  }

  /** Points along a polyline at most stepKm apart. */
  private resample(pts: THREE.Vector3[], stepKm: number) {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const n = Math.max(1, Math.ceil((pts[i].angleTo(pts[i + 1]) * EARTH_RADIUS_KM) / stepKm));
      for (let k = 0; k < n; k++) out.push(pts[i].clone().lerp(pts[i + 1], k / n).normalize());
    }
    if (pts.length) out.push(pts[pts.length - 1]);
    return out;
  }

  /** Wider rivers from high above (≥ ~3 px on screen). */
  update(altitudeKm: number) {
    this.material.uniforms.widthScale.value = Math.max(1, altitudeKm / 250);
  }

  /** Whether a river is within `km` of p (unit sphere). */
  isNear(p: THREE.Vector3, km: number) {
    const cos = Math.cos((km + 1) / EARTH_RADIUS_KM); // the points are ≤ 2 km apart
    return this.points.some((q) => p.dot(q) >= cos);
  }

  /** Distance (km) to the nearest river point, or Infinity if none is within maxKm. */
  distanceKm(p: THREE.Vector3, maxKm: number) {
    const cos = Math.cos(maxKm / EARTH_RADIUS_KM);
    let best = -1;
    for (const q of this.points) {
      const d = p.dot(q);
      if (d > best) best = d;
    }
    return best >= cos ? Math.acos(Math.min(1, best)) * EARTH_RADIUS_KM : Infinity;
  }

  /**
   * Points along the river banks every ~stepKm (for palms): [point on the unit sphere, side vector, half width in km].
   */
  banks(stepKm: number) {
    const out: { p: THREE.Vector3; side: THREE.Vector3; halfKm: number }[] = [];
    const t = new THREE.Vector3();
    for (const river of this.rivers) {
      for (const line of river.lines) {
        const pts = line.map(([lat, lon]) => latLonToVec(lat, lon));
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          const n = Math.max(1, Math.round((a.angleTo(b) * EARTH_RADIUS_KM) / stepKm));
          t.subVectors(b, a);
          const side = new THREE.Vector3().crossVectors(a, t).normalize();
          for (let k = 0; k < n; k++) out.push({ p: a.clone().lerp(b, k / n).normalize(), side, halfKm: river.width / 2 });
        }
      }
    }
    return out;
  }
}
