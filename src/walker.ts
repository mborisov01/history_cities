// Човече, което ходи по повърхността на единичната сфера.
// Състояние: позиция (единичен вектор) и посока (единичен вектор, допирателен към сферата в тази точка).

import * as THREE from "three";

export type WalkInput = {
  forward: number; // -1 (назад) .. 1 (напред)
  turn: number; // -1 (наляво) .. 1 (надясно)
  run: boolean;
};

const TURN_SPEED = 2.4; // рад/сек
const RUN_FACTOR = 2.5;
const SWIM_FACTOR = 0.5;

export type MountKind = "foot" | "camel" | "horse";

type MountModel = {
  group: THREE.Group;
  /** Крака: преден ляв, преден десен, заден ляв, заден десен (въртят се около "бедрото") */
  legs: THREE.Group[];
  /** Височина на седлото (където е тазът на ездача), в единици "височина на човечето" */
  saddleY: number;
  /** Иноходство (камила: двата крака от една страна заедно) или тръс (кон: диагоналите заедно) */
  pace: boolean;
};

const mat = (color: string) => new THREE.MeshLambertMaterial({ color });

/** Капсула от точка a до точка b (за шии, крака, опашки). */
function capsuleBetween(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, Math.max(0.001, len - 2 * radius), 4, 8), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

function ellipsoid(rx: number, ry: number, rz: number, material: THREE.Material, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), material);
  mesh.scale.set(rx, ry, rz);
  mesh.position.set(x, y, z);
  return mesh;
}

/** Четирите крака: въртят се около горния си край (бедро/плешка). */
function makeLegs(group: THREE.Group, hipY: number, length: number, radius: number, dx: number, dz: number, legMat: THREE.Material, hoofMat: THREE.Material) {
  const legs: THREE.Group[] = [];
  for (const [x, z] of [[-dx, -dz], [dx, -dz], [-dx, dz], [dx, dz]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, hipY, z);
    pivot.add(capsuleBetween(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -length, 0), radius, legMat));
    const hoof = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.25, radius * 1.4, 0.06, 8), hoofMat);
    hoof.position.y = -length + 0.03;
    pivot.add(hoof);
    group.add(pivot);
    legs.push(pivot);
  }
  return legs;
}

/** Едногърба камила. Единица = височината на човечето; −Z = напред. */
function makeCamel(): MountModel {
  const g = new THREE.Group();
  const fur = mat("#c9a26a");
  const dark = mat("#a8824e");
  const pad = mat("#6d5536");
  const legs = makeLegs(g, 0.98, 0.95, 0.055, 0.16, 0.42, dark, pad);
  g.add(ellipsoid(0.3, 0.3, 0.62, fur, 0, 1.05, 0));
  g.add(ellipsoid(0.24, 0.24, 0.3, fur, 0, 1.3, 0.08)); // гърбица
  g.add(capsuleBetween(new THREE.Vector3(0, 1.08, -0.52), new THREE.Vector3(0, 1.52, -0.9), 0.09, fur)); // шия
  g.add(ellipsoid(0.11, 0.1, 0.22, fur, 0, 1.56, -1.02)); // глава
  for (const x of [-0.06, 0.06]) g.add(ellipsoid(0.025, 0.04, 0.02, dark, x, 1.66, -0.94)); // уши
  g.add(capsuleBetween(new THREE.Vector3(0, 1.1, 0.6), new THREE.Vector3(0, 0.75, 0.72), 0.025, dark)); // опашка
  // седло с черга върху гърбицата
  const blanket = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.42), mat("#b3261e"));
  blanket.position.set(0, 1.5, 0.06);
  g.add(blanket);
  return { group: g, legs, saddleY: 1.55, pace: true };
}

