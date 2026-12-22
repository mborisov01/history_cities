// Hidden places around Mesopotamia, Egypt, the Levant and northern Arabia: oases, tribes, off-road merchants,
// small settlements and desert wells.
//
// Three distances:  SENSE_KM — you sense something nearby (hint with the direction);
//                  SEE_KM   — you spot it: it appears on the map (XP);
//                  ENTER_KM — you enter it: reward and a window with a description.

import * as THREE from "three";
import { labelSprite, latLonToVec } from "./cityLayer";

export type HiddenKind = "oasis" | "tribe" | "trader" | "settlement" | "well";

export type HiddenPlace = {
  id: string;
  kind: HiddenKind;
  name: string;
  lat: number;
  lon: number;
  description: string;
};

export const HIDDEN_KINDS: Record<HiddenKind, { icon: string; title: string; color: string; sense: string }> = {
  oasis: { icon: "🌴", title: "Оазис", color: "#3fb6a8", sense: "Птиците летят натам — наблизо има вода" },
  tribe: { icon: "⛺", title: "Племе", color: "#b0743b", sense: "Виждаш дим от лагер" },
  trader: { icon: "🐫", title: "Търговец", color: "#d9a520", sense: "Чуваш звънци на керван" },
  settlement: { icon: "🏘️", title: "Селище", color: "#c98f5a", sense: "Виждаш стада и обработени ниви" },
  well: { icon: "⛲", title: "Кладенец", color: "#6fa8dc", sense: "Следи от кервани водят натам" },
};

export const SENSE_KM = 120;
export const SEE_KM = 50;
export const ENTER_KM = 15;

const EARTH_RADIUS_KM = 6371;

const p = (id: string, kind: HiddenKind, name: string, lat: number, lon: number, description: string): HiddenPlace => ({
  id,
  kind,
  name,
  lat,
  lon,
  description,
});

