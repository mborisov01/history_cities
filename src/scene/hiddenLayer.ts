// 3D props and labels of the hidden places, and discovery by distance.

import * as THREE from "three";
import { labelSprite } from "./cityLayer";
import { latLonToVec } from "../world/geo";
import { ENTER_KM, HIDDEN_KINDS, HIDDEN_PLACES, SEE_KM, SENSE_KM, type HiddenKind, type HiddenPlace } from "../data/hiddenPlaces";
import type { Road } from "../world/roads";

const EARTH_RADIUS_KM = 6371;
/** The props are modelled in km for a bigger traveller — scale to the current world. */
const PROP_SCALE = 0.3;

// ---------- 3D props (1 unit = 1 km; orientation doesn't matter — the props are round) ----------

const mat = (color: string) => new THREE.MeshLambertMaterial({ color });

function palm(x: number, z: number, h: number) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, h, 6), mat("#7a5230"));
  trunk.position.set(x, h / 2, z);
  g.add(trunk);
  for (let k = 0; k < 5; k++) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 4), mat("#2f8a3a"));
    leaf.scale.set(1.3, 0.18, 0.45);
    const a = (k / 5) * Math.PI * 2;
    leaf.position.set(x + Math.cos(a) * 0.9, h, z + Math.sin(a) * 0.9);
    leaf.rotation.y = -a;
    leaf.rotation.z = -0.35;
    g.add(leaf);
  }
  return g;
}

/** Village huts in the style of the region: Sumerian reed houses, Egyptian mud-brick, round stone huts elsewhere. */
function huts(lon: number) {
  const g = new THREE.Group();
  const spots = [[0, 0], [3.2, 1.4], [-3, 1.9], [1.6, -3.2], [-2.2, -2.8], [4.2, -1.8], [-4.6, -0.6]];
  if (lon > 38) {
    // Sumerian mudhif: a vault of reed bundles, open at the ends
    spots.forEach(([x, z], k) => {
      const len = k === 0 ? 4 : 2.6;
      const hut = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, len, 10, 1, false, 0, Math.PI), mat(k === 0 ? "#c9b27a" : "#bfa46b"));
      hut.rotation.z = Math.PI / 2; // lying on its side, the arc up
      hut.rotation.y = (k * 0.7) % Math.PI;
      hut.position.set(x, 0, z);
      g.add(hut);
      for (const end of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 1.4, 5), mat("#a88d52")); // bundled reed pillars at the entrance
        post.position.set(x + (end * len) / 2 * Math.cos(hut.rotation.y), 0.7, z - (end * len) / 2 * Math.sin(hut.rotation.y));
        g.add(post);
      }
    });
    const pen = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.12, 4, 16), mat("#8a7448")); // reed fence for the animals
    pen.rotation.x = -Math.PI / 2;
    pen.position.set(-0.5, 0.3, 4);
    g.add(pen);
  } else if (lon < 35) {
    // Egyptian mud-brick houses with flat roofs and a palm or two
    spots.forEach(([x, z], k) => {
      const s = k === 0 ? 2.4 : 1.5 + (k % 3) * 0.25;
      const h = 1 + (k % 2) * 0.4;
      const house = new THREE.Mesh(new THREE.BoxGeometry(s, h, s * 0.8), mat(k % 2 ? "#b99a70" : "#c8aa7e"));
      house.position.set(x, h / 2, z);
      g.add(house);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(s * 0.5, 0.5, s * 0.4), mat("#a68660")); // roof shelter
      roof.position.set(x + s * 0.2, h + 0.25, z);
      g.add(roof);
    });
    [[1, 3.6, 4.5], [-4.2, 3, 4]].forEach(([x, z, h]) => g.add(palm(x, z, h)));
  } else {
    // round stone huts with conical thatched roofs
    spots.forEach(([x, z], k) => {
      const r = k === 0 ? 1.4 : 1;
      const wall = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.05, 1.2, 9), mat("#9b8b75"));
      wall.position.set(x, 0.6, z);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(r * 1.25, 1.4, 9), mat("#a88d52"));
      roof.position.set(x, 1.9, z);
      g.add(wall, roof);
    });
  }
  const fire = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), new THREE.MeshBasicMaterial({ color: "#ff8a2a" }));
  fire.position.set(0.8, 0.3, 2);
  g.add(fire);
  return g;
}

