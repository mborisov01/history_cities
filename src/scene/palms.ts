// Date palms along the rivers, around the oases and in city gardens — thousands of instances in a few draw calls.
//
// The palms are grouped into tiles (~2°), each tile is one InstancedMesh, so three.js skips the tiles
// outside the view. They are hidden from high above (sub-pixel anyway).

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const EARTH_RADIUS_KM = 6371;
const TILE_DEG = 2;
const MAX_ALTITUDE_KM = 220;

/** Deterministic random numbers (the same palms every time). */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function colored(g: THREE.BufferGeometry, hex: string) {
  const c = new THREE.Color(hex);
  const n = g.getAttribute("position").count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute("uv");
  return g;
}

/** One palm, 1 unit tall, Z up (local: X east, Y north). */
function palmGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.035, 0.06, 1.15, 5, 1, true);
  trunk.rotateX(Math.PI / 2);
  trunk.translate(0, 0, 0.575 - 0.15); // sunk a bit — the sphere's facets are slightly below the true surface
  parts.push(colored(trunk, "#7a5a3a"));
  for (let k = 0; k < 7; k++) {
    const frond = new THREE.ConeGeometry(0.07, 0.55, 3, 1, true);
    frond.scale(1, 1, 0.25); // flat leaf
    frond.translate(0, 0.27, 0); // base at the origin, pointing along +Y
    frond.rotateZ(-Math.PI / 2); // along +X
    frond.rotateY(0.45 + (k % 2) * 0.25); // drooping
    frond.rotateZ((k / 7) * Math.PI * 2);
    frond.translate(0, 0, 1.0);
    parts.push(colored(frond, k % 2 ? "#3f7a34" : "#4f8f3c"));
  }
  return mergeGeometries(parts)!;
}

export class PalmLayer {
  readonly group = new THREE.Group();
  private geometry = palmGeometry();
  private material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private tiles = new Map<string, THREE.Matrix4[]>();
  private dirty = new Set<string>();
  private meshes = new Map<string, THREE.InstancedMesh>();

  /** Adds a palm at p (unit sphere), heightKm tall, turned by `angle`. Call flush() afterwards. */
  add(p: THREE.Vector3, heightKm: number, angle: number) {
    const up = p.clone().normalize();
    const east = new THREE.Vector3(0, 1, 0).cross(up).normalize();
    const north = new THREE.Vector3().crossVectors(up, east);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const x = east.clone().multiplyScalar(c).addScaledVector(north, s);
    const y = north.clone().multiplyScalar(c).addScaledVector(east, -s);
    const scale = heightKm / EARTH_RADIUS_KM;
    const m = new THREE.Matrix4().makeBasis(x.multiplyScalar(scale), y.multiplyScalar(scale), up.clone().multiplyScalar(scale));
    m.setPosition(up);
    const lat = Math.asin(up.y) * (180 / Math.PI);
    const lon = Math.atan2(up.x, up.z) * (180 / Math.PI);
    const key = `${Math.floor(lat / TILE_DEG)},${Math.floor(lon / TILE_DEG)}`;
    if (!this.tiles.has(key)) this.tiles.set(key, []);
    this.tiles.get(key)!.push(m);
    this.dirty.add(key);
  }

  /** A grove: `count` palms scattered within radiusKm of the centre. */
  grove(center: THREE.Vector3, radiusKm: number, count: number, random: () => number) {
    const up = center.clone().normalize();
    const east = new THREE.Vector3(0, 1, 0).cross(up).normalize();
    const north = new THREE.Vector3().crossVectors(up, east);
    for (let i = 0; i < count; i++) {
      const a = random() * Math.PI * 2;
      const r = Math.sqrt(random()) * radiusKm;
      const p = up
        .clone()
        .addScaledVector(east, (Math.cos(a) * r) / EARTH_RADIUS_KM)
        .addScaledVector(north, (Math.sin(a) * r) / EARTH_RADIUS_KM)
        .normalize();
      this.add(p, 0.7 + random() * 0.5, random() * 6.3);
    }
  }

  /** (Re)builds the tiles that changed. */
  flush() {
    for (const key of this.dirty) {
      const list = this.tiles.get(key)!;
      const old = this.meshes.get(key);
      if (old) {
        this.group.remove(old);
        old.dispose();
      }
      const mesh = new THREE.InstancedMesh(this.geometry, this.material, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.meshes.set(key, mesh);
      this.group.add(mesh);
    }
    this.dirty.clear();
  }

  update(altitudeKm: number) {
    this.group.visible = altitudeKm < MAX_ALTITUDE_KM;
  }

  get count() {
    let n = 0;
    for (const list of this.tiles.values()) n += list.length;
    return n;
  }
}
