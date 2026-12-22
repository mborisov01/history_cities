// Fog of war: unexplored map is hidden; a circle around the traveller is revealed and stays revealed.
//
// The revealed area is a 1024×512 mask (equirectangular, ~39 km per pixel at the equator). It is the texture of a
// semi-transparent cloud sphere slightly above the surface — above the roads and city squares. Saved in localStorage
// as a bitmask (~64 KB).

import * as THREE from "three";

const W = 1024;
const H = 512;
const EARTH_RADIUS_KM = 6371;
const KM_PER_DEG = (Math.PI * EARTH_RADIUS_KM) / 180;
const STORAGE_KEY = "history-cities:fog";
/** Height of the fog layer — above roads, rivers, palms and city buildings. */
const FOG_HEIGHT_KM = 2;
export const REVEAL_RADIUS_KM = 70;

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vPos;
  void main() {
    vUv = uv;
    vPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D revealTex;
  varying vec2 vUv;
  varying vec3 vPos;

  // cheap 3D value noise for the cloudy look and the ragged edge
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float clouds(vec3 p) {
    return noise(p * 40.0) * 0.5 + noise(p * 90.0) * 0.3 + noise(p * 220.0) * 0.2;
  }

  void main() {
    // row 0 of the mask is north, and v = 1 on the sphere is north → flip v
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    if (abs(dx.x) > 0.5) dx.x -= sign(dx.x);
    if (abs(dy.x) > 0.5) dy.x -= sign(dy.x);
    vec3 p = normalize(vPos);
    float c = clouds(p);
    float revealed = textureGrad(revealTex, uv, dx, dy).r;
    float clear = smoothstep(0.35, 0.65, revealed + (c - 0.5) * 0.5); // ragged, cloudy edge
    vec3 color = mix(vec3(0.10, 0.11, 0.14), vec3(0.30, 0.32, 0.38), c);
    gl_FragColor = vec4(color, 1.0 - clear);
  }
`;

export class FogOfWar {
  readonly mesh: THREE.Mesh;
  private mask = new Uint8Array(W * H);
  private texture: THREE.DataTexture;
  private dirty = false;
  private lastReveal = new THREE.Vector3();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.load();
    this.texture = new THREE.DataTexture(this.mask, W, H, THREE.RedFormat, THREE.UnsignedByteType);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.needsUpdate = true;

    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { revealTex: { value: this.texture } },
      transparent: true,
      depthWrite: false,
      // roads and city squares are pushed towards the camera (polygonOffset −2/−4) — the fog is pushed even further
      polygonOffset: true,
      polygonOffsetFactor: -12,
      polygonOffsetUnits: -12,
    });
    // Same tessellation as the Earth, ~250 m above it — above the roads and city squares.
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1 + FOG_HEIGHT_KM / EARTH_RADIUS_KM, 512, 256), material);
    this.mesh.rotation.y = -Math.PI / 2; // like the Earth: longitude 0° towards +Z
    this.mesh.renderOrder = 10; // after everything transparent (the city squares)
  }

  set enabled(on: boolean) {
    this.mesh.visible = on;
  }

  get enabled() {
    return this.mesh.visible;
  }

  /** Reveals a circle around a point on the unit sphere (only if it moved at least 5 km). */
  reveal(p: THREE.Vector3, radiusKm = REVEAL_RADIUS_KM) {
    if (this.lastReveal.lengthSq() > 0 && this.lastReveal.angleTo(p) * EARTH_RADIUS_KM < 5) return;
    this.lastReveal.copy(p);
    const lat = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(p.y, -1, 1)));
    const lon = THREE.MathUtils.radToDeg(Math.atan2(p.x, p.z));
    const dLat = radiusKm / KM_PER_DEG;
    const cosLat = Math.max(0.05, Math.cos(THREE.MathUtils.degToRad(lat)));
    const dLon = Math.min(180, dLat / cosLat);
    const y0 = Math.max(0, Math.floor(((90 - (lat + dLat)) / 180) * H));
    const y1 = Math.min(H - 1, Math.ceil(((90 - (lat - dLat)) / 180) * H));
    const xr = Math.ceil((dLon / 360) * W);
    const xc = Math.floor(((lon + 180) / 360) * W);
    for (let y = y0; y <= y1; y++) {
      const plat = 90 - ((y + 0.5) / H) * 180;
      for (let dx = -xr; dx <= xr; dx++) {
        const x = (xc + dx + W) % W;
        const plon = -180 + ((x + 0.5) / W) * 360;
        // distance in km (spherical law of cosines — accurate enough here)
        const a = THREE.MathUtils.degToRad;
        const d = Math.acos(
          THREE.MathUtils.clamp(Math.sin(a(lat)) * Math.sin(a(plat)) + Math.cos(a(lat)) * Math.cos(a(plat)) * Math.cos(a(plon - lon)), -1, 1),
        ) * EARTH_RADIUS_KM;
        if (d <= radiusKm && this.mask[y * W + x] === 0) {
          this.mask[y * W + x] = 255;
          this.dirty = true;
        }
      }
    }
  }

  /** Uploads the changes to the GPU and saves them (at most once per ~1 s). */
  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.texture.needsUpdate = true;
    if (!this.saveTimer) {
      this.saveTimer = setTimeout(() => {
        this.saveTimer = null;
        this.save();
      }, 1000);
    }
  }

  isRevealed(latDeg: number, lonDeg: number) {
    const x = Math.min(W - 1, Math.max(0, Math.floor(((lonDeg + 180) / 360) * W)));
    const y = Math.min(H - 1, Math.max(0, Math.floor(((90 - latDeg) / 180) * H)));
    return this.mask[y * W + x] > 0;
  }

  reset() {
    this.mask.fill(0);
    this.lastReveal.set(0, 0, 0);
    this.texture.needsUpdate = true;
    this.save();
  }

  private save() {
    // bitmask → base64
    const bits = new Uint8Array((W * H) / 8);
    for (let i = 0; i < W * H; i++) if (this.mask[i]) bits[i >> 3] |= 1 << (i & 7);
    let s = "";
    for (let i = 0; i < bits.length; i += 0x8000) s += String.fromCharCode(...bits.subarray(i, i + 0x8000));
    try {
      localStorage.setItem(STORAGE_KEY, btoa(s));
    } catch {
      // no space — the revealed area will be lost on reload
    }
  }

  private load() {
    try {
      const data = localStorage.getItem(STORAGE_KEY);
      if (!data) return;
      const s = atob(data);
      if (s.length !== (W * H) / 8) return;
      for (let i = 0; i < W * H; i++) if (s.charCodeAt(i >> 3) & (1 << (i & 7))) this.mask[i] = 255;
    } catch {
      // corrupted data — start with fog everywhere
    }
  }
}