function propsFor(kind: HiddenKind, lon: number) {
  const g = new THREE.Group();
  if (kind === "oasis") {
    const pond = new THREE.Mesh(new THREE.CircleGeometry(2.6, 24), mat("#3a8fd0"));
    pond.rotation.x = -Math.PI / 2;
    pond.position.y = 0.05;
    g.add(pond);
    [[3.4, 0, 4.5], [-3.2, 1.5, 5], [0.5, -3.6, 4], [-1.5, 3.4, 4.8], [3.2, -2.5, 3.8], [-3.6, -2.2, 4.2]].forEach(([x, z, h]) => g.add(palm(x, z, h)));
  } else if (kind === "tribe") {
    [[0, -2.5], [2.6, 1.2], [-2.6, 1.4]].forEach(([x, z], k) => {
      const tent = new THREE.Mesh(new THREE.ConeGeometry(1.7, 2.4, 6), mat(k % 2 ? "#8a5a2b" : "#c9a26a"));
      tent.position.set(x, 1.2, z);
      g.add(tent);
    });
    const fire = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), new THREE.MeshBasicMaterial({ color: "#ff8a2a" }));
    fire.position.y = 0.4;
    g.add(fire);
  } else if (kind === "trader") {
    const awning = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.15, 3), mat("#b3261e"));
    awning.position.y = 2.6;
    g.add(awning);
    for (const [x, z] of [[-2, -1.3], [2, -1.3], [-2, 1.3], [2, 1.3]]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.6, 5), mat("#5b3a1a"));
      pole.position.set(x, 1.3, z);
      g.add(pole);
    }
    [[-1, 0, 1.1], [0.6, 0.6, 0.9], [1.2, -0.7, 0.8]].forEach(([x, z, s]) => {
      const crate = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), mat("#a0763f"));
      crate.position.set(x, s / 2, z);
      g.add(crate);
    });
    [[-2.8, 2.2], [-3.4, 1.4], [3, 2]].forEach(([x, z]) => {
      const amphora = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.4, 1.2, 8), mat("#c46a3a"));
      amphora.position.set(x, 0.6, z);
      g.add(amphora);
    });
  } else if (kind === "settlement") {
    g.add(huts(lon));
  } else {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.3, 6, 14), mat("#8f8a82"));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.3;
    g.add(ring);
    const water = new THREE.Mesh(new THREE.CircleGeometry(0.7, 14), mat("#3a8fd0"));
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.32;
    g.add(water);
    for (const x of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.6, 5), mat("#5b3a1a"));
      post.position.set(x, 0.8, 0);
      g.add(post);
    }
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.2, 5), mat("#5b3a1a"));
    beam.rotation.z = Math.PI / 2;
    beam.position.y = 1.6;
    g.add(beam);
  }
  return g;
}

// ---------- Subtle hints: a sign above the place and a faint track branching off the road ----------

/** Canvas texture for a hint sprite (drawn once per kind). */
function hintTexture(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w = 64, h = 128) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft blobs rising and widening — smoke or dust. */
function plume(color: string, alpha: number) {
  return hintTexture((g, w, h) => {
    for (let k = 0; k < 14; k++) {
      const t = k / 13; // 0 = bottom, 1 = top
      const x = w / 2 + Math.sin(t * 5) * w * 0.12 * t;
      const y = h * (1 - t * 0.92);
      const r = w * (0.1 + t * 0.28);
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, color.replace("ALPHA", String(alpha * (1 - t * 0.7))));
      grad.addColorStop(1, color.replace("ALPHA", "0"));
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  });
}

/** A few small "v" birds. */
const birdsTexture = () =>
  hintTexture(
    (g) => {
      g.strokeStyle = "rgba(30, 30, 30, 0.85)";
      g.lineWidth = 3;
      g.lineCap = "round";
      for (const [x, y, s] of [[30, 30, 12], [58, 20, 9], [70, 44, 10], [44, 52, 8]]) {
        g.beginPath();
        g.moveTo(x - s, y - s * 0.4);
        g.quadraticCurveTo(x - s * 0.4, y - s * 0.6, x, y);
        g.quadraticCurveTo(x + s * 0.4, y - s * 0.6, x + s, y - s * 0.4);
        g.stroke();
      }
    },
    96,
    64,
  );

