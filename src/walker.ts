// Човече, което се движи по повърхността на единичната сфера — пеш, на животно, с кораб или машина.
// Състояние: позиция (единичен вектор) и посока (единичен вектор, допирателен към сферата в тази точка).

import * as THREE from "three";
import type { TransportKind } from "./game";

export type WalkInput = {
  forward: number; // -1 (назад) .. 1 (напред)
  turn: number; // -1 (наляво) .. 1 (надясно)
  run: boolean;
};

const TURN_SPEED = 2.4; // рад/сек
const RUN_FACTOR = 2.5;

/** Модел на превозно средство. Единица = височината на човечето; −Z = напред. */
type VehicleModel = {
  group: THREE.Group;
  /** Как стои ездачът: седнал (животни), прав (кораби) или не се вижда (машини). */
  rider: "seated" | "standing" | "hidden";
  riderY: number; // таз (седнал) или стъпала (прав)
  riderZ: number;
  height: number; // обща височина — за маркера над главата
  legs?: THREE.Group[]; // животни: преден ляв, преден десен, заден ляв, заден десен
  pace?: boolean; // иноходство (камила) или тръс (кон)
  oars?: THREE.Group[];
  wheels?: THREE.Object3D[];
  propeller?: THREE.Object3D;
  floats?: boolean; // полюшва се на вълните
  fly?: number; // височина на полета
};

const mat = (color: string) => new THREE.MeshLambertMaterial({ color });

/** Капсула от точка a до точка b (шии, крака, мачти, весла). */
function capsuleBetween(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, Math.max(0.001, len - 2 * radius), 4, 8), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function ellipsoid(rx: number, ry: number, rz: number, material: THREE.Material, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), material);
  mesh.scale.set(rx, ry, rz);
  mesh.position.set(x, y, z);
  return mesh;
}

function box(w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  return mesh;
}

/** Колело (ос по X), което се върти около оста си. */
function wheel(radius: number, width: number, material: THREE.Material, x: number, y: number, z: number) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 14), material);
  tire.rotation.z = Math.PI / 2;
  pivot.add(tire);
  const spoke = new THREE.Mesh(new THREE.BoxGeometry(width * 1.1, radius * 1.6, radius * 0.25), mat("#888888"));
  pivot.add(spoke); // спица — за да се вижда въртенето
  return pivot;
}

// ---------- Животни ----------

/** Четирите крака: въртят се около горния си край (бедро/плешка). */
function makeLegs(group: THREE.Group, hipY: number, length: number, radius: number, dx: number, dz: number, legMat: THREE.Material, hoofMat: THREE.Material) {
  const legs: THREE.Group[] = [];
  for (const [x, z] of [[-dx, -dz], [dx, -dz], [-dx, dz], [dx, dz]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, hipY, z);
    pivot.add(capsuleBetween(v(0, 0, 0), v(0, -length, 0), radius, legMat));
    const hoof = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.25, radius * 1.4, 0.06, 8), hoofMat);
    hoof.position.y = -length + 0.03;
    pivot.add(hoof);
    group.add(pivot);
    legs.push(pivot);
  }
  return legs;
}

function makeCamel(): VehicleModel {
  const g = new THREE.Group();
  const fur = mat("#c9a26a");
  const dark = mat("#a8824e");
  const legs = makeLegs(g, 0.98, 0.95, 0.055, 0.16, 0.42, dark, mat("#6d5536"));
  g.add(ellipsoid(0.3, 0.3, 0.62, fur, 0, 1.05, 0));
  g.add(ellipsoid(0.24, 0.24, 0.3, fur, 0, 1.3, 0.08)); // гърбица
  g.add(capsuleBetween(v(0, 1.08, -0.52), v(0, 1.52, -0.9), 0.09, fur)); // шия
  g.add(ellipsoid(0.11, 0.1, 0.22, fur, 0, 1.56, -1.02)); // глава
  for (const x of [-0.06, 0.06]) g.add(ellipsoid(0.025, 0.04, 0.02, dark, x, 1.66, -0.94)); // уши
  g.add(capsuleBetween(v(0, 1.1, 0.6), v(0, 0.75, 0.72), 0.025, dark)); // опашка
  g.add(box(0.5, 0.05, 0.42, mat("#b3261e"), 0, 1.5, 0.06)); // черга
  return { group: g, rider: "seated", riderY: 1.55, riderZ: 0, height: 2.1, legs, pace: true };
}

