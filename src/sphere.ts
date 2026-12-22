import * as THREE from "three";
import ThreeGlobe from "three-globe";
import { buildContinentMask, OCEAN } from "./earth";
import { createEarthMesh } from "./earthMaterial";
import { CITIES, ERAS, formatYear, type City } from "./cities";
import { CityLayer, latLonToVec } from "./cityLayer";
import { Walker, type WalkInput } from "./walker";
import {
  KNOWLEDGE_TO_UNLOCK,
  Progress,
  SHOP,
  TERRAIN_NAMES,
  TRANSPORT,
  hasMerchant,
  usesSupplies,
  type GameEvent,
  type ShopItem,
  type TransportKind,
} from "./game";
import { elevationAt, isIceAt, loadTerrain, terrainAt, type TerrainKind } from "./terrain";
import { buildCostGrid, type CostGrid } from "./pathfind";
import { makeQuest, makeQuiz, type Quiz } from "./quests";
import { Guide } from "./guide";
import { buildRoadNetwork, RoadLayer, roadStyle, type Road } from "./roads";
import { FogOfWar } from "./fog";

// Наръчникът с правилата — създава се първи, за да хваща клавишите преди играта.
const guide = new Guide();

const viewport = document.getElementById("viewport")!;
const followBox = document.getElementById("follow") as HTMLInputElement;
const continentsBox = document.getElementById("continents") as HTMLInputElement;
const whereEl = document.getElementById("where")!;

const EARTH_RADIUS_KM = 6371; // радиусът на сферата е 1 → 1 единица = 6371 км

// ---------- Сцена ----------

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const loader = new THREE.TextureLoader();

// Звездно небе (equirectangular)
loader.load("/textures/night-sky.png", (t) => {
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  scene.background = t;
});

// Логиката (човечето, камерата) е на единична сфера; three-globe е с радиус 100,
// затова умножаваме нашите координати по R.
const R = 100;

const camera = new THREE.PerspectiveCamera(40, 1, 0.02, 2000); // малък near — камерата може да слезе на няколко км
scene.add(camera);
scene.add(new THREE.AmbientLight(0xffffff, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(1, 1.5, 2); // светлината е закачена за камерата — видимата страна винаги е осветена
camera.add(sun);

/** Група в мащаба на единичната сфера — човечето и слоят с континентите живеят тук. */
const unitWorld = new THREE.Group();
unitWorld.scale.setScalar(R);
scene.add(unitWorld);

// ---------- Земята ----------

// Повърхността: собствено оцветяване в шейдър (src/earthMaterial.ts) — не се пикселизира при приближаване.
// Когато картата се зареди, започва спускането от целия глобус към човечето.
// Ако наръчникът е отворен, спускането изчаква затварянето му.
let mapReady = false;
function maybeStartIntro() {
  if (mapReady && !guide.isOpen) startIntro();
}
unitWorld.add(
  createEarthMesh(renderer, () => {
    mapReady = true;
    maybeStartIntro();
  }),
);
document.getElementById("rules")!.addEventListener("click", () => guide.open());
if (guide.firstTime) guide.open(maybeStartIntro);

// От three-globe ползваме само атмосферата (сиянието по ръба).
const globe = new ThreeGlobe({ animateIn: false })
  .showGlobe(false)
  .showAtmosphere(true)
  .atmosphereColor("#8cc8ff")
  .atmosphereAltitude(0.12);
console.assert(globe.getGlobeRadius() === R, "three-globe radius");
scene.add(globe);

// Маска на сушата (за "къде съм" и плуване) + полупрозрачен слой с двата континента.
const mask = buildContinentMask();
if (mask.missing.length) console.warn("Липсващи държави в данните:", mask.missing);

const continentsLayer = (() => {
  const texture = new THREE.CanvasTexture(mask.overlay());
  texture.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.0004, 192, 96),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.45, depthWrite: false }),
  );
  // SphereGeometry започва от дължина −180° по оста −X; при нас 0° е към +Z, затова завъртаме.
  mesh.rotation.y = -Math.PI / 2;
  unitWorld.add(mesh);
  return mesh;
})();
const applyContinents = () => (continentsLayer.visible = continentsBox.checked);
continentsBox.addEventListener("change", applyContinents);
applyContinents();

// latLonToVec (в cityLayer.ts): ос Y е към Северния полюс, дължина 0° е към +Z, източните дължини са към +X.

function toLatLon(v: THREE.Vector3) {
  return {
    lat: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(v.y, -1, 1))),
    lon: THREE.MathUtils.radToDeg(Math.atan2(v.x, v.z)),
  };
}

// ---------- Човечето ----------

const PERSON_HEIGHT = 10 / EARTH_RADIUS_KM; // 10 км
// Начало: Месопотамия, между Урук и Ур — или ?start=ШИРИНА,ДЪЛЖИНА в адреса (напр. ?start=42.7,23.32)
const START = (() => {
  const [lat, lon] = (new URLSearchParams(location.search).get("start") ?? "").split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : { lat: 31.15, lon: 45.85 };
})();

const progress = new Progress();
const walker = new Walker(PERSON_HEIGHT);
walker.placeAt(latLonToVec(START.lat, START.lon));
unitWorld.add(walker.object);
// Терен под човечето (пустиня, гора, планина…) — влияе на скоростта; от него се строят и пътищата.
const terrainReady = loadTerrain();