export const HIDDEN_PLACES: HiddenPlace[] = [
  // ---------- Oases ----------
  p("siwa", "oasis", "Сива", 29.2, 25.52, "Оазисът на Амон в Западната пустиня. Тук Александър Велики посещава прочутия оракул (331 пр.н.е.)."),
  p("bahariya", "oasis", "Бахария", 28.35, 28.86, "Оазис в Западната пустиня, известен с гробниците на „златните мумии“ от гръко-римската епоха."),
  p("dakhla", "oasis", "Дахла", 25.5, 29.0, "Голям оазис, населен още от праисторията, на керванния път към Судан."),
  p("kharga", "oasis", "Харга", 25.44, 30.55, "Най-южният голям оазис на Египет, на „Пътя на четиридесетте дни“ (Дарб ел-Арбаин)."),
  p("faiyum", "oasis", "Фаюм", 29.31, 30.84, "Плодородна низина край езерото Моерис, напоявана с канал от Нил още при фараоните."),
  p("jericho", "oasis", "Йерихон", 31.87, 35.44, "Извор в долината на Йордан — едно от най-старите населени места на Земята (ок. 9000 пр.н.е.)."),
  p("tayma", "oasis", "Тайма", 27.63, 38.55, "Оазис в Северна Арабия. Вавилонският цар Набонид живее тук десет години (VI в. пр.н.е.)."),
  p("dumah", "oasis", "Думат ал-Джандал", 29.81, 39.87, "Оазис в края на пустинята Нефуд, споменат в асирийските надписи като Адуму."),
  p("azraq", "oasis", "Азрак", 31.83, 36.82, "Единственият постоянен източник на вода в източната пустиня на днешна Йордания."),
  p("ahsa", "oasis", "Ал-Ахса", 25.38, 49.59, "Един от най-големите оазиси в света — хиляди извори и палмови горички до Персийския залив."),

  // ---------- Tribes ----------
  p("martu", "tribe", "Аморейски скотовъдци (марту)", 35.2, 39.4, "Полуномадите от планината Бишри. От тях по-късно произлиза династията на Хамурапи."),
  p("suteans", "tribe", "Сутеи", 33.8, 40.5, "Номади от Сирийската пустиня, често споменавани в писмата от Мари."),
  p("shasu", "tribe", "Шасу", 30.3, 34.6, "Номади-скотовъдци от египетските надписи, бродещи между Синай и Ханаан."),
  p("medjay", "tribe", "Меджаи", 25.2, 33.6, "Номади от Източната пустиня, по-късно прочути като египетска пустинна стража."),
  p("tehenu", "tribe", "Техену (либийци)", 30.0, 27.5, "Либийски племена западно от Делтата — търгуват и воюват с Египет."),
  p("nafud", "tribe", "Номади от Нефуд", 28.5, 41.5, "Камилари от червените пясъци на Нефуд в Северна Арабия."),
  p("gutians", "tribe", "Гутии", 35.0, 45.6, "Планинско племе от Загрос, което около 2150 пр.н.е. слага край на Акадската империя."),

  // ---------- Off-road merchants ----------
  p("timna", "trader", "Медните мини в Тимна", 29.78, 34.98, "Египетски и мидиански миньори добиват мед тук още от IV хил. пр.н.е."),
  p("serabit", "trader", "Тюркоазените мини (Серабит ел-Хадим)", 29.04, 33.46, "Египетски храм на Хатор при мините. Тук са най-ранните протосинайски надписи — предшественици на азбуката."),
  p("gawasis", "trader", "Пристанът за Пунт (Мерса Гавасис)", 26.55, 34.04, "Пристан на Червено море, откъдето египетските кораби тръгват към страната Пунт за тамян и злато."),
  p("khabur", "trader", "Керван по Хабур", 36.5, 40.9, "Керванска стоянка в долината на Хабур, на пътя между Месопотамия и Анадола."),
  p("hit", "trader", "Битумът на Хит", 33.64, 42.83, "Извори на битум край Ефрат. С него се лепят тухли и се уплътняват лодки в цяла Месопотамия."),
  p("dilmun", "trader", "Търговец от Дилмун", 26.55, 50.0, "Дилмун (днешен Бахрейн) е посредникът в търговията между Месопотамия и долината на Инд."),

  // ---------- Settlements: Sumer and Akkad ----------
  p("eridu", "settlement", "Ериду", 30.82, 45.99, "Според шумерите — първият град на света, „където царската власт слязла от небето“. Храмът на бог Енки е строен отново и отново от VI хил. пр.н.е."),
  p("larsa", "settlement", "Ларса", 31.28, 45.85, "Град на бога на Слънцето Уту. През XX–XVIII в. пр.н.е. води дълги войни с Исин, докато Хамурапи не го завладява."),
  p("nippur", "settlement", "Нипур", 32.13, 45.23, "Свещеният град на Енлил — религиозният център на Шумер. Тук са намерени хиляди литературни плочки."),
  p("isin", "settlement", "Исин", 31.88, 45.27, "Столица на династия, която наследява Ур около 2000 пр.н.е. Покровител е богинята на лечението Гула."),
  p("shuruppak", "settlement", "Шурупак", 31.78, 45.51, "Градът на Утнапищим — героят, оцелял след Потопа в „Епоса за Гилгамеш“."),
  p("umma", "settlement", "Умма", 31.66, 45.88, "Вечният съперник на Лагаш. Войната им за плодородните поля е описана на „Стелата на лешоядите“."),
  p("sippar", "settlement", "Сипар", 33.06, 44.25, "Град на бога на Слънцето Шамаш, с прочута библиотека от плочки в храма му."),
  p("eshnunna", "settlement", "Ешнуна", 33.48, 44.73, "Град в долината на Дияла. Законите на Ешнуна са по-стари от Кодекса на Хамурапи."),

  // ---------- Settlements: Egypt ----------
  p("heliopolis", "settlement", "Хелиополис", 30.13, 31.31, "Градът на бог Ра. Тук е обелискът на Сенусерт I — най-старият, който още стои на мястото си."),
  p("sais", "settlement", "Саис", 30.97, 30.77, "Град на богинята Нейт в Делтата и столица на XXVI династия (VII–VI в. пр.н.е.)."),
  p("tanis", "settlement", "Танис", 30.97, 31.88, "Столица в Делтата през XXI–XXII династия. Тук са намерени непокътнатите сребърни ковчези на фараоните."),
  p("benihasan", "settlement", "Бени Хасан", 27.93, 30.88, "Скални гробници на номарси от Средното царство, с рисунки на борци и на пристигащи ханаанци."),
  p("amarna", "settlement", "Амарна", 27.65, 30.9, "Ахетатон — новата столица на фараона Ехнатон и неговия бог Атон (XIV в. пр.н.е.)."),
  p("dendera", "settlement", "Дендера", 26.14, 32.67, "Храмът на Хатор с прочутия зодиак от Дендера на тавана."),
  p("nekhen", "settlement", "Йераконполис", 25.1, 32.78, "Нехен — един от първите градове на Египет. Тук е намерена палетата на Нармер, обединителя на страната."),
];