function makeHorse(): VehicleModel {
  const g = new THREE.Group();
  const coat = mat("#8b5a2b");
  const mane = mat("#2e1d0f");
  const legs = makeLegs(g, 0.88, 0.86, 0.045, 0.13, 0.42, coat, mat("#1f1a16"));
  g.add(ellipsoid(0.24, 0.27, 0.6, coat, 0, 0.98, 0));
  g.add(capsuleBetween(v(0, 1.05, -0.48), v(0, 1.5, -0.78), 0.1, coat)); // шия
  const head = box(0.15, 0.17, 0.42, coat, 0, 1.5, -0.95);
  head.rotation.x = -0.55; // муцуната надолу
  g.add(head);
  for (const x of [-0.05, 0.05]) g.add(ellipsoid(0.025, 0.06, 0.02, coat, x, 1.68, -0.82)); // уши
  g.add(capsuleBetween(v(0, 1.22, -0.5), v(0, 1.66, -0.8), 0.045, mane)); // грива
  g.add(capsuleBetween(v(0, 1.08, 0.58), v(0, 0.6, 0.78), 0.05, mane)); // опашка
  g.add(box(0.36, 0.06, 0.38, mat("#4a2e14"), 0, 1.26, -0.02)); // седло
  return { group: g, rider: "seated", riderY: 1.3, riderZ: 0, height: 1.85, legs, pace: false };
}

// ---------- Кораби ----------

/** Платноходна лодка от бронзовата епоха (като египетските и месопотамските). */
function makeBoat(): VehicleModel {
  const g = new THREE.Group();
  const reed = mat("#b8925a");
  const dark = mat("#5b3a1a");
  g.add(ellipsoid(0.32, 0.2, 1.15, reed, 0, 0.02, 0)); // корпус
  g.add(capsuleBetween(v(0, 0.1, -1.0), v(0, 0.5, -1.3), 0.06, reed)); // извит нос
  g.add(capsuleBetween(v(0, 0.1, 1.0), v(0, 0.5, 1.3), 0.06, reed)); // извита кърма
  g.add(box(0.5, 0.04, 1.4, dark, 0, 0.18, 0)); // палуба
  g.add(capsuleBetween(v(0, 0.18, -0.25), v(0, 1.6, -0.25), 0.03, dark)); // мачта
  g.add(box(0.85, 0.95, 0.02, mat("#efe3c2"), 0, 1.05, -0.25)); // платно
  return { group: g, rider: "standing", riderY: 0.2, riderZ: 0.45, height: 1.6, floats: true };
}

/** Финикийска галера: квадратно платно с ивица и весла от двете страни. */
function makeGalley(): VehicleModel {
  const g = new THREE.Group();
  const wood = mat("#7a4a22");
  const dark = mat("#4b2c12");
  g.add(ellipsoid(0.45, 0.28, 1.5, wood, 0, 0.02, 0)); // корпус
  g.add(box(0.72, 0.06, 2.3, dark, 0, 0.25, 0)); // палуба
  g.add(capsuleBetween(v(0, 0.2, -1.4), v(0, 0.6, -1.75), 0.06, dark)); // нос
  g.add(capsuleBetween(v(0, 0.25, 1.4), v(0, 0.85, 1.6), 0.06, dark)); // извита кърма
  g.add(capsuleBetween(v(0, 0.25, -0.1), v(0, 2.1, -0.1), 0.04, dark)); // мачта
  g.add(box(1.4, 0.95, 0.02, mat("#efe3c2"), 0, 1.5, -0.1)); // платно
  g.add(box(1.42, 0.16, 0.03, mat("#7a1f5c"), 0, 1.5, -0.1)); // пурпурна ивица
  const oars: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.42, 0.22, -0.8 + i * 0.4);
      pivot.add(capsuleBetween(v(0, 0, 0), v(side * 0.7, -0.35, 0), 0.02, wood));
      pivot.userData.side = side;
      g.add(pivot);
      oars.push(pivot);
    }
  }
  return { group: g, rider: "standing", riderY: 0.28, riderZ: 0.9, height: 2.2, oars, floats: true };
}