// Състояние за текущия кадър: с какво се движи и по какъв терен.
let transportNow: TransportKind = "foot";
let terrainNow: TerrainKind | null = "grass";
let speedNowKmS = 0;

// ---------- Табло: транспорт, XP, скорост, цели; съобщения ----------

const $ = (id: string) => document.getElementById(id)!;
const hud = {
  icon: $("hud-icon"),
  mount: $("hud-mount"),
  terrain: $("hud-terrain"),
  xp: $("hud-xp"),
  speed: $("hud-speed"),
  cities: $("hud-cities"),
  goal: $("hud-goal"),
  bar: $("hud-bar"),
  knowledge: $("hud-knowledge"),
  kbar: $("hud-kbar"),
  quest: $("hud-quest"),
  inventory: $("hud-inventory"),
};
const toasts = $("toasts");

function setText(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text;
}

function updateHud() {
  const t = TRANSPORT[transportNow];
  setText(hud.icon, t.icon);
  setText(hud.mount, t.name);
  const onRoad = roadNow && transportNow !== "plane";
  const style = roadStyle(cityLayer.currentEra);
  const factor = onRoad ? style.factor : terrainNow && transportNow !== "plane" ? progress.terrainFactor(transportNow, terrainNow) : 1;
  const where = onRoad ? `🛣️ ${style.name}` : terrainNow ? TERRAIN_NAMES[terrainNow] : "Море";
  setText(hud.terrain, `${where}${factor !== 1 ? ` ×${factor}` : ""}`);
  hud.terrain.className = `hud-terrain${factor > 1 ? " good" : factor < 1 ? " bad" : ""}`;
  setText(hud.xp, String(progress.xp));
  const water = Math.ceil(progress.water);
  const food = Math.ceil(progress.food);
  const thirsty = water <= 0 && terrainNow === "desert" && usesSupplies(transportNow);
  const hungry = food <= 0 && usesSupplies(transportNow);
  setText(
    hud.inventory,
    `🪙 ${progress.gold}   💧 ${water}   🍞 ${food}   🧗 ${progress.gear ? "✓" : "—"}${hungry ? "   · гладен ×0.5" : ""}${thirsty ? "   · жаден ×0.4" : ""}`,
  );
  hud.inventory.classList.toggle("warn", hungry || thirsty);
  setText(hud.speed, `${Math.round(speedNowKmS)} км/с`);
  setText(hud.cities, String(progress.visitedCount));
  setText(hud.goal, progress.nextGoal);
  hud.bar.style.width = `${Math.round(progress.goalProgress * 100)}%`;

  // знание → следващата епоха
  const frontier = progress.unlockedEra;
  if (frontier >= ERAS.length - 1) {
    setText(hud.knowledge, "📜 Всички епохи са отключени");
    hud.kbar.style.width = "100%";
  } else {
    const k = Math.min(progress.knowledgeIn(frontier), KNOWLEDGE_TO_UNLOCK);
    setText(hud.knowledge, `📜 Знание ${k}/${KNOWLEDGE_TO_UNLOCK} в „${ERAS[frontier].name}“ → 🔓 ${ERAS[frontier + 1].label}`);
    hud.kbar.style.width = `${Math.round((k / KNOWLEDGE_TO_UNLOCK) * 100)}%`;
  }

  // задача
  const q = progress.quest;
  if (!q) {
    setText(hud.quest, "📦 Няма задача — влез в град, за да вземеш поръчка");
  } else {
    const target = CITIES.find((c) => c.name === q.to)!;
    const km = Math.round(CityLayer.distanceKm(walker.position, target));
    const where = q.era === cityLayer.currentEra ? `${km} км` : `в епохата ${ERAS[q.era].label}`;
    setText(hud.quest, `📦 ${q.item}: ${q.from} → ${q.to} · ${where} · +${q.reward} XP`);
  }
}

function toast(event: GameEvent) {
  const el = document.createElement("div");
  el.className = `toast ${event.kind}`;
  el.textContent = event.text;
  toasts.append(el);
  const long = event.kind === "mount" || event.text.startsWith("🔓");
  setTimeout(() => el.classList.add("hide"), long ? 4500 : 2600);
  setTimeout(() => el.remove(), long ? 5200 : 3300);
}

function showEvents(events: GameEvent[]) {
  events.forEach(toast);
  if (events.some((e) => e.text.startsWith("🔓"))) refreshBands();
  updateHud();
}

$("hud-reset").addEventListener("click", () => {
  if (!confirm("Да започнем ли играта отначало? XP, знанието, животните и задачата ще се загубят.")) return;
  progress.reset();
  fog.reset();
  fog.reveal(walker.position);
  yearInput.value = String(STEPS_PER_ERA / 2);
  refreshBands();
  applyYear();
  if (openCity) showPopup(openCity);
  updateHud();
});

// ---------- Древните градове ----------

// ---------- Вода, пристанища, пътища ----------

const isWaterAt = (p: THREE.Vector3) => {
  const { lat, lon } = toLatLon(p);
  return mask.at(lat, lon) === OCEAN;
};