/** Кон. Единица = височината на човечето; −Z = напред. */
function makeHorse(): MountModel {
  const g = new THREE.Group();
  const coat = mat("#8b5a2b");
  const mane = mat("#2e1d0f");
  const hoof = mat("#1f1a16");
  const legs = makeLegs(g, 0.88, 0.86, 0.045, 0.13, 0.42, coat, hoof);
  g.add(ellipsoid(0.24, 0.27, 0.6, coat, 0, 0.98, 0));
  g.add(capsuleBetween(new THREE.Vector3(0, 1.05, -0.48), new THREE.Vector3(0, 1.5, -0.78), 0.1, coat)); // шия
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.17, 0.42), coat);
  head.position.set(0, 1.5, -0.95);
  head.rotation.x = -0.55; // муцуната надолу
  g.add(head);
  for (const x of [-0.05, 0.05]) g.add(ellipsoid(0.025, 0.06, 0.02, coat, x, 1.68, -0.82)); // уши
  g.add(capsuleBetween(new THREE.Vector3(0, 1.22, -0.5), new THREE.Vector3(0, 1.66, -0.8), 0.045, mane)); // грива
  g.add(capsuleBetween(new THREE.Vector3(0, 1.08, 0.58), new THREE.Vector3(0, 0.6, 0.78), 0.05, mane)); // опашка
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 0.38), mat("#4a2e14"));
  saddle.position.set(0, 1.26, -0.02);
  g.add(saddle);
  return { group: g, legs, saddleY: 1.3, pace: false };
}

export class Walker {
  /** Позиция върху единичната сфера. */
  position = new THREE.Vector3(0, 0, 1);
  /** Накъде гледа (допирателен вектор). */
  heading = new THREE.Vector3(0, 1, 0);
  /** Дали е във вода — тогава потъва до кръста, плува (слиза от животното) и се движи по-бавно. */
  swimming = false;
  readonly object: THREE.Group;

  private model: THREE.Group;
  private rider = new THREE.Group();
  private mounts: Record<Exclude<MountKind, "foot">, MountModel>;
  private mountKind: MountKind = "foot";
  private legL: THREE.Group;
  private legR: THREE.Group;
  private armL: THREE.Group;
  private armR: THREE.Group;
  private phase = 0;
  private sink = 0;