type HintStyle = { texture: () => THREE.Texture; widthKm: number; heightKm: number; circling?: boolean };
const HINTS: Partial<Record<HiddenKind, HintStyle>> = {
  tribe: { texture: () => plume("rgba(90, 90, 95, ALPHA)", 0.55), widthKm: 2.5, heightKm: 8 },
  settlement: { texture: () => plume("rgba(200, 200, 205, ALPHA)", 0.5), widthKm: 2.8, heightKm: 6.5 },
  trader: { texture: () => plume("rgba(214, 180, 120, ALPHA)", 0.5), widthKm: 4, heightKm: 3.5 },
  oasis: { texture: birdsTexture, widthKm: 3.5, heightKm: 2.4, circling: true },
};
const hintTextures = new Map<HiddenKind, THREE.Texture>();

const TRAIL_MAX_KM = 120; // places farther than this from a road get no track
const TRAIL_MIN_KM = 6; // too close to the road — no track needed
const TRAIL_SHARE = 0.6; // the track fades out after this share of the way (hints the direction, not the spot)
const DASH_KM = 0.9;
const GAP_KM = 0.7;
const TRAIL_WIDTH_KM = 0.35;

type Marker = {
  place: HiddenPlace;
  center: THREE.Vector3;
  east: THREE.Vector3;
  north: THREE.Vector3;
  group: THREE.Group;
  label: THREE.Sprite;
  hint: THREE.Sprite | null;
};

/** 3D props and names of the spotted places; discovery by distance. */
export class HiddenLayer {
  readonly group = new THREE.Group();
  private markers: Marker[] = [];

  constructor(private worldScale: number) {
    this.add(HIDDEN_PLACES);
  }

  get count() {
    return this.markers.length;
  }

  get places() {
    return this.markers.map((m) => m.place);
  }

  /** Adds places (the wells are generated once the terrain has loaded). */
  add(places: HiddenPlace[]) {
    for (const place of places) {
      const kind = HIDDEN_KINDS[place.kind];
      const center = latLonToVec(place.lat, place.lon);
      const east = new THREE.Vector3(0, 1, 0).cross(center).normalize();
      const north = new THREE.Vector3().crossVectors(center, east);
      const g = new THREE.Group();
      // local: X = east, Y = up, Z = south; 1 unit = 1 km
      const props = propsFor(place.kind, place.lon);
      props.scale.setScalar(PROP_SCALE / EARTH_RADIUS_KM);
      props.position.copy(center);
      props.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, center, north.clone().negate()));
      g.add(props);
      const label = labelSprite(`${kind.icon} ${place.name}`, this.worldScale);
      label.position.copy(center).multiplyScalar(1 + 1.8 / EARTH_RADIUS_KM);
      g.add(label);
      g.visible = false;
      this.group.add(g);

