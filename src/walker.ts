// Човече, което ходи по повърхността на единичната сфера.
// Състояние: позиция (единичен вектор) и посока (единичен вектор, допирателен към сферата в тази точка).

import * as THREE from "three";

export type WalkInput = {
  forward: number; // -1 (назад) .. 1 (напред)
  turn: number; // -1 (наляво) .. 1 (надясно)
  run: boolean;
};

const TURN_SPEED = 2.4; // рад/сек
const RUN_FACTOR = 3;
const SWIM_FACTOR = 0.5;

export class Walker {
  /** Позиция върху единичната сфера. */
  position = new THREE.Vector3(0, 0, 1);
  /** Накъде гледа (допирателен вектор). */
  heading = new THREE.Vector3(0, 1, 0);
  /** Дали е във вода — тогава потъва до кръста и се движи по-бавно. */
  swimming = false;
  readonly object: THREE.Group;

  private model: THREE.Group;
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

    const mat = (color: string) => new THREE.MeshLambertMaterial({ color });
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
      this.model.add(pivot);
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
    this.model.add(body);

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
    this.model.add(head, cap, nose, eyeL, eyeR);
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

    // Анимация: махане на ръце и крака при ходене, плуване във водата.
    if (moving) this.phase += dt * 9 * Math.abs(moving);
    const swing = moving ? Math.sin(this.phase) * 0.7 : 0;
    const ease = 1 - Math.pow(0.001, dt);
    const lerpRot = (g: THREE.Group, target: number) => (g.rotation.x += (target - g.rotation.x) * ease);
    if (this.swimming) {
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