/** Пристанище: градът е на брега — до ~18 км от него има море. */
const ports = new Set(
  CITIES.filter((c) => {
    const center = latLonToVec(c.lat, c.lon);
    const east = new THREE.Vector3(0, 1, 0).cross(center).normalize();
    const north = new THREE.Vector3().crossVectors(center, east);
    for (const km of [4, 9, 14, 18]) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const p = center
          .clone()
          .addScaledVector(east, (Math.cos(a) * km) / EARTH_RADIUS_KM)
          .addScaledVector(north, (Math.sin(a) * km) / EARTH_RADIUS_KM)
          .normalize();
        if (isWaterAt(p)) return true;
      }
    }
    return false;
  }).map((c) => c.name),
);
const isPort = (c: City) => ports.has(c.name);

const cityLayer = new CityLayer(CITIES, R, isPort);
unitWorld.add(cityLayer.group);

/** Пристанище (от текущата епоха), в чието квадратче е точката. */
function portAt(p: THREE.Vector3) {
  const city = cityLayer.cityAt(p);
  return city && isPort(city) ? city : null;
}

// Пътищата се строят за всяка епоха от нейните градове (и се пазят); изминатото е в progress.roads.
const roadLayer = new RoadLayer(progress.roads);
unitWorld.add(roadLayer.group);
const roadNetworks = new Map<number, Road[]>();
let costGrid: CostGrid | null = null; // цена на преминаване (за търсене на път) — след като се зареди релефът
function showRoads(era: number) {
  if (!costGrid) {
    roadLayer.show([], era);
    return;
  }
  if (!roadNetworks.has(era)) roadNetworks.set(era, buildRoadNetwork(CITIES.filter((c) => c.eras.includes(era)), costGrid));
  roadLayer.show(roadNetworks.get(era)!, era);
}
terrainReady.then(() => {
  costGrid = buildCostGrid((lat, lon) => mask.at(lat, lon) === OCEAN, elevationAt, isIceAt);
  showRoads(cityLayer.currentEra);
});

// Мъгла на войната: неизследваното е скрито; около пътешественика се разкрива ~200 км.
const fog = new FogOfWar();
unitWorld.add(fog.mesh);
fog.reveal(walker.position);

// ---------- Режим за тестване (F2 или ?debug в адреса) ----------

const DEBUG_KEY = "history-cities:debug";
const debug = (() => {
  const d = { noFog: false, noclip: false, speed: 1 };
  try {
    Object.assign(d, JSON.parse(localStorage.getItem(DEBUG_KEY) ?? "{}"));
  } catch {
    // няма значение
  }
  return d;
})();
const saveDebug = () => {
  try {
    localStorage.setItem(DEBUG_KEY, JSON.stringify(debug));
  } catch {
    // няма значение
  }
};
fog.enabled = !debug.noFog;

/** На кораб ли е (по вода може само с кораб — качва се и слиза на пристанище). */
let onWater = isWaterAt(walker.position);
let roadNow: Road | null = null;
let lastHint = 0;

function hint(text: string) {
  const now = performance.now();
  if (now - lastHint < 2500) return;
  lastHint = now;
  toast({ kind: "quest", text });
}

/**
 * Придвижване с правилата: във вода се влиза само от пристанище (качваш се на кораб),
 * а от кораба се слиза само на пристанище. Самолетът лети навсякъде.
 */
function moveWalker(dt: number) {
  const before = walker.position.clone();
  walker.update(dt, readInput(), speedNowKmS / EARTH_RADIUS_KM);
  const water = isWaterAt(walker.position);
  if (transportNow === "plane" || debug.noclip) {
    onWater = water; // самолетът (и режимът „минаване навсякъде“) не се спира от брега
  } else if (water !== onWater) {
    const port = portAt(walker.position) ?? portAt(before);
    if (port) {
      onWater = water;
      const ship = TRANSPORT[progress.seaKind(cityLayer.currentEra)];
      toast({ kind: "quest", text: onWater ? `⚓ Качи се на ${ship.name.toLowerCase()} в ${port.name}` : `⚓ Слезе на пристанище ${port.name}` });
    } else {
      // не може: връщаме го назад
      walker.position.copy(before);
      walker.heading.addScaledVector(before, -walker.heading.dot(before)).normalize();
      hint(onWater ? "⚓ Можеш да слезеш само на пристанище" : "🌊 Не можеш да плуваш — качи се на кораб в пристанище ⚓");
    }
  }
  walker.onWater = onWater;

  // път под краката: по-бързо; изминатите отсечки стават зелени
  const r = !onWater && transportNow !== "plane" ? roadLayer.roadAt(walker.position) : null;
  roadNow = r?.road ?? null;
  if (r?.changed) progress.saveSoon();

  if (!onWater && usesSupplies(transportNow)) {
    // планини: без екипировка не се влиза в тях (освен по път)
    const here = toLatLon(walker.position);
    const was = toLatLon(before);
    if (!debug.noclip && !progress.gear && !roadNow && terrainAt(here.lat, here.lon) === "mountain" && terrainAt(was.lat, was.lon) !== "mountain") {
      walker.position.copy(before);
      walker.heading.addScaledVector(before, -walker.heading.dot(before)).normalize();
      hint("⛰️ Нужна е планинска екипировка (🧗 при търговец) — или върви по пътя");
      return;
    }
    // запаси: храна по суша, вода в пустинята
    const km = before.angleTo(walker.position) * EARTH_RADIUS_KM;
    if (km > 0) showEvents(progress.consume(km, terrainNow === "desert"));
  }
}