  /** height — височина на човечето в единици на сферата (радиус = 1). */
  constructor(height: number) {
    this.object = new THREE.Group();
    this.model = new THREE.Group();
    this.model.scale.setScalar(height);
    this.object.add(this.model);
    this.model.add(this.rider);
    this.mounts = { camel: makeCamel(), horse: makeHorse() };
    for (const m of Object.values(this.mounts)) {
      m.group.visible = false;
      this.model.add(m.group);
    }
    const skin = mat("#f2c29b");
    const shirt = mat("#e53935");
    const pants = mat("#283593");
    const shoes = mat("#3e2723");
    const hair = mat("#4e342e");

    // Модел с височина 1; локално +Y = нагоре, −Z = напред.
    const limb = (radius: number, length: number, material: THREE.Material, x: number, y: number) => {
      const pivot = new THREE.Group(); // въртим около ставата (рамо / тазобедрена)
      pivot.position.set(x, y, 0);
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length - 2 * radius, 4, 8), material);
      mesh.position.y = -length / 2;
      pivot.add(mesh);
      this.rider.add(pivot);
      return pivot;
    };

    this.legL = limb(0.07, 0.46, pants, -0.08, 0.46);
    this.legR = limb(0.07, 0.46, pants, 0.08, 0.46);
    for (const leg of [this.legL, this.legR]) {
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.18), shoes);
      shoe.position.set(0, -0.44, -0.03);
      leg.add(shoe);
    }

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.22, 4, 12), shirt);
    body.position.y = 0.65;
    body.scale.z = 0.75;
    this.rider.add(body);

    this.armL = limb(0.05, 0.38, shirt, -0.21, 0.8);
    this.armR = limb(0.05, 0.38, shirt, 0.21, 0.8);
    for (const arm of [this.armL, this.armR]) {
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), skin);
      hand.position.y = -0.38;
      arm.add(hand);
    }

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), skin);
    head.position.y = 0.96;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), hair);
    cap.position.y = 0.975;
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), skin);
    nose.position.set(0, 0.95, -0.12);
    const eyeMat = mat("#111111");
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 4), eyeMat);
    eyeL.position.set(-0.045, 0.99, -0.105);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.045;
    this.rider.add(head, cap, nose, eyeL, eyeR);
  }

  /** Пеш, на камила или на кон. */
  setMount(kind: MountKind) {
    this.mountKind = kind;
  }

  /** Обща височина (човечето или ездачът върху животното), в единици "височина на човечето". */
  get heightFactor() {
    const m = this.activeMount();
    return m ? m.saddleY + 0.55 : 1;
  }

  /** Животното, на което язди в момента (във водата слиза и плува). */
  private activeMount() {
    return this.mountKind === "foot" || this.swimming ? null : this.mounts[this.mountKind];
  }

  /** Слага човечето на дадена ширина/дължина, с поглед на север. */
  placeAt(position: THREE.Vector3) {
    this.position.copy(position).normalize();
    const north = new THREE.Vector3(0, 1, 0);
    this.heading.copy(north).addScaledVector(this.position, -north.dot(this.position));
    if (this.heading.lengthSq() < 1e-8) this.heading.set(0, 0, -1); // на полюса
    this.heading.normalize();
    this.syncObject();
  }

  /**
   * Придвижване за dt секунди. speed е в радиани/сек (1 рад ≈ 6371 км).
   * Ходенето е въртене на позицията и посоката около оста position × heading.
   */
  update(dt: number, input: WalkInput, speed: number) {
    if (input.turn) {
      this.heading.applyAxisAngle(this.position, -input.turn * TURN_SPEED * dt);
    }
    let moving = 0;
    if (input.forward) {
      const v = speed * (input.run ? RUN_FACTOR : 1) * (this.swimming ? SWIM_FACTOR : 1);
      const axis = new THREE.Vector3().crossVectors(this.position, this.heading).normalize();
      const angle = input.forward * v * dt;
      this.position.applyAxisAngle(axis, angle).normalize();
      this.heading.applyAxisAngle(axis, angle);
      moving = input.forward * (input.run ? 1.6 : 1);
    }
    // Поддържаме посоката строго допирателна (натрупани грешки от закръгляне).
    this.heading.addScaledVector(this.position, -this.heading.dot(this.position)).normalize();

    // Анимация: махане на ръце и крака при ходене, плуване във водата, езда.
    const mount = this.activeMount();
    for (const m of Object.values(this.mounts)) m.group.visible = m === mount;
    if (moving) this.phase += dt * (mount ? 7 : 9) * Math.abs(moving);
    const swing = moving ? Math.sin(this.phase) * 0.7 : 0;
    const ease = 1 - Math.pow(0.001, dt);
    const lerpRot = (g: THREE.Group, target: number) => (g.rotation.x += (target - g.rotation.x) * ease);
    this.rider.position.y = 0;
    this.legL.rotation.z = 0;
    this.legR.rotation.z = 0;
    if (mount) {
      // ездач: седнал, краката от двете страни, ръцете напред към юздите; леко подскача
      this.rider.position.y = mount.saddleY - 0.46 + (moving ? Math.abs(Math.sin(this.phase)) * 0.04 : 0);
      lerpRot(this.legL, 1.25);
      lerpRot(this.legR, 1.25);
      this.legL.rotation.z = -0.35;
      this.legR.rotation.z = 0.35;
      lerpRot(this.armL, 0.9);
      lerpRot(this.armR, 0.9);
      const legSwing = moving ? Math.sin(this.phase) * 0.55 : 0;
      const [fl, fr, bl, br] = mount.legs;
      // иноходство: ляв преден+ляв заден заедно; тръс: ляв преден+десен заден заедно
      lerpRot(fl, legSwing);
      lerpRot(fr, -legSwing);
      lerpRot(bl, mount.pace ? legSwing : -legSwing);
      lerpRot(br, mount.pace ? -legSwing : legSwing);
    } else if (this.swimming) {
      // кроул: ръцете се въртят напълно, краката леко ритат
      const stroke = moving ? this.phase : this.phase + dt;
      this.phase = stroke;
      this.armL.rotation.x = -stroke;
      this.armR.rotation.x = -stroke - Math.PI;
      lerpRot(this.legL, Math.sin(stroke * 2) * 0.3);
      lerpRot(this.legR, -Math.sin(stroke * 2) * 0.3);
    } else {
      lerpRot(this.legL, swing);
      lerpRot(this.legR, -swing);
      lerpRot(this.armL, -swing);
      lerpRot(this.armR, swing);
    }
    this.sink += ((this.swimming ? 0.55 : 0) - this.sink) * ease;
    this.model.position.y = -this.sink * this.model.scale.y;

    this.syncObject();
  }

  private syncObject() {
    const up = this.position;
    const back = this.heading.clone().negate();
    const right = new THREE.Vector3().crossVectors(this.heading, up);
    this.object.position.copy(up);
    this.object.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, back));
  }
}