/** Каравела: две мачти, бели платна с червен кръст, висока кърма. */
function makeCaravel(): VehicleModel {
  const g = new THREE.Group();
  const wood = mat("#6b4120");
  const dark = mat("#3f2410");
  const sail = mat("#f4efe2");
  const red = mat("#b3261e");
  g.add(ellipsoid(0.55, 0.38, 1.6, wood, 0, 0.05, 0)); // корпус
  g.add(box(0.9, 0.08, 2.4, dark, 0, 0.38, 0)); // палуба
  g.add(box(0.9, 0.35, 0.6, wood, 0, 0.6, 1.0)); // кърмова надстройка
  g.add(box(0.7, 0.2, 0.4, wood, 0, 0.5, -1.0)); // носова надстройка
  for (const [z, h] of [[-0.45, 2.5], [0.45, 2.1]]) {
    g.add(capsuleBetween(v(0, 0.38, z), v(0, h, z), 0.045, dark)); // мачта
    const s = box(1.3, (h - 0.9) * 0.75, 0.02, sail, 0, 0.6 + (h - 0.6) / 2 + 0.15, z);
    g.add(s);
    g.add(box(0.12, (h - 0.9) * 0.6, 0.03, red, 0, s.position.y, z)); // кръст — вертикала
    g.add(box(0.75, 0.12, 0.03, red, 0, s.position.y + 0.08, z)); // кръст — хоризонтала
  }
  return { group: g, rider: "standing", riderY: 0.42, riderZ: -0.2, height: 2.6, floats: true };
}

/** Параход: черен корпус с червено дъно, бяла надстройка и комин. */
function makeSteamship(): VehicleModel {
  const g = new THREE.Group();
  g.add(box(0.85, 0.45, 2.8, mat("#1e1e22"), 0, 0.1, 0)); // корпус
  g.add(box(0.86, 0.12, 2.82, mat("#9e1b1b"), 0, -0.1, 0)); // червено дъно (водолиния)
  const bow = box(0.6, 0.45, 0.6, mat("#1e1e22"), 0, 0.1, -1.55);
  bow.rotation.y = Math.PI / 4; // заострен нос
  g.add(bow);
  g.add(box(0.75, 0.05, 2.7, mat("#8a6a4a"), 0, 0.35, 0)); // палуба
  g.add(box(0.6, 0.45, 1.1, mat("#f2f2ee"), 0, 0.6, 0.35)); // надстройка
  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.7, 14), mat("#1a1a1a"));
  funnel.position.set(0, 1.15, 0.3);
  g.add(funnel);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.12, 14), mat("#c0392b"));
  band.position.set(0, 1.35, 0.3);
  g.add(band);
  return { group: g, rider: "standing", riderY: 0.37, riderZ: -0.85, height: 1.6, floats: true };
}

// ---------- Машини ----------

/** Парен локомотив. */
function makeTrain(): VehicleModel {
  const g = new THREE.Group();
  const black = mat("#1c1c1c");
  const red = mat("#9e1b1b");
  const boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.4, 16), black);
  boiler.rotation.x = Math.PI / 2;
  boiler.position.set(0, 0.65, -0.25);
  g.add(boiler);
  g.add(box(0.75, 0.85, 0.65, red, 0, 0.8, 0.75)); // кабина
  g.add(box(0.85, 0.06, 0.75, black, 0, 1.25, 0.75)); // покрив
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.45, 12), black);
  chimney.position.set(0, 1.1, -0.7);
  g.add(chimney);
  g.add(box(0.8, 0.12, 2.0, black, 0, 0.32, 0.1)); // рама
  const cow = box(0.7, 0.25, 0.25, red, 0, 0.25, -1.05); // „решетка за крави“
  cow.rotation.x = 0.6;
  g.add(cow);
  const wheels: THREE.Object3D[] = [];
  for (const x of [-0.38, 0.38]) {
    for (const z of [-0.55, 0, 0.55]) {
      const w = wheel(0.22, 0.08, red, x, 0.22, z);
      g.add(w);
      wheels.push(w);
    }
  }
  return { group: g, rider: "hidden", riderY: 0, riderZ: 0, height: 1.35, wheels };
}