const popup = document.getElementById("city-popup")!;
const CLOSE_AFTER_KM = 300; // прозорецът се затваря сам, когато човечето се отдалечи
let openCity: City | null = null;
let dismissedCity: City | null = null; // затворен с ×: не се отваря пак, докато човечето е в квадратчето

const q = (sel: string) => popup.querySelector(sel) as HTMLElement;

function showPopup(city: City | null) {
  openCity = city;
  popup.hidden = !city;
  if (!city) return;
  q("h2").textContent = city.name;
  q(".place").textContent = city.place;
  q(".significance").textContent = city.significance;
  q(".period").textContent = city.period;
  q(".history").textContent = city.history;
  questOffer = null;
  renderQuiz(city);
  renderQuest(city);
  renderShop(city);
  popup.scrollTop = 0;
}

/** Въпросът за града: 4 отговора, един опит. Верният дава знание, което отключва епохите. */
function renderQuiz(city: City) {
  const era = cityLayer.currentEra;
  const quiz: Quiz = makeQuiz(city, era);
  const answered = progress.answerOf(city, era);
  q(".quiz-q").textContent = quiz.question;
  const quote = q(".quiz-quote");
  quote.hidden = !quiz.quote;
  quote.textContent = quiz.quote ?? "";
  const box = q(".quiz-options");
  box.replaceChildren(
    ...quiz.options.map((text, i) => {
      const b = document.createElement("button");
      b.className = "quiz-option";
      b.textContent = text;
      if (answered !== undefined) {
        b.disabled = true;
        if (i === quiz.correct) b.classList.add("right");
      } else {
        b.addEventListener("click", () => {
          const correct = i === quiz.correct;
          showEvents(progress.answer(city, era, correct));
          renderQuiz(city);
          if (!correct) box.children[i].classList.add("wrong");
        });
      }
      return b;
    }),
  );
  const result = q(".quiz-result");
  result.textContent =
    answered === undefined ? "Отговорът е в описанието горе. Имаш един опит." : answered ? "✓ Отговори вярно — +1 знание." : "✗ Грешен отговор. Опитай в друг град.";
  result.className = `quiz-result${answered === true ? " right" : answered === false ? " wrong" : ""}`;
}

let questOffer: ReturnType<typeof makeQuest> = null;

/** Поръчка от търговец в града — или информация за текущата задача. */
function renderQuest(city: City) {
  const era = cityLayer.currentEra;
  const text = q(".quest-text");
  const accept = q(".quest-accept") as HTMLButtonElement;
  const cancel = q(".quest-cancel") as HTMLButtonElement;
  const active = progress.quest;
  if (active) {
    text.textContent = `Вече носиш ${active.item} от ${active.from} до ${active.to}. Синята стрелка на компаса сочи целта.`;
    accept.hidden = true;
    cancel.hidden = false;
    return;
  }
  questOffer ??= makeQuest(city, era, progress.speedKmS(progress.landKind(era), null));
  cancel.hidden = true;
  if (!questOffer) {
    text.textContent = "Няма поръчки в този град.";
    accept.hidden = true;
    return;
  }
  text.textContent = `Търговец от ${city.name} моли да занесеш ${questOffer.item} до ${questOffer.to} (${questOffer.distanceKm} км). Награда: +${questOffer.reward} XP.`;
  accept.hidden = false;
}

/** Търговец в по-големите градове: вода, храна, планинска екипировка. */
function renderShop(city: City) {
  const section = q(".popup-section.shop");
  section.hidden = !hasMerchant(city);
  if (section.hidden) return;
  const owned = (item: ShopItem) =>
    item === "gear" ? (progress.gear ? "имаш" : "нямаш") : `у теб: ${Math.ceil(item === "water" ? progress.water : progress.food)}`;
  q(".shop-gold").textContent = `Имаш ${progress.gold} 🪙`;
  q(".shop-items").replaceChildren(
    ...(Object.keys(SHOP) as ShopItem[]).map((item) => {
      const it = SHOP[item];
      const row = document.createElement("div");
      row.className = "shop-item";
      const label = document.createElement("div");
      label.innerHTML = `<b>${it.icon} ${it.name}</b> <span class="shop-owned">(${owned(item)})</span><div class="shop-note">${it.note}</div>`;
      const buy = document.createElement("button");
      buy.className = "shop-buy";
      buy.textContent = `${it.price} 🪙`;
      buy.disabled = progress.gold < it.price || (item === "gear" && progress.gear);
      buy.addEventListener("click", () => {
        const error = progress.buy(item);
        q(".shop-msg").textContent = error ?? `Купи: ${it.icon} ${it.name}`;
        renderShop(city);
        updateHud();
      });
      row.append(label, buy);
      return row;
    }),
  );
}

q(".quest-accept").addEventListener("click", () => {
  if (!questOffer || !openCity) return;
  progress.acceptQuest(questOffer);
  toast({ kind: "quest", text: `📦 Нова задача: ${questOffer.item} до ${questOffer.to}` });
  renderQuest(openCity);
  updateHud();
});
q(".quest-cancel").addEventListener("click", () => {
  progress.cancelQuest();
  if (openCity) renderQuest(openCity);
  updateHud();
});
popup.querySelector(".close")!.addEventListener("click", () => {
  dismissedCity = openCity;
  showPopup(null);
});

// ---------- Таймлайн: показва само градовете от избраната епоха ----------

const yearInput = document.getElementById("year") as HTMLInputElement;
const yearLabel = document.getElementById("year-label")!;
const eraLabel = document.getElementById("era-label")!;
const eraBands = document.getElementById("era-bands")!;