// ---------- Wells: scattered across the deserts (generated) ----------

/** Deterministic pseudo-random numbers (the same world on every run). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x6d2b79f5) >>> 0;
    s = Math.imul(s ^ (s >>> 13), 3266489909) >>> 0;
    return ((s ^ (s >>> 16)) >>> 0) / 4294967296;
  };
}

/**
 * Wells in the deserts of Egypt, Arabia and Syria — one per ~1.5°, only on desert land
 * and at least 60 km away from cities and other hidden places.
 */
export function generateWells(isDesert: (lat: number, lon: number) => boolean, avoid: { lat: number; lon: number }[]): HiddenPlace[] {
  const wells: HiddenPlace[] = [];
  const far = (lat: number, lon: number) =>
    [...avoid, ...wells].every((o) => latLonToVec(lat, lon).angleTo(latLonToVec(o.lat, o.lon)) * EARTH_RADIUS_KM >= 60);
  for (let lat = 20; lat < 38; lat += 1.5) {
    for (let lon = 24; lon < 52; lon += 1.5) {
      const r = rng(Math.round(lat * 1000) * 7919 + Math.round(lon * 1000));
      const wl = lat + r() * 1.5;
      const wn = lon + r() * 1.5;
      if (!isDesert(wl, wn) || !far(wl, wn)) continue;
      wells.push(p(`well-${wl.toFixed(2)}-${wn.toFixed(2)}`, "well", "Кладенец", wl, wn, "Стар кладенец на керванен път. Малко вода за меховете — и знак, че тук минават хора."));
    }
  }
  return wells;
}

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

function propsFor(kind: HiddenKind) {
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
    [[0, 0, 2.2, 1.6], [2.8, 1.5, 1.6, 1.2], [-2.6, 1.8, 1.8, 1.3], [1.5, -2.8, 1.5, 1.1], [-2, -2.4, 1.7, 1.2]].forEach(([x, z, s, h]) => {
      const house = new THREE.Mesh(new THREE.BoxGeometry(s, h, s), mat("#d8b888"));
      house.position.set(x, h / 2, z);
      g.add(house);
    });
    const tower = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.6, 1.1), mat("#c9a26a")); // temple / tower
    tower.position.set(0, 2.9, 0);
    g.add(tower);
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

type Marker = { place: HiddenPlace; center: THREE.Vector3; group: THREE.Group; label: THREE.Sprite };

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
      const props = propsFor(place.kind);
      props.scale.setScalar(1 / EARTH_RADIUS_KM);
      props.position.copy(center);
      props.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, center, north.clone().negate()));
      g.add(props);
      const label = labelSprite(`${kind.icon} ${place.name}`, this.worldScale);
      label.position.copy(center).multiplyScalar(1 + 6 / EARTH_RADIUS_KM);
      g.add(label);
      g.visible = false;
      this.group.add(g);
      this.markers.push({ place, center, group: g, label });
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

  /** Shows only the discovered ones; names — when the camera is low enough and the place faces it. */
  update(isDiscovered: (place: HiddenPlace) => boolean, cameraPos: THREE.Vector3) {
    const altitudeKm = (cameraPos.length() - 1) * EARTH_RADIUS_KM;
    for (const m of this.markers) {
      m.group.visible = isDiscovered(m.place);
      m.label.visible = altitudeKm < 2500 && m.center.dot(cameraPos) > 1.0005;
    }
  }
}
