// Градовете върху глобуса: квадратче на земята + надпис с името, и откриване кога човечето стъпи в квадратчето.

import * as THREE from "three";
import type { City } from "./cities";

const EARTH_RADIUS_KM = 6371;
export const CITY_SQUARE_KM = 30; // където квадратчетата се застъпват (Микена/Тиринт), печели по-близкият град

type CityMarker = {
  city: City;
  center: THREE.Vector3; // на единичната сфера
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

function labelSprite(text: string, worldScale: number) {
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
  const h = 0.028; // височина на надписа като част от екрана
  // Спрайтът е в мащабирана група — делим, иначе размерът на екрана се умножава по мащаба ѝ.
  sprite.scale.set((h * w) / c.height / worldScale, h / worldScale, 1);
  sprite.center.set(0.5, -0.4); // малко над квадратчето
  sprite.renderOrder = 2;
  return sprite;
}

export function latLonToVec(latDeg: number, lonDeg: number) {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lonDeg);
  return new THREE.Vector3(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
}

export class CityLayer {
  readonly group = new THREE.Group();
  private markers: CityMarker[] = [];
  private era = -1; // -1 = всички епохи
  private normalTex = squareTexture("rgba(214, 158, 46, 0.85)", "#5a3a10");
  private activeTex = squareTexture("rgba(255, 214, 90, 0.95)", "#c0392b");
  private visitedTex = squareTexture("rgba(110, 190, 90, 0.85)", "#1f4d14");

  /**
   * worldScale — мащабът на групата, в която ще бъде `group` (заради надписите).
   * isPort — градовете с пристанище получават ⚓ пред името.
   */
  constructor(cities: City[], worldScale = 1, isPort: (city: City) => boolean = () => false) {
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
          polygonOffset: true, // рисува се над терена без да "плава" над него
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      square.position.copy(center).multiplyScalar(1 + 0.02 / EARTH_RADIUS_KM); // 20 м над сферата
      square.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, north, center));

      const label = labelSprite(isPort(city) ? `⚓ ${city.name}` : city.name, worldScale);
      label.position.copy(center).multiplyScalar(1 + 1 / EARTH_RADIUS_KM);

      this.group.add(square, label);
      this.markers.push({ city, center, east, north, square, label });
    }
  }

  /** Град (от текущата епоха), в чието квадратче е точката, или null; при застъпване — най-близкият. */
  cityAt(p: THREE.Vector3) {
    const half = CITY_SQUARE_KM / 2;
    const d = new THREE.Vector3();
    let best: City | null = null;
    let bestDist = Infinity;
    for (const m of this.markers) {
      if (!this.isShown(m.city)) continue;
      if (p.dot(m.center) < 0.99) continue; // далеч (> ~900 км)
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
   * Дали пътят от `from` до `to` (по сферата) минава през квадратче на град.
   * Проверява се целият път, защото при 500 км/с за един кадър човечето минава ~8 км.
   */
  cityOnPath(from: THREE.Vector3, to: THREE.Vector3) {
    const angle = from.angleTo(to);
    const steps = Math.max(1, Math.ceil((angle * EARTH_RADIUS_KM) / 2)); // проба на всеки ~2 км
    const p = new THREE.Vector3();
    for (let k = steps; k >= 0; k--) {
      p.copy(from).lerp(to, k / steps).normalize();
      const city = this.cityAt(p);
      if (city) return city;
    }
    return null;
  }

  /** Показва само градовете от дадена епоха (индекс в ERAS; -1 = всички). */
  get currentEra() {
    return this.era;
  }

  setEra(era: number) {
    this.era = era;
    for (const m of this.markers) m.square.visible = this.isShown(m.city);
  }

  isShown(city: City) {
    return this.era < 0 || city.eras.includes(this.era);
  }

  /** Разстояние в км по повърхността. */
  static distanceKm(a: THREE.Vector3, city: City) {
    return a.angleTo(latLonToVec(city.lat, city.lon)) * EARTH_RADIUS_KM;
  }

  /**
   * Маркира активния град; надписите се показват, когато камерата е достатъчно ниско
   * и градът не е зад хоризонта. cameraPos е в единици на единичната сфера.
   */
  update(
    active: City | null,
    cameraPos: THREE.Vector3,
    isVisited: (city: City) => boolean,
    isRevealed: (city: City) => boolean = () => true, // в мъглата на войната имената не се виждат
  ) {
    const altitudeKm = (cameraPos.length() - 1) * EARTH_RADIUS_KM;
    for (const m of this.markers) {
      (m.square.material as THREE.MeshBasicMaterial).map =
        m.city === active ? this.activeTex : isVisited(m.city) ? this.visitedTex : this.normalTex;
      // точка от сферата се вижда от камерата, ако е пред допирателната равнина: p · C > 1
      m.label.visible = this.isShown(m.city) && altitudeKm < 9000 && m.center.dot(cameraPos) > 1.0005 && isRevealed(m.city);
    }
  }
}
