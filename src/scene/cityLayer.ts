// Cities on the globe: a square on the ground + a name label, and detecting when the traveller steps into a square.

import * as THREE from "three";
import type { City } from "../data/cities";
import { latLonToVec } from "../world/geo";

const EARTH_RADIUS_KM = 6371;
export const CITY_SQUARE_KM = 12; // where squares overlap (Mycenae/Tiryns), the closer city wins

type CityMarker = {
  city: City;
  center: THREE.Vector3; // on the unit sphere
  east: THREE.Vector3;
  north: THREE.Vector3;
  square: THREE.Mesh;
  label: THREE.Sprite;
};

function squareTexture(fill: string, border: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = fill;
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = border;
  g.lineWidth = 8;
  g.strokeRect(4, 4, 56, 56);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function labelSprite(text: string, worldScale: number) {
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  const font = "600 40px system-ui, sans-serif";
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 24;
  c.width = w;
  c.height = 56;
  g.font = font;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineWidth = 8;
  g.strokeStyle = "rgba(0,0,0,0.75)";
  g.strokeText(text, w / 2, 29);
  g.fillStyle = "#fff4d6";
  g.fillText(text, w / 2, 29);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, sizeAttenuation: false, depthTest: false }));
  const h = 0.028; // label height as a fraction of the screen
  // The sprite lives in a scaled group — divide, otherwise its screen size is multiplied by the group scale.
  sprite.scale.set((h * w) / c.height / worldScale, h / worldScale, 1);
  sprite.center.set(0.5, -0.4); // slightly above the square
  sprite.renderOrder = 2;
  return sprite;
}


export class CityLayer {
  readonly group = new THREE.Group();
  private markers: CityMarker[] = [];
  private era = -1; // -1 = all eras
  private normalTex = squareTexture("rgba(214, 158, 46, 0.85)", "#5a3a10");
  private activeTex = squareTexture("rgba(255, 214, 90, 0.95)", "#c0392b");
  private visitedTex = squareTexture("rgba(110, 190, 90, 0.85)", "#1f4d14");

  /**
   * worldScale — the scale of the group that `group` will be added to (because of the labels).
   * isPort — cities with a port get ⚓ in front of their name.
   * hasModel — cities with a 3D model in that era: their square becomes a faint patch under the buildings.
   */
  constructor(
    cities: City[],
    worldScale = 1,
    isPort: (city: City) => boolean = () => false,
    private hasModel: (city: City, era: number) => boolean = () => false,
  ) {
    const size = CITY_SQUARE_KM / EARTH_RADIUS_KM;
    for (const city of cities) {
      const center = latLonToVec(city.lat, city.lon);
      const east = new THREE.Vector3(0, 1, 0).cross(center).normalize();
      const north = new THREE.Vector3().crossVectors(center, east);

      const square = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshBasicMaterial({
          map: this.normalTex,
          transparent: true,
          polygonOffset: true, // drawn on top of the terrain without "floating" above it
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      square.position.copy(center).multiplyScalar(1 + 0.02 / EARTH_RADIUS_KM); // 20 m above the sphere
      square.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, north, center));

      const label = labelSprite(isPort(city) ? `⚓ ${city.name}` : city.name, worldScale);
      label.position.copy(center).multiplyScalar(1 + 1 / EARTH_RADIUS_KM);

      this.group.add(square, label);
      this.markers.push({ city, center, east, north, square, label });
    }
  }

  /** City (of the current era) whose square contains the point, or null; if squares overlap — the closest one. */
  cityAt(p: THREE.Vector3) {
    const half = CITY_SQUARE_KM / 2;
    const d = new THREE.Vector3();
    let best: City | null = null;
    let bestDist = Infinity;
    for (const m of this.markers) {
      if (!this.isShown(m.city)) continue;
      if (p.dot(m.center) < 0.99) continue; // far away (> ~900 km)
      d.subVectors(p, m.center);
      const e = d.dot(m.east) * EARTH_RADIUS_KM;
      const n = d.dot(m.north) * EARTH_RADIUS_KM;
      if (Math.abs(e) <= half && Math.abs(n) <= half && e * e + n * n < bestDist) {
        best = m.city;
        bestDist = e * e + n * n;
      }
    }
    return best;
  }

  /**
   * Whether the path from `from` to `to` (along the sphere) passes through a city square.
   * The whole path is checked, because at high speed the traveller can move several km per frame.
   */
  cityOnPath(from: THREE.Vector3, to: THREE.Vector3) {
    const angle = from.angleTo(to);
    const steps = Math.max(1, Math.ceil((angle * EARTH_RADIUS_KM) / 2)); // sample every ~2 km
    const p = new THREE.Vector3();
    for (let k = steps; k >= 0; k--) {
      p.copy(from).lerp(to, k / steps).normalize();
      const city = this.cityAt(p);
      if (city) return city;
    }
    return null;
  }

  /** Shows only the cities of the given era (index into ERAS; -1 = all). */
  get currentEra() {
    return this.era;
  }

  setEra(era: number) {
    this.era = era;
    for (const m of this.markers) {
      m.square.visible = this.isShown(m.city);
      (m.square.material as THREE.MeshBasicMaterial).opacity = this.hasModel(m.city, era) ? 0.22 : 1;
    }
  }

  isShown(city: City) {
    return this.era < 0 || city.eras.includes(this.era);
  }

  /** Distance in km along the surface. */
  static distanceKm(a: THREE.Vector3, city: City) {
    return a.angleTo(latLonToVec(city.lat, city.lon)) * EARTH_RADIUS_KM;
  }

  /**
   * Highlights the active city; labels are shown when the camera is low enough
   * and the city is not behind the horizon. cameraPos is in unit-sphere units.
   */
  update(
    active: City | null,
    cameraPos: THREE.Vector3,
    isVisited: (city: City) => boolean,
    isRevealed: (city: City) => boolean = () => true, // in the fog of war the names are hidden
  ) {
    const altitudeKm = (cameraPos.length() - 1) * EARTH_RADIUS_KM;
    for (const m of this.markers) {
      (m.square.material as THREE.MeshBasicMaterial).map =
        m.city === active ? this.activeTex : isVisited(m.city) ? this.visitedTex : this.normalTex;
      // a point on the sphere is visible from the camera if it is in front of the tangent plane: p · C > 1
      m.label.visible = this.isShown(m.city) && altitudeKm < 9000 && m.center.dot(cameraPos) > 1.0005 && isRevealed(m.city);
    }
  }
}