// Всяка епоха заема еднаква част от плъзгача (иначе 1950–2000 г. щеше да е 1% от него).
// Стойност v ∈ [0, 100·N]: епоха = ⌊v/100⌋, а в нея годината се мени линейно.
const STEPS_PER_ERA = 100;
yearInput.min = "0";
yearInput.max = String(ERAS.length * STEPS_PER_ERA);
yearInput.step = "1";

function sliderToYear(v: number) {
  const era = Math.min(ERAS.length - 1, Math.floor(v / STEPS_PER_ERA));
  const t = (v - era * STEPS_PER_ERA) / STEPS_PER_ERA;
  const { from, to } = ERAS[era];
  return { era, year: Math.round(from + t * (to - from)) };
}

// Ленти под плъзгача; клик избира средата на епохата. Заключените (🔒) се отключват със знание.
ERAS.forEach((era, i) => {
  const band = document.createElement("button");
  band.dataset.era = String(i);
  band.addEventListener("click", () => {
    if (i > progress.unlockedEra) {
      const f = progress.unlockedEra;
      toast({ kind: "knowledge", text: `🔒 Отговори вярно на ${KNOWLEDGE_TO_UNLOCK} въпроса в градовете от „${ERAS[f].name}“, за да продължиш` });
      return;
    }
    yearInput.value = String(i * STEPS_PER_ERA + STEPS_PER_ERA / 2);
    applyYear();
  });
  eraBands.append(band);
});

function refreshBands() {
  for (const band of eraBands.children as HTMLCollectionOf<HTMLElement>) {
    const i = Number(band.dataset.era);
    const era = ERAS[i];
    const locked = i > progress.unlockedEra;
    band.className = "era-band" + (era.to <= 0 ? " bc" : "") + (locked ? " locked" : "");
    band.textContent = (locked ? "🔒 " : "") + era.short;
    band.title = `${era.name} (${era.label})${locked ? " — заключена" : ""}`;
  }
}
refreshBands();

function applyYear() {
  // не след последната отключена епоха
  const maxValue = progress.unlockedEra >= ERAS.length - 1 ? ERAS.length * STEPS_PER_ERA : (progress.unlockedEra + 1) * STEPS_PER_ERA - 1;
  if (Number(yearInput.value) > maxValue) yearInput.value = String(maxValue);
  const { era, year } = sliderToYear(Number(yearInput.value));
  yearLabel.textContent = formatYear(year);
  eraLabel.textContent = `${ERAS[era].name} (${ERAS[era].label})`;
  for (const band of eraBands.children as HTMLCollectionOf<HTMLElement>) {
    band.classList.toggle("active", band.dataset.era === String(era));
  }
  cityLayer.setEra(era);
  showRoads(era);
  if (openCity && !cityLayer.isShown(openCity)) showPopup(null);
  else if (openCity) showPopup(openCity); // въпросът и задачата са за епохата
}
yearInput.addEventListener("input", applyYear);
// след влачене фокусът се връща на картата, за да работят стрелките за ходене
yearInput.addEventListener("change", () => yearInput.blur());
applyYear();

const previousPosition = walker.position.clone();

function updateCities() {
  const stepped = cityLayer.cityOnPath(previousPosition, walker.position);
  if (stepped) {
    const era = cityLayer.currentEra;
    const events = progress.visit(stepped, era);
    if (events.length) {
      showEvents(events);
      if (openCity === stepped) renderQuest(stepped); // доставката е тук — нова поръчка
    }
  }
  if (stepped !== dismissedCity) dismissedCity = null;
  if (stepped && stepped !== openCity && stepped !== dismissedCity) showPopup(stepped);
  if (openCity && CityLayer.distanceKm(walker.position, openCity) > CLOSE_AFTER_KM) showPopup(null);
  cityLayer.update(
    openCity,
    cameraUnit.copy(camera.position).divideScalar(R),
    (city) => progress.hasVisited(city, cityLayer.currentEra),
    (city) => debug.noFog || fog.isRevealed(city.lat, city.lon),
  );
  previousPosition.copy(walker.position);
}
const cameraUnit = new THREE.Vector3();

// Маркер над човечето с постоянен размер на екрана — вижда се и когато то е твърде малко.
const marker = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#e53935";
  g.strokeStyle = "#fff";
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(32, 60); // връх надолу — сочи човечето
  g.lineTo(10, 24);
  g.arc(32, 24, 22, Math.PI, 0);
  g.closePath();
  g.fill();
  g.stroke();
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, sizeAttenuation: false, depthTest: false }));
  sprite.scale.set(0.035, 0.035, 1);
  sprite.center.set(0.5, 0); // долният край на картинката е на позицията
  sprite.renderOrder = 1;
  scene.add(sprite);
  return sprite;
})();

// Натиснати клавиши → вход за човечето
const keys = new Set<string>();
const CONTROL_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD"];
window.addEventListener("keydown", (e) => {
  if (guide.isOpen) return;
  if (CONTROL_KEYS.includes(e.code)) {
    e.preventDefault();
    setFollow(true); // ходенето връща камерата при човечето
    if (introPending) {
      // нетърпелив играч: прескачаме спускането (плавно)
      stopIntro();
      altitudeGoal = PLAY_ALTITUDE;
      tilt = DEFAULT_TILT;
      smoothCamera();
    }
  }
  keys.add(e.code);
});
window.addEventListener("keyup", (e) => keys.delete(e.code));
window.addEventListener("blur", () => keys.clear());