/** Автомобил от първата половина на XX в. */
function makeCar(): VehicleModel {
  const g = new THREE.Group();
  const paint = mat("#b3261e");
  g.add(box(0.9, 0.32, 1.9, paint, 0, 0.42, 0)); // каросерия
  g.add(box(0.8, 0.36, 0.95, mat("#2b2b2b"), 0, 0.76, 0.2)); // кабина
  g.add(box(0.82, 0.28, 0.9, mat("#9fc3d8"), 0, 0.76, 0.2)); // стъкла
  for (const x of [-0.3, 0.3]) g.add(ellipsoid(0.07, 0.07, 0.03, mat("#ffe27a"), x, 0.45, -0.96)); // фарове
  const wheels: THREE.Object3D[] = [];
  for (const x of [-0.46, 0.46]) {
    for (const z of [-0.62, 0.62]) {
      const w = wheel(0.21, 0.14, mat("#151515"), x, 0.21, z);
      g.add(w);
      wheels.push(w);
    }
  }
  return { group: g, rider: "hidden", riderY: 0, riderZ: 0, height: 1.0, wheels };
}

/** Витлов самолет. */
function makePlane(): VehicleModel {
  const g = new THREE.Group();
  const silver = mat("#c9ced6");
  g.add(capsuleBetween(v(0, 0, 1.2), v(0, 0, -1.2), 0.25, silver)); // фюзелаж
  g.add(box(3.0, 0.06, 0.6, silver, 0, 0, -0.1)); // крила
  g.add(box(1.0, 0.05, 0.35, silver, 0, 0.05, 1.05)); // хоризонтален стабилизатор
  g.add(box(0.06, 0.5, 0.4, mat("#b3261e"), 0, 0.3, 1.05)); // вертикален кил
  g.add(ellipsoid(0.18, 0.13, 0.3, mat("#2c3e50"), 0, 0.2, -0.4)); // пилотска кабина
  const propeller = new THREE.Group();
  propeller.position.set(0, 0, -1.3);
  propeller.add(box(0.08, 0.95, 0.03, mat("#222222"), 0, 0, 0));
  propeller.add(box(0.95, 0.08, 0.03, mat("#222222"), 0, 0, 0));
  g.add(propeller);
  return { group: g, rider: "hidden", riderY: 0, riderZ: 0, height: 2.2, propeller, fly: 1.4 };
}

// ---------- Човечето ----------

export class Walker {
  /** Позиция върху единичната сфера. */
  position = new THREE.Vector3(0, 0, 1);
  /** Накъде гледа (допирателен вектор). */
  heading = new THREE.Vector3(0, 1, 0);
  /** Дали е на кораб (във вода). */
  onWater = false;
  readonly object: THREE.Group;

  private model: THREE.Group;
  private rider = new THREE.Group();
  private vehicles: Partial<Record<TransportKind, VehicleModel>>;
  private kind: TransportKind = "foot";
  private legL: THREE.Group;
  private legR: THREE.Group;
  private armL: THREE.Group;
  private armR: THREE.Group;
  private phase = 0;
  private clock = 0;

