// Мъгла на войната: неизследваната карта е скрита; около пътешественика се разкрива кръг, който остава.
//
// Разкритото е маска 1024×512 (equirectangular, ~39 км на пиксел по екватора). Тя е текстура за полупрозрачна
// облачна сфера малко над повърхността — над пътищата и квадратчетата на градовете. Пази се в localStorage
// като битова маска (~64 KB).

import * as THREE from "three";

const W = 1024;
const H = 512;
const EARTH_RADIUS_KM = 6371;
const KM_PER_DEG = (Math.PI * EARTH_RADIUS_KM) / 180;
const STORAGE_KEY = "history-cities:fog";
export const REVEAL_RADIUS_KM = 200;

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

  // евтин 3D value noise за облачния вид и неравния край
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
    // ред 0 на маската е северът, а v = 1 на сферата е северът → обръщаме v
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    if (abs(dx.x) > 0.5) dx.x -= sign(dx.x);
    if (abs(dy.x) > 0.5) dy.x -= sign(dy.x);
    vec3 p = normalize(vPos);
    float c = clouds(p);
    float revealed = textureGrad(revealTex, uv, dx, dy).r;
    float clear = smoothstep(0.35, 0.65, revealed + (c - 0.5) * 0.5); // неравен, облачен край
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
      // пътищата и квадратчетата са изместени към камерата (polygonOffset −2/−4) — мъглата е още по-напред
      polygonOffset: true,
      polygonOffsetFactor: -12,
      polygonOffsetUnits: -12,
    });
    // Същата тесселация като Земята, на ~250 м над нея — над пътищата и квадратчетата.
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1 + 0.25 / EARTH_RADIUS_KM, 512, 256), material);
    this.mesh.rotation.y = -Math.PI / 2; // като Земята: дължина 0° към +Z
    this.mesh.renderOrder = 10; // след всичко прозрачно (квадратчетата на градовете)
  }

  set enabled(on: boolean) {
    this.mesh.visible = on;
  }

  get enabled() {
    return this.mesh.visible;
  }

  /** Разкрива кръг около точка от единичната сфера (само ако се е преместила с поне 5 км). */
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
        // разстояние в км (сферичен закон на косинусите — достатъчно точно тук)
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

  /** Качва промените на видеокартата и ги запазва (най-много веднъж на ~1 с). */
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
    // битова маска → base64
    const bits = new Uint8Array((W * H) / 8);
    for (let i = 0; i < W * H; i++) if (this.mask[i]) bits[i >> 3] |= 1 << (i & 7);
    let s = "";
    for (let i = 0; i < bits.length; i += 0x8000) s += String.fromCharCode(...bits.subarray(i, i + 0x8000));
    try {
      localStorage.setItem(STORAGE_KEY, btoa(s));
    } catch {
      // няма място — разкритото ще се загуби при презареждане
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
      // повредени данни — започваме с мъгла навсякъде
    }
  }
}