function readInput(): WalkInput {
  const has = (...codes: string[]) => codes.some((c) => keys.has(c));
  return {
    forward: (has("ArrowUp", "KeyW") ? 1 : 0) - (has("ArrowDown", "KeyS") ? 1 : 0),
    turn: (has("ArrowRight", "KeyD") ? 1 : 0) - (has("ArrowLeft", "KeyA") ? 1 : 0),
    run: has("ShiftLeft", "ShiftRight"),
  };
}

const PLACE_NAMES = ["🌊 Океан", "🟩 Европа", "🟧 Северна Америка", "⛰️ Суша"];

/** Вода или суша, какъв терен, с какво се движи и колко бързо — за текущия кадър. */
function updateTransport() {
  const { lat, lon } = toLatLon(walker.position);
  terrainNow = onWater ? null : terrainAt(lat, lon);
  transportNow = progress.transport(cityLayer.currentEra, onWater);
  walker.setTransport(transportNow);
  const road = roadNow && transportNow !== "plane" ? roadStyle(cityLayer.currentEra).factor : 0;
  speedNowKmS = progress.speedKmS(transportNow, transportNow === "plane" ? null : terrainNow, road);
  if (usesSupplies(transportNow) && !onWater) speedNowKmS *= progress.supplyFactor(terrainNow === "desert");
  speedNowKmS *= debug.speed;
}

function updateWhere() {
  const { lat, lon } = toLatLon(walker.position);
  const kind = mask.at(lat, lon);
  const f = (x: number) => Math.abs(x).toFixed(2);
  const city = openCity ? ` · 🏛️ ${openCity.name}` : "";
  whereEl.textContent = `${f(lat)}° ${lat >= 0 ? "с.ш." : "ю.ш."}, ${f(lon)}° ${lon >= 0 ? "и.д." : "з.д."} · ${PLACE_NAMES[kind]}${city}`;
}

// ---------- Камера ----------

// Камерата гледа към точка на повърхността — „фокус“ — от височина `altitude`, наклонена на `tilt`
// от вертикалата и завъртяна на `yaw` спрямо посоката `focusHeading`.
// При следене фокусът е човечето; при свободна навигация (ляв бутон) се мести с мишката.
// Всичко тук е в единици на единичната сфера; накрая се умножава по R.
//   ляв бутон + влачене  — местене по картата (свободна навигация)
//   десен бутон + влачене — завъртане (yaw) и наклон (tilt)
//   колелце              — височина
const MIN_TILT = 0;
const MAX_TILT = THREE.MathUtils.degToRad(85);
const DEFAULT_TILT = THREE.MathUtils.degToRad(35);
const MIN_ALTITUDE = 30 / EARTH_RADIUS_KM;
const MAX_ALTITUDE = 4;
const PLAY_ALTITUDE = 400 / EARTH_RADIUS_KM; // височина при игра: ~400 км
const INTRO_ALTITUDE = 3.2; // в началото се вижда цялото кълбо
const INTRO_DELAY_MS = 700;
const INTRO_DURATION_MS = 3500;
let tilt = 0;
let yaw = 0;
let altitude = INTRO_ALTITUDE;
let altitudeGoal = INTRO_ALTITUDE; // колелцето мени целта, а височината плавно я следва
// Плавен преход на камерата (при връщане към човечето); иначе камерата стои точно на мястото си,
// за да не изостава при бързо яздене.
let smoothUntil = 0;
const smoothCamera = () => (smoothUntil = performance.now() + 1200);
// Начално спускане от целия глобус до човечето (след като картата се зареди);
// спира, ако потребителят се намеси.
let introStart: number | null = null;
let introPending = true;
function startIntro() {
  if (introPending) introStart = performance.now() + INTRO_DELAY_MS;
}
const stopIntro = () => {
  introStart = null;
  introPending = false;
};

function updateIntro(now: number) {
  if (introStart === null) return;
  const t = THREE.MathUtils.clamp((now - introStart) / INTRO_DURATION_MS, 0, 1);
  const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; // плавно начало и край
  altitude = altitudeGoal = Math.exp(THREE.MathUtils.lerp(Math.log(INTRO_ALTITUDE), Math.log(PLAY_ALTITUDE), e));
  tilt = THREE.MathUtils.lerp(0, DEFAULT_TILT, e);
  if (t >= 1) stopIntro();
}
const focus = walker.position.clone(); // точката, към която гледаме
const focusHeading = walker.heading.clone(); // "напред" при yaw = 0 (допирателен вектор)
const lookTarget = new THREE.Vector3(); // плавно следва focus (в мащаба на сцената)
const viewForward = new THREE.Vector3(); // посоката "нагоре по екрана", по повърхността
const viewRight = new THREE.Vector3();

function updateViewVectors() {
  viewForward.copy(focusHeading).applyAxisAngle(focus, -yaw);
  viewRight.crossVectors(viewForward, focus);
}

function eyePosition(out: THREE.Vector3) {
  updateViewVectors();
  return out
    .copy(focus)
    .multiplyScalar(Math.cos(tilt))
    .addScaledVector(viewForward, -Math.sin(tilt))
    .multiplyScalar(altitude)
    .add(focus)
    .multiplyScalar(R);
}