  /** height — височина на човечето в единици на сферата (радиус = 1). */
  constructor(height: number) {
    this.object = new THREE.Group();
    this.model = new THREE.Group();
    this.model.scale.setScalar(height);
    this.object.add(this.model);
    this.model.add(this.rider);
    this.vehicles = {
      camel: makeCamel(),
      horse: makeHorse(),
      boat: makeBoat(),
      galley: makeGalley(),
      caravel: makeCaravel(),
      steamship: makeSteamship(),
      train: makeTrain(),
      car: makeCar(),
      plane: makePlane(),
    };
    for (const m of Object.values(this.vehicles)) {
      m.group.visible = false;
      this.model.add(m.group);
    }

    const skin = mat("#f2c29b");
    const shirt = mat("#e53935");
    const pants = mat("#283593");
    const shoes = mat("#3e2723");
    const hair = mat("#4e342e");

    // Човечето: височина 1; локално +Y = нагоре, −Z = напред.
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

  /** С какво се движи в момента (пеш, плуване, животно, кораб, машина). */
  setTransport(kind: TransportKind) {
    this.kind = kind;
  }

  /** Обща височина (с превозното средство), в единици "височина на човечето". */
  get heightFactor() {
    const m = this.vehicles[this.kind];
    return m ? m.height + (m.fly ?? 0) : 1;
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
   * Придвижване за dt секунди. speed е в радиани/сек (1 рад ≈ 6371 км) — вече съобразена
   * с превозното средство и терена.
   */
  update(dt: number, input: WalkInput, speed: number) {
    this.clock += dt;
    if (input.turn) {
      this.heading.applyAxisAngle(this.position, -input.turn * TURN_SPEED * dt);
    }
    let moving = 0;
    if (input.forward) {
      const axis = new THREE.Vector3().crossVectors(this.position, this.heading).normalize();
      const angle = input.forward * speed * (input.run ? RUN_FACTOR : 1) * dt;
      this.position.applyAxisAngle(axis, angle).normalize();
      this.heading.applyAxisAngle(axis, angle);
      moving = input.forward * (input.run ? 1.6 : 1);
    }
    // Поддържаме посоката строго допирателна (натрупани грешки от закръгляне).
    this.heading.addScaledVector(this.position, -this.heading.dot(this.position)).normalize();

    this.animate(dt, moving);
    this.syncObject();
  }

  private animate(dt: number, moving: number) {
    const vehicle = this.vehicles[this.kind];
    for (const m of Object.values(this.vehicles)) m.group.visible = m === vehicle;
    if (moving) this.phase += dt * (vehicle ? 7 : 9) * Math.abs(moving);
    const swing = moving ? Math.sin(this.phase) * 0.7 : 0;
    const ease = 1 - Math.pow(0.001, dt);
    const lerpRot = (g: THREE.Object3D, target: number) => (g.rotation.x += (target - g.rotation.x) * ease);

    // Ездачът
    this.rider.visible = !vehicle || vehicle.rider !== "hidden";
    this.rider.position.set(0, 0, 0);
    this.legL.rotation.z = 0;
    this.legR.rotation.z = 0;
    if (vehicle?.rider === "seated") {
      this.rider.position.set(0, vehicle.riderY - 0.46 + (moving ? Math.abs(Math.sin(this.phase)) * 0.04 : 0), vehicle.riderZ);
      lerpRot(this.legL, 1.25);
      lerpRot(this.legR, 1.25);
      this.legL.rotation.z = -0.35;
      this.legR.rotation.z = 0.35;
      lerpRot(this.armL, 0.9);
      lerpRot(this.armR, 0.9);
    } else if (vehicle?.rider === "standing") {
      this.rider.position.set(0, vehicle.riderY, vehicle.riderZ);
      lerpRot(this.legL, 0);
      lerpRot(this.legR, 0);
      lerpRot(this.armL, 0.15);
      lerpRot(this.armR, 0.15);
    } else if (!vehicle) {
      lerpRot(this.legL, swing);
      lerpRot(this.legR, -swing);
      lerpRot(this.armL, -swing);
      lerpRot(this.armR, swing);
    }

    // Превозното средство
    if (vehicle) {
      vehicle.group.position.set(0, vehicle.fly ?? 0, 0);
      vehicle.group.rotation.set(0, 0, 0);
      if (vehicle.legs) {
        const legSwing = moving ? Math.sin(this.phase) * 0.55 : 0;
        const [fl, fr, bl, br] = vehicle.legs;
        // иноходство: ляв преден+ляв заден заедно; тръс: ляв преден+десен заден заедно
        lerpRot(fl, legSwing);
        lerpRot(fr, -legSwing);
        lerpRot(bl, vehicle.pace ? legSwing : -legSwing);
        lerpRot(br, vehicle.pace ? -legSwing : legSwing);
      }
      if (vehicle.oars) {
        const stroke = moving ? Math.sin(this.phase * 0.8) * 0.45 : 0;
        for (const oar of vehicle.oars) oar.rotation.y += (stroke * oar.userData.side - oar.rotation.y) * ease;
      }
      if (vehicle.wheels && moving) for (const w of vehicle.wheels) w.rotation.x -= dt * 12 * moving;
      if (vehicle.propeller) vehicle.propeller.rotation.z += dt * 25;
      if (vehicle.floats) {
        // полюшване на вълните
        vehicle.group.rotation.z = Math.sin(this.clock * 1.4) * 0.05;
        vehicle.group.rotation.x = Math.sin(this.clock * 1.1 + 1) * 0.025;
        vehicle.group.position.y = Math.sin(this.clock * 1.7) * 0.03;
        this.rider.position.y += vehicle.group.position.y;
      }
    }
  }

  private syncObject() {
    const up = this.position;
    const back = this.heading.clone().negate();
    const right = new THREE.Vector3().crossVectors(this.heading, up);
    this.object.position.copy(up);
    this.object.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, back));
  }
}