      // sign above the place (smoke, dust, birds) — visible from afar, before it is discovered
      let hint: THREE.Sprite | null = null;
      const style = HINTS[place.kind];
      if (style) {
        if (!hintTextures.has(place.kind)) hintTextures.set(place.kind, style.texture());
        hint = new THREE.Sprite(new THREE.SpriteMaterial({ map: hintTextures.get(place.kind)!, transparent: true, depthWrite: false }));
        hint.scale.set(style.widthKm / EARTH_RADIUS_KM, style.heightKm / EARTH_RADIUS_KM, 1);
        hint.center.set(0.5, style.circling ? 0.5 : 0);
        hint.position.copy(center);
        hint.renderOrder = 11; // above the fog layer — but hidden where the fog is (see update)
        this.group.add(hint);
      }
      this.markers.push({ place, center, east, north, group: g, label, hint });
    }
  }

  private within(p: THREE.Vector3, km: number, filter: (place: HiddenPlace) => boolean = () => true) {
    return this.markers.filter((m) => filter(m.place) && p.angleTo(m.center) * EARTH_RADIUS_KM <= km).map((m) => m.place);
  }

  /** The place containing the point (within ENTER_KM, the closest one), or null. */
  placeAt(p: THREE.Vector3) {
    let best: HiddenPlace | null = null;
    let bestKm = ENTER_KM;
    for (const m of this.markers) {
      const km = p.angleTo(m.center) * EARTH_RADIUS_KM;
      if (km <= bestKm) {
        best = m.place;
        bestKm = km;
      }
    }
    return best;
  }

  /** Undiscovered places within sight (SEE_KM). */
  seen(p: THREE.Vector3, isDiscovered: (place: HiddenPlace) => boolean) {
    return this.within(p, SEE_KM, (pl) => !isDiscovered(pl));
  }

  /** Undiscovered places that can be sensed (SENSE_KM) — for the hints. */
  sensed(p: THREE.Vector3, isDiscovered: (place: HiddenPlace) => boolean) {
    return this.within(p, SENSE_KM, (pl) => !isDiscovered(pl));
  }

  /**
   * Shows only the discovered places; names — when the camera is low enough and the place faces it.
   * The hint signs are shown wherever the map is revealed (also before discovery) and gently animated.
   */
  update(isDiscovered: (place: HiddenPlace) => boolean, cameraPos: THREE.Vector3, isRevealed: (place: HiddenPlace) => boolean, timeS: number) {
    const altitudeKm = (cameraPos.length() - 1) * EARTH_RADIUS_KM;
    for (const m of this.markers) {
      m.group.visible = isDiscovered(m.place);
      m.label.visible = altitudeKm < 2500 && m.center.dot(cameraPos) > 1.0005;
      if (!m.hint) continue;
      m.hint.visible = isRevealed(m.place) && m.center.dot(cameraPos) > 1.0005;
      if (!m.hint.visible) continue;
      const phase = timeS + m.center.x * 50; // places don't move in sync
      const material = m.hint.material as THREE.SpriteMaterial;
      if (HINTS[m.place.kind]?.circling) {
        // birds circle above the oasis
        const r = 1.8 / EARTH_RADIUS_KM;
        m.hint.position
          .copy(m.center)
          .multiplyScalar(1 + 2.6 / EARTH_RADIUS_KM)
          .addScaledVector(m.east, Math.cos(phase * 0.5) * r)
          .addScaledVector(m.north, Math.sin(phase * 0.5) * r);
        material.rotation = Math.sin(phase * 0.5) * 0.3;
      } else {
        material.opacity = 0.75 + Math.sin(phase * 0.8) * 0.2; // smoke/dust breathes
      }
    }
  }

  // ---------- Tracks branching off the roads ----------

  private trails: THREE.Mesh | null = null;

  /**
   * Faint dashed tracks from the nearest road towards each (non-well) place, fading out after
   * TRAIL_SHARE of the way — they hint that something is off the road and in which direction.
   */
  setTrails(roads: Road[]) {
    if (this.trails) {
      this.group.remove(this.trails);
      this.trails.geometry.dispose();
      (this.trails.material as THREE.Material).dispose();
      this.trails = null;
    }
    const positions: number[] = [];
    const colors: number[] = [];
    const lift = 1 + 0.02 / EARTH_RADIUS_KM;
    const half = TRAIL_WIDTH_KM / 2 / EARTH_RADIUS_KM;
    for (const m of this.markers) {
      if (m.place.kind === "well") continue;
      // nearest road point
      let best: THREE.Vector3 | null = null;
      let bestAngle = TRAIL_MAX_KM / EARTH_RADIUS_KM;
      for (const road of roads) {
        if (m.center.angleTo(road.center) > road.radius + bestAngle) continue;
        for (const q of road.points) {
          const a = m.center.angleTo(q);
          if (a < bestAngle) {
            bestAngle = a;
            best = q;
          }
        }
      }
      const km = bestAngle * EARTH_RADIUS_KM;
      if (!best || km < TRAIL_MIN_KM) continue;
      const total = km * TRAIL_SHARE;
      const side = new THREE.Vector3();
      for (let d = 0; d + DASH_KM <= total; d += DASH_KM + GAP_KM) {
        const a = best.clone().lerp(m.center, d / km).normalize();
        const b = best.clone().lerp(m.center, (d + DASH_KM) / km).normalize();
        side.crossVectors(a, b.clone().sub(a)).normalize().multiplyScalar(half);
        const alpha = 0.7 * (1 - d / total); // fades towards the place
        const quad = [a.clone().add(side), a.clone().sub(side), b.clone().sub(side), b.clone().add(side)];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          positions.push(...quad[k].normalize().multiplyScalar(lift).toArray());
          colors.push(0.42, 0.3, 0.18, alpha);
        }
      }
    }
    if (!positions.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 4));
    this.trails = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );
    this.group.add(this.trails);
  }
}