/** "Горе" на екрана: перпендикулярно на погледа, в равнината на вертикалата и посоката. */
function eyeUp(out: THREE.Vector3) {
  return out.copy(focus).multiplyScalar(Math.sin(tilt)).addScaledVector(viewForward, Math.cos(tilt));
}

/** Мести фокуса по сферата: по `along` на `angle` радиана (посоката се пренася заедно с него). */
// ---------- Компас ----------

const compass = document.getElementById("compass")!;
const compassRose = document.getElementById("compass-rose")!;
const compassNeedle = document.getElementById("compass-needle")!;
const compassText = document.getElementById("compass-text")!;
const compassTarget = document.getElementById("compass-target")!;
const DIRECTIONS = ["С", "СИ", "И", "ЮИ", "Ю", "ЮЗ", "З", "СЗ"];
const compassLetters = [...compassRose.querySelectorAll("text")];

/**
 * Азимут (в градуси, по часовниковата стрелка от севера) на допирателен вектор `dir` в точка `at`.
 * Връща null на самия полюс, където посоките не са определени.
 */
function bearingOf(at: THREE.Vector3, dir: THREE.Vector3) {
  const east = new THREE.Vector3(0, 1, 0).cross(at);
  if (east.lengthSq() < 1e-10) return null;
  east.normalize();
  const north = new THREE.Vector3().crossVectors(at, east);
  return (THREE.MathUtils.radToDeg(Math.atan2(dir.dot(east), dir.dot(north))) + 360) % 360;
}

function updateCompass() {
  updateViewVectors();
  const view = bearingOf(focus, viewForward); // накъде е "нагоре" на екрана
  const heading = bearingOf(walker.position, walker.heading); // накъде гледа човечето
  if (view !== null) {
    compassRose.setAttribute("transform", `rotate(${-view} 50 50)`);
    // буквите се движат с розата, но остават изправени
    for (const t of compassLetters) t.setAttribute("transform", `rotate(${view} ${t.getAttribute("x")} ${t.getAttribute("y")})`);
  }
  if (view !== null && heading !== null) compassNeedle.setAttribute("transform", `rotate(${heading - view} 50 50)`);
  compassText.textContent = heading === null ? "полюс" : `${DIRECTIONS[Math.round(heading / 45) % 8]} · ${Math.round(heading)}°`;

  // синя стрелка: посоката към целта на задачата (по големия кръг)
  const quest = progress.quest;
  const target = quest ? CITIES.find((c) => c.name === quest.to) : undefined;
  compassTarget.style.display = target && view !== null ? "" : "none";
  if (target && view !== null) {
    const t = latLonToVec(target.lat, target.lon);
    const p = walker.position;
    const dir = t.clone().addScaledVector(p, -t.dot(p));
    const bearing = dir.lengthSq() > 1e-12 ? bearingOf(p, dir.normalize()) : null;
    if (bearing !== null) compassTarget.setAttribute("transform", `rotate(${bearing - view} 50 50)`);
  }
}

// Клик върху компаса: северът нагоре на екрана.
compass.addEventListener("click", () => {
  const headingBearing = bearingOf(focus, focusHeading);
  if (headingBearing === null) return;
  // viewForward = focusHeading, завъртян на yaw по часовниковата стрелка → азимут = heading + yaw
  yaw = THREE.MathUtils.degToRad(-headingBearing);
  smoothCamera();
});

function moveFocus(along: THREE.Vector3, angle: number) {
  const axis = new THREE.Vector3().crossVectors(focus, along).normalize();
  if (!Number.isFinite(axis.x) || axis.lengthSq() === 0) return;
  focus.applyAxisAngle(axis, angle).normalize();
  focusHeading.applyAxisAngle(axis, angle);
  focusHeading.addScaledVector(focus, -focusHeading.dot(focus)).normalize();
}

function setFollow(on: boolean) {
  if (on && !followBox.checked) smoothCamera();
  followBox.checked = on;
}
followBox.addEventListener("change", () => setFollow(followBox.checked));

let drag: { button: number; x: number; y: number } | null = null;
const canvas = renderer.domElement;
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 && e.button !== 2) return;
  stopIntro();
  drag = { button: e.button, x: e.clientX, y: e.clientY };
  canvas.setPointerCapture(e.pointerId);
  if (e.button === 0) canvas.style.cursor = "grabbing";
});
canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  drag.x = e.clientX;
  drag.y = e.clientY;
  if (drag.button === 2) {
    yaw += dx * 0.006;
    tilt = THREE.MathUtils.clamp(tilt - dy * 0.006, MIN_TILT, MAX_TILT);
    return;
  }
  // Ляв бутон: картата "се хваща" — колко радиана по сферата е един пиксел при тази височина.
  if (followBox.checked) setFollow(false);
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const radPerPx = Math.min((2 * altitude * Math.tan(fov / 2)) / viewport.clientHeight, Math.PI / viewport.clientHeight);
  updateViewVectors();
  moveFocus(viewRight, -dx * radPerPx);
  moveFocus(viewForward, dy * radPerPx / Math.max(0.35, Math.cos(tilt)));
});
const endDrag = () => {
  drag = null;
  canvas.style.cursor = "";
};
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);

