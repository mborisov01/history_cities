// The planned route on the globe: a dashed line (above the fog layer) and a flag at the destination.

import * as THREE from "three";

const EARTH_RADIUS_KM = 6371;
const LIFT = 1 + 3 / EARTH_RADIUS_KM; // 3 km — above the fog of war (2 km)

function flagTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.strokeStyle = "#3e2723";
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(20, 62);
  g.lineTo(20, 6);
  g.stroke();
  g.fillStyle = "#ffd76a";
  g.strokeStyle = "#fff";
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(22, 8);
  g.lineTo(56, 18);
  g.lineTo(22, 30);
  g.closePath();
  g.fill();
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class RouteLine {
  readonly group = new THREE.Group();
  private line: THREE.Line | null = null;
  private material = new THREE.LineDashedMaterial({ color: 0xffd76a, dashSize: 4 / EARTH_RADIUS_KM, gapSize: 2.5 / EARTH_RADIUS_KM, transparent: true, opacity: 0.95 });
  private flag = new THREE.Sprite(new THREE.SpriteMaterial({ map: flagTexture(), sizeAttenuation: false, depthTest: false }));

  /** worldScale — the scale of the parent group (screen-sized sprites must undo it). */
  constructor(worldScale: number) {
    this.flag.scale.set(0.045 / worldScale, 0.045 / worldScale, 1);
    this.flag.center.set(0.31, 0); // the pole's foot is at the destination
    this.flag.renderOrder = 12;
    this.flag.visible = false;
    this.group.add(this.flag);
    this.group.renderOrder = 12;
  }

  /** Shows the route (points on the unit sphere); from = the index to start drawing at (the part already walked is hidden). */
  show(points: THREE.Vector3[], from = 0) {
    this.clear();
    const step = Math.max(1, Math.floor(points.length / 600));
    const pts: THREE.Vector3[] = [];
    for (let i = from; i < points.length; i += step) pts.push(points[i].clone().multiplyScalar(LIFT));
    pts.push(points[points.length - 1].clone().multiplyScalar(LIFT));
    if (pts.length >= 2) {
      this.line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), this.material);
      this.line.computeLineDistances();
      this.line.renderOrder = 12;
      this.group.add(this.line);
    }
    this.flag.position.copy(points[points.length - 1]).multiplyScalar(LIFT);
    this.flag.visible = true;
  }

  clear() {
    if (this.line) {
      this.line.geometry.dispose();
      this.group.remove(this.line);
      this.line = null;
    }
    this.flag.visible = false;
  }
}