// Двоен клик — обратно при човечето, точно зад него.
canvas.addEventListener("dblclick", () => {
  yaw = 0;
  tilt = DEFAULT_TILT;
  setFollow(true);
});

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    stopIntro();
    altitudeGoal = THREE.MathUtils.clamp(altitudeGoal * Math.exp(e.deltaY * 0.001), MIN_ALTITUDE, MAX_ALTITUDE);
  },
  { passive: false },
);

// ---------- Цикъл ----------

let lastTime = performance.now();
const eye = new THREE.Vector3();
const upTarget = new THREE.Vector3();
const walkerWorld = new THREE.Vector3();
const focusWorld = new THREE.Vector3();

function frame(time: number) {
  const dt = Math.min((time - lastTime) / 1000, 0.1);
  lastTime = time;

  updateIntro(time);
  updateTransport();
  moveWalker(dt);
  fog.reveal(walker.position);
  fog.flush();
  updateCities();
  updateHud();

  // Маркерът се показва, когато човечето е под ~15 px на екрана.
  walkerWorld.copy(walker.position).multiplyScalar(R);
  const distToWalker = camera.position.distanceTo(walkerWorld) / R;
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const figureHeight = PERSON_HEIGHT * walker.heightFactor;
  const personPx = (figureHeight / (2 * distToWalker * Math.tan(fov / 2))) * viewport.clientHeight;
  marker.visible = personPx < 15;
  marker.position.copy(walker.position).multiplyScalar(R * (1 + figureHeight * 1.3));
  updateWhere();

  if (followBox.checked) {
    focus.copy(walker.position);
    focusHeading.copy(walker.heading);
  }
  // височината плавно следва колелцето (в логаритмичен мащаб)
  altitude = Math.exp(THREE.MathUtils.lerp(Math.log(altitude), Math.log(altitudeGoal), 1 - Math.pow(0.002, dt)));
  eyePosition(eye);
  focusWorld.copy(focus).multiplyScalar(R);
  eyeUp(upTarget);
  if (time < smoothUntil) {
    const t = 1 - Math.pow(0.0005, dt); // плавно догонване при преход
    camera.position.lerp(eye, t);
    lookTarget.lerp(focusWorld, t);
    camera.up.lerp(upTarget, t).normalize();
  } else {
    camera.position.copy(eye);
    lookTarget.copy(focusWorld);
    camera.up.copy(upTarget);
  }
  camera.lookAt(lookTarget);
  updateCompass();

  // Близката равнина на камерата расте с височината: така дълбочината остава точна и мъглата
  // (250 м над земята) не "прокапва" отдалеч. Под ~200 км остава малка заради човечето (10–25 км).
  const altitudeKm = (camera.position.length() / R - 1) * EARTH_RADIUS_KM;
  const near = altitudeKm > 200 ? 0.3 * (altitudeKm / EARTH_RADIUS_KM) * R : 0.02;
  if (Math.abs(camera.near - near) > near * 0.05) {
    camera.near = near;
    camera.updateProjectionMatrix();
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function resize() {
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  globe.rendererSize(new THREE.Vector2(w, h));
}

new ResizeObserver(resize).observe(viewport);

// ---------- Панел за тестване ----------

const debugPanel = $("debug-panel");
const debugSpeed = $("debug-speed") as HTMLInputElement;
const debugSpeedLabel = $("debug-speed-label");
const debugNoFog = $("debug-nofog") as HTMLInputElement;
const debugNoclip = $("debug-noclip") as HTMLInputElement;

function renderDebug() {
  debugNoFog.checked = debug.noFog;
  debugNoclip.checked = debug.noclip;
  debugSpeed.value = String(debug.speed);
  debugSpeedLabel.textContent = `×${debug.speed}`;
  $("debug-gear").textContent = progress.gear ? "🧗 Махни екипировката" : "🧗 Дай екипировка";
}
function toggleDebug(show = debugPanel.hidden) {
  debugPanel.hidden = !show;
  if (show) renderDebug();
}
const debugAction = (id: string, fn: () => void) =>
  $(id).addEventListener("click", () => {
    fn();
    progress.save();
    renderDebug();
    if (openCity) showPopup(openCity);
    updateHud();
  });
debugAction("debug-gold", () => (progress.gold += 100));
debugAction("debug-water", () => (progress.water += 10));
debugAction("debug-food", () => (progress.food += 10));
debugAction("debug-gear", () => (progress.gear = !progress.gear));
debugAction("debug-eras", () => {
  progress.unlockedEra = ERAS.length - 1;
  refreshBands();
});
debugNoFog.addEventListener("change", () => {
  debug.noFog = debugNoFog.checked;
  fog.enabled = !debug.noFog;
  saveDebug();
});
debugNoclip.addEventListener("change", () => {
  debug.noclip = debugNoclip.checked;
  saveDebug();
});
debugSpeed.addEventListener("input", () => {
  debug.speed = Number(debugSpeed.value);
  debugSpeedLabel.textContent = `×${debug.speed}`;
  saveDebug();
});
$("debug-close").addEventListener("click", () => toggleDebug(false));
window.addEventListener("keydown", (e) => {
  if (e.code === "F2") {
    e.preventDefault();
    toggleDebug();
  }
});
if (new URLSearchParams(location.search).has("debug")) toggleDebug(true);

resize();
camera.position.copy(eyePosition(eye));
lookTarget.copy(walker.position).multiplyScalar(R);
eyeUp(camera.up);
camera.lookAt(lookTarget);
requestAnimationFrame(frame);
