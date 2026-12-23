import * as THREE from "three";
import ThreeGlobe from "three-globe";
import { buildContinentMask, OCEAN } from "./world/earth";
import { createEarthMesh } from "./world/earthMaterial";
import { CITIES, ERAS, formatYear, type City } from "./data/cities";
import { CityLayer } from "./scene/cityLayer";
import { latLonToVec } from "./world/geo";
import { Walker, type WalkInput } from "./scene/walker";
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
} from "./game/progress";
import { elevationAt, isIceAt, loadTerrain, terrainAt, type TerrainKind } from "./world/terrain";
import { buildCostGrid, type CostGrid } from "./world/pathfind";
import { makeQuest, makeQuiz, type Quiz } from "./game/quests";
import { Guide } from "./ui/guide";
import { buildRoadNetwork, RoadLayer, roadStyle, type Road } from "./world/roads";
import { FogOfWar } from "./world/fog";
import { HIDDEN_KINDS, HIDDEN_PLACES, generateWells, type HiddenPlace } from "./data/hiddenPlaces";
import { HiddenLayer } from "./scene/hiddenLayer";
import { Atmosphere } from "./world/atmosphere";
import { RiverLayer } from "./world/rivers";
import { PalmLayer, rng } from "./scene/palms";
import { AncientLayer, has3DModel } from "./scene/ancientSites";
import { Story, type EventContext } from "./game/story";
import { dayInDesert, estimate, indexAt, planRoute, pointAt, type Route, type RouteEstimate } from "./game/journey";
import type { Effect, JourneyEvent } from "./data/events";
import { RouteLine } from "./scene/routeLine";
import { EventCard, Journal, TripPanel } from "./ui/journeyUi";

// The rules guide — created first so it catches keys before the game does.
const guide = new Guide();

const viewport = document.getElementById("viewport")!;
const followBox = document.getElementById("follow") as HTMLInputElement;
const continentsBox = document.getElementById("continents") as HTMLInputElement;
const whereEl = document.getElementById("where")!;

const EARTH_RADIUS_KM = 6371; // the sphere radius is 1 → 1 unit = 6371 km

// ---------- Scene ----------

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const loader = new THREE.TextureLoader();

// Starry sky (equirectangular)
loader.load("/textures/night-sky.png", (t) => {
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  scene.background = t;
});

// The logic (traveller, camera) works on a unit sphere; three-globe has radius 100,
// so we multiply our coordinates by R.
const R = 100;

const camera = new THREE.PerspectiveCamera(40, 1, 0.02, 2000); // small near plane — the camera can come down to a few km
scene.add(camera);
// a warm low sun, sky dome and haze (src/world/atmosphere.ts)
const atmosphere = new Atmosphere(scene);

/** Group in unit-sphere scale — the traveller and the continents layer live here. */
const unitWorld = new THREE.Group();
unitWorld.scale.setScalar(R);
scene.add(unitWorld);

// ---------- The Earth ----------

// The surface: our own shader colouring (src/world/earthMaterial.ts) — no pixelation when zooming in.
// Once the map has loaded, the descent from the whole globe to the traveller starts.
// If the guide is open, the descent waits until it is closed.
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

// From three-globe we only use the atmosphere (the glow around the edge).
const globe = new ThreeGlobe({ animateIn: false })
  .showGlobe(false)
  .showAtmosphere(true)
  .atmosphereColor("#8cc8ff")
  .atmosphereAltitude(0.12);
console.assert(globe.getGlobeRadius() === R, "three-globe radius");
scene.add(globe);

// Land mask (for "where am I" and water) + semi-transparent layer with the two continents.
const mask = buildContinentMask();
if (mask.missing.length) console.warn("Липсващи държави в данните:", mask.missing);

const continentsLayer = (() => {
  const texture = new THREE.CanvasTexture(mask.overlay());
  texture.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.0004, 192, 96),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.45, depthWrite: false }),
  );
  // SphereGeometry starts at longitude −180° on the −X axis; ours has 0° towards +Z, so we rotate.
  mesh.rotation.y = -Math.PI / 2;
  unitWorld.add(mesh);
  return mesh;
})();
const applyContinents = () => (continentsLayer.visible = continentsBox.checked);
continentsBox.addEventListener("change", applyContinents);
applyContinents();

// latLonToVec (in world/geo.ts): the Y axis points to the North Pole, longitude 0° towards +Z, eastern longitudes towards +X.

function toLatLon(v: THREE.Vector3) {
  return {
    lat: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(v.y, -1, 1))),
    lon: THREE.MathUtils.radToDeg(Math.atan2(v.x, v.z)),
  };
}

// ---------- The traveller ----------

const PERSON_HEIGHT = 0.6 / EARTH_RADIUS_KM; // 0.6 km — small next to cities and pyramids, the world feels big
// Start: Mesopotamia, between Uruk and Ur — or ?start=LAT,LON in the URL (e.g. ?start=42.7,23.32)
const START = (() => {
  const [lat, lon] = (new URLSearchParams(location.search).get("start") ?? "").split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : { lat: 31.12, lon: 45.75 };
})();

const progress = new Progress();
const story = new Story();
const walker = new Walker(PERSON_HEIGHT);
walker.placeAt(latLonToVec(START.lat, START.lon));
unitWorld.add(walker.object);
// Terrain under the traveller (desert, forest, mountain…) — affects speed; roads are also built from it.
const terrainReady = loadTerrain();

// State for the current frame: what we travel with and on what terrain.
let transportNow: TransportKind = "foot";
let terrainNow: TerrainKind | null = "grass";
let speedNowKmS = 0;

// ---------- HUD: transport, XP, speed, goals; messages ----------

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
  const thirsty = water <= 0 && terrainNow === "desert" && !byRiver && usesSupplies(transportNow);
  const hungry = food <= 0 && usesSupplies(transportNow);
  setText(
    hud.inventory,
    `📅 Ден ${story.day}   🪙 ${progress.gold}   💧 ${water}   🍞 ${food}   🧗 ${progress.gear ? "✓" : "—"}   🔎 ${progress.discoveredCount}/${hiddenLayer.count}${hungry ? "   · гладен ×0.5" : ""}${thirsty ? "   · жаден ×0.4" : ""}`,
  );
  hud.inventory.classList.toggle("warn", hungry || thirsty);
  setText(hud.speed, `${Math.round(speedNowKmS)} км/с`);
  setText(hud.cities, String(progress.visitedCount));
  setText(hud.goal, progress.nextGoal);
  hud.bar.style.width = `${Math.round(progress.goalProgress * 100)}%`;

  // knowledge → the next era
  const frontier = progress.unlockedEra;
  if (frontier >= ERAS.length - 1) {
    setText(hud.knowledge, "📜 Всички епохи са отключени");
    hud.kbar.style.width = "100%";
  } else {
    const k = Math.min(progress.knowledgeIn(frontier), KNOWLEDGE_TO_UNLOCK);
    setText(hud.knowledge, `📜 Знание ${k}/${KNOWLEDGE_TO_UNLOCK} в „${ERAS[frontier].name}“ → 🔓 ${ERAS[frontier + 1].label}`);
    hud.kbar.style.width = `${Math.round((k / KNOWLEDGE_TO_UNLOCK) * 100)}%`;
  }

  // quest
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
  // the "something nearby" hints stay longest — so there is time to see the direction
  const ms = event.kind === "sense" ? 8000 : event.kind === "mount" || event.text.startsWith("🔓") ? 4500 : 2600;
  setTimeout(() => el.classList.add("hide"), ms);
  setTimeout(() => el.remove(), ms + 700);
}

function showEvents(events: GameEvent[]) {
  events.forEach(toast);
  if (events.some((e) => e.text.startsWith("🔓"))) refreshBands();
  updateHud();
}

$("hud-reset").addEventListener("click", () => {
  if (!confirm("Да започнем ли играта отначало? XP, знанието, животните и задачата ще се загубят.")) return;
  progress.reset();
  story.reset();
  cancelPlan();
  if (trip) finishTrip(false);
  showPlace(null);
  fog.reset();
  fog.reveal(walker.position);
  yearInput.value = String(STEPS_PER_ERA / 2);
  refreshBands();
  applyYear();
  if (openCity) showPopup(openCity);
  updateHud();
});

// ---------- Ancient cities ----------

// ---------- Water, ports, roads ----------

const isWaterAt = (p: THREE.Vector3) => {
  const { lat, lon } = toLatLon(p);
  return mask.at(lat, lon) === OCEAN;
};

/** Port: the city is on the coast — there is sea within ~18 km of it. */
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

const cityLayer = new CityLayer(CITIES, R, isPort, (city, era) => has3DModel(city.name, era));
unitWorld.add(cityLayer.group);

// Rivers, palms along them, and the 3D cities and monuments of the earliest era.
const rivers = new RiverLayer();
unitWorld.add(rivers.group);
const palms = new PalmLayer();
unitWorld.add(palms.group);
const ancient = new AncientLayer(R, palms);
unitWorld.add(ancient.group);
rivers.ready.then(() => {
  // date palms in a band along both banks, denser near the water, only on land
  const rand = rng(77);
  for (const { p, side, halfKm } of rivers.banks(0.45)) {
    for (const s of [-1, 1]) {
      if (rand() > 0.55) continue;
      const off = halfKm + 0.25 + Math.pow(rand(), 2) * 3.5;
      const q = p.clone().addScaledVector(side, (s * off) / EARTH_RADIUS_KM).normalize();
      if (isWaterAt(q)) continue;
      palms.add(q, 0.7 + rand() * 0.5, rand() * 6.3);
    }
  }
  palms.flush();
});
/** By a river there is always water to drink. */
let byRiver = false;

// Hidden places (oases, tribes, merchants) — visible once you discover them.
const hiddenLayer = new HiddenLayer(R);
unitWorld.add(hiddenLayer.group);

/** Port (of the current era) whose square contains the point. */
function portAt(p: THREE.Vector3) {
  const city = cityLayer.cityAt(p);
  return city && isPort(city) ? city : null;
}

// Roads are built per era from its cities (and cached); what has been travelled is in progress.roads.
const roadLayer = new RoadLayer(progress.roads);
unitWorld.add(roadLayer.group);
const roadNetworks = new Map<number, Road[]>();
let costGrid: CostGrid | null = null; // traversal cost (for pathfinding) — once the relief has loaded
function showRoads(era: number) {
  if (!costGrid) {
    roadLayer.show([], era);
    hiddenLayer.setTrails([]);
    return;
  }
  if (!roadNetworks.has(era)) roadNetworks.set(era, buildRoadNetwork(CITIES.filter((c) => c.eras.includes(era)), costGrid));
  roadLayer.show(roadNetworks.get(era)!, era);
  hiddenLayer.setTrails(roadNetworks.get(era)!); // faint tracks from the roads towards the hidden places
}
terrainReady.then(() => {
  costGrid = buildCostGrid((lat, lon) => mask.at(lat, lon) === OCEAN, elevationAt, isIceAt);
  showRoads(cityLayer.currentEra);
  // wells across the deserts — away from cities and other hidden places
  hiddenLayer.add(
    generateWells((lat, lon) => mask.at(lat, lon) !== OCEAN && terrainAt(lat, lon) === "desert", [...CITIES, ...HIDDEN_PLACES]),
  );
});

// Fog of war: unexplored areas are hidden; ~200 km around the traveller are revealed.
const fog = new FogOfWar();
unitWorld.add(fog.mesh);
fog.reveal(walker.position);

// ---------- Debug mode (F2 or ?debug in the URL) ----------

const DEBUG_KEY = "history-cities:debug";
const debug = (() => {
  // revealAll: shows everything on the map (no fog + all hidden places), without giving XP
  const d = { noFog: false, noclip: false, speed: 1, revealAll: false };
  try {
    Object.assign(d, JSON.parse(localStorage.getItem(DEBUG_KEY) ?? "{}"));
  } catch {
    // doesn't matter
  }
  return d;
})();
const saveDebug = () => {
  try {
    localStorage.setItem(DEBUG_KEY, JSON.stringify(debug));
  } catch {
    // doesn't matter
  }
};
const applyFog = () => (fog.enabled = !debug.noFog && !debug.revealAll);
applyFog();

/** Is the traveller on a ship (water can only be crossed by ship — board and leave at a port). */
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
 * Moving with the rules: you can only enter water from a port (boarding a ship),
 * and only leave the ship at a port. The plane flies anywhere.
 */
function moveWalker(dt: number) {
  const before = walker.position.clone();
  walker.update(dt, readInput(), speedNowKmS / EARTH_RADIUS_KM);
  const water = isWaterAt(walker.position);
  if (transportNow === "plane" || debug.noclip) {
    onWater = water; // the plane (and the "walk anywhere" mode) are not stopped by the coast
  } else if (water !== onWater) {
    const port = portAt(walker.position) ?? portAt(before);
    if (port) {
      onWater = water;
      const ship = TRANSPORT[progress.seaKind(cityLayer.currentEra)];
      toast({ kind: "quest", text: onWater ? `⚓ Качи се на ${ship.name.toLowerCase()} в ${port.name}` : `⚓ Слезе на пристанище ${port.name}` });
    } else {
      // not allowed: move back
      walker.position.copy(before);
      walker.heading.addScaledVector(before, -walker.heading.dot(before)).normalize();
      hint(onWater ? "⚓ Можеш да слезеш само на пристанище" : "🌊 Не можеш да плуваш — качи се на кораб в пристанище ⚓");
    }
  }
  walker.onWater = onWater;

  // road underfoot: faster; travelled segments turn green
  const r = !onWater && transportNow !== "plane" ? roadLayer.roadAt(walker.position) : null;
  roadNow = r?.road ?? null;
  if (r?.changed) progress.saveSoon();

  if (!onWater && usesSupplies(transportNow)) {
    // mountains: no entry without gear (except on a road)
    const here = toLatLon(walker.position);
    const was = toLatLon(before);
    if (!debug.noclip && !progress.gear && !roadNow && terrainAt(here.lat, here.lon) === "mountain" && terrainAt(was.lat, was.lon) !== "mountain") {
      walker.position.copy(before);
      walker.heading.addScaledVector(before, -walker.heading.dot(before)).normalize();
      hint("⛰️ Нужна е планинска екипировка (🧗 при търговец) — или върви по пътя");
      return;
    }
    // supplies: food on land, water in the desert
    const km = before.angleTo(walker.position) * EARTH_RADIUS_KM;
    if (km > 0) showEvents(progress.consume(km, terrainNow === "desert" && !byRiver));
  }
}

const popup = document.getElementById("city-popup")!;
const CLOSE_AFTER_KM = 300; // the window closes on its own when the traveller moves away
let openCity: City | null = null;
let dismissedCity: City | null = null; // closed with ×: it doesn't reopen while the traveller is in the square

const q = (sel: string) => popup.querySelector(sel) as HTMLElement;

function showPopup(city: City | null) {
  openCity = city;
  popup.hidden = !city;
  if (!city) return;
  showPlace(null);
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

/** The city question: 4 answers, one attempt. A correct answer gives knowledge, which unlocks eras. */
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

/** A merchant's order in the city — or info about the current quest. */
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

/** Merchant in the larger cities: water, food, mountain gear. */
function renderShop(city: City) {
  renderShopIn(popup, hasMerchant(city));
}

/** The merchant in a window (of a city or a hidden place). */
function renderShopIn(root: HTMLElement, enabled: boolean) {
  const q = (sel: string) => root.querySelector(sel) as HTMLElement;
  const section = q(".popup-section.shop");
  section.hidden = !enabled;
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
        renderShopIn(root, enabled);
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

// ---------- Timeline: shows only the cities of the selected era ----------

const yearInput = document.getElementById("year") as HTMLInputElement;
const yearLabel = document.getElementById("year-label")!;
const eraLabel = document.getElementById("era-label")!;
const eraBands = document.getElementById("era-bands")!;

// Every era takes an equal part of the slider (otherwise 1950–2000 would be 1% of it).
// Value v ∈ [0, 100·N]: era = ⌊v/100⌋, and within it the year changes linearly.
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

// Bands under the slider; a click picks the middle of the era. Locked ones (🔒) are unlocked with knowledge.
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
  // not past the last unlocked era
  const maxValue = progress.unlockedEra >= ERAS.length - 1 ? ERAS.length * STEPS_PER_ERA : (progress.unlockedEra + 1) * STEPS_PER_ERA - 1;
  if (Number(yearInput.value) > maxValue) yearInput.value = String(maxValue);
  const { era, year } = sliderToYear(Number(yearInput.value));
  yearLabel.textContent = formatYear(year);
  eraLabel.textContent = `${ERAS[era].name} (${ERAS[era].label})`;
  for (const band of eraBands.children as HTMLCollectionOf<HTMLElement>) {
    band.classList.toggle("active", band.dataset.era === String(era));
  }
  cityLayer.setEra(era);
  ancient.setEra(era);
  showRoads(era);
  if (openCity && !cityLayer.isShown(openCity)) showPopup(null);
  else if (openCity) showPopup(openCity); // the question and the quest depend on the era
}
yearInput.addEventListener("input", applyYear);
// after dragging, focus goes back to the map so the arrow keys move the traveller
yearInput.addEventListener("change", () => yearInput.blur());
applyYear();

// ---------- Hidden places: discovery, window, hints ----------

const placePopup = $("place-popup");
const pq = (sel: string) => placePopup.querySelector(sel) as HTMLElement;
let openPlace: HiddenPlace | null = null;
let insidePlace: HiddenPlace | null = null; // the place whose circle the traveller is in now
const sensedHints = new Set<string>(); // places that already had a hint (this session)
const SENSE_HINT_GAP_MS = 4000;
let lastSenseHint = -Infinity;
const DIRECTION_WORDS = ["на север", "на североизток", "на изток", "на югоизток", "на юг", "на югозапад", "на запад", "на северозапад"];
const PLACE_REWARD: Record<HiddenPlace["kind"], string> = {
  oasis: "💧 Тук винаги можеш да напълниш водата (до 8).",
  tribe: "🍞 Племето винаги ще те нагости (храна до 8).",
  trader: "🛒 Търговецът продава вода, храна и екипировка.",
  settlement: "🪙 Жителите даряват пътниците с 5 жълтици (веднъж).",
  well: "💧 Малко вода за меховете (+3, веднъж).",
};

function showPlace(place: HiddenPlace | null) {
  openPlace = place;
  placePopup.hidden = !place;
  if (!place) return;
  if (openCity) showPopup(null);
  const kind = HIDDEN_KINDS[place.kind];
  pq("h2").textContent = `${kind.icon} ${place.name}`;
  pq(".place").textContent = `${kind.title} · скрито място`;
  pq(".significance").textContent = place.description;
  pq(".reward").textContent = PLACE_REWARD[place.kind];
  pq(".shop-msg").textContent = "";
  renderShopIn(placePopup, place.kind === "trader");
}
pq(".close").addEventListener("click", () => showPlace(null));

function updatePlaces() {
  // spotted from afar (SEE_KM): they appear on the map
  for (const seen of hiddenLayer.seen(walker.position, (pl) => progress.isDiscovered(pl))) showEvents(progress.spotPlace(seen));
  // entering (ENTER_KM): reward and window
  const place = hiddenLayer.placeAt(walker.position);
  if (place && place !== insidePlace) {
    showEvents(progress.enterPlace(place));
    showPlace(place);
  }
  insidePlace = place;
  if (openPlace && walker.position.angleTo(latLonToVec(openPlace.lat, openPlace.lon)) * EARTH_RADIUS_KM > 150) showPlace(null);

  // hint: the nearest undiscovered place nearby — with the direction to it.
  // One at a time (with a pause) so they don't pile up; wells get no hints.
  const now = performance.now();
  if (now - lastSenseHint > SENSE_HINT_GAP_MS) {
    const near = hiddenLayer
      .sensed(walker.position, (pl) => progress.isDiscovered(pl))
      .filter((pl) => pl.kind !== "well" && !sensedHints.has(pl.id))
      .map((pl) => ({ pl, d: walker.position.angleTo(latLonToVec(pl.lat, pl.lon)) }))
      .sort((a, b) => a.d - b.d)[0]?.pl;
    if (near) {
      sensedHints.add(near.id);
      lastSenseHint = now;
      const t = latLonToVec(near.lat, near.lon);
      const dir = t.clone().addScaledVector(walker.position, -t.dot(walker.position));
      const bearing = dir.lengthSq() > 1e-12 ? bearingOf(walker.position, dir.normalize()) : null;
      const where = bearing === null ? "" : ` — ${DIRECTION_WORDS[Math.round(bearing / 45) % 8]}`;
      toast({ kind: "sense", text: `${HIDDEN_KINDS[near.kind].icon} ${HIDDEN_KINDS[near.kind].sense}${where}` });
    }
  }
  hiddenLayer.update(
    (pl) => debug.revealAll || progress.isDiscovered(pl),
    cameraUnit.copy(camera.position).divideScalar(R),
    (pl) => debug.noFog || debug.revealAll || fog.isRevealed(pl.lat, pl.lon), // hints only where the map is revealed
    performance.now() / 1000,
  );
}

const previousPosition = walker.position.clone();

function updateCities() {
  const stepped = cityLayer.cityOnPath(previousPosition, walker.position);
  if (stepped) {
    const era = cityLayer.currentEra;
    const events = progress.visit(stepped, era);
    if (events.length) {
      showEvents(events);
      if (openCity === stepped) renderQuest(stepped); // the delivery is here — a new order
    }
  }
  if (stepped !== dismissedCity) dismissedCity = null;
  if (stepped && stepped !== openCity && stepped !== dismissedCity) showPopup(stepped);
  if (openCity && CityLayer.distanceKm(walker.position, openCity) > CLOSE_AFTER_KM) showPopup(null);
  cityLayer.update(
    openCity,
    cameraUnit.copy(camera.position).divideScalar(R),
    (city) => progress.hasVisited(city, cityLayer.currentEra),
    (city) => debug.noFog || debug.revealAll || fog.isRevealed(city.lat, city.lon),
  );
  previousPosition.copy(walker.position);
}
const cameraUnit = new THREE.Vector3();

// Marker above the traveller with a constant screen size — visible even when the traveller is tiny.
const marker = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#e53935";
  g.strokeStyle = "#fff";
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(32, 60); // tip pointing down — at the traveller
  g.lineTo(10, 24);
  g.arc(32, 24, 22, Math.PI, 0);
  g.closePath();
  g.fill();
  g.stroke();
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, sizeAttenuation: false, depthTest: false }));
  sprite.scale.set(0.035, 0.035, 1);
  sprite.center.set(0.5, 0); // the bottom edge of the image is at the position
  sprite.renderOrder = 1;
  scene.add(sprite);
  return sprite;
})();

// Pressed keys → traveller input
const keys = new Set<string>();
const CONTROL_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD"];
window.addEventListener("keydown", (e) => {
  if (guide.isOpen) return;
  if (eventCard.isOpen || journal.isOpen) {
    if (e.code === "Escape") journal.close();
    return;
  }
  if (e.code === "Escape" && plan) cancelPlan();
  if (e.code === "Enter" && plan) startTrip();
  if (CONTROL_KEYS.includes(e.code)) {
    e.preventDefault();
    if (trip) return; // on the road — the journey moves the traveller
    if (plan) cancelPlan(); // walking on foot discards the planned route
    setFollow(true); // walking brings the camera back to the traveller
    if (introPending) {
      // impatient player: skip the descent (smoothly)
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

/** Water or land, which terrain, what we travel with and how fast — for the current frame. */
function updateTransport() {
  const { lat, lon } = toLatLon(walker.position);
  terrainNow = onWater ? null : terrainAt(lat, lon);
  byRiver = !onWater && rivers.isNear(walker.position, 4);
  transportNow = progress.transport(cityLayer.currentEra, onWater);
  walker.setTransport(transportNow);
  const road = roadNow && transportNow !== "plane" ? roadStyle(cityLayer.currentEra).factor : 0;
  speedNowKmS = progress.speedKmS(transportNow, transportNow === "plane" ? null : terrainNow, road);
  if (usesSupplies(transportNow) && !onWater) speedNowKmS *= progress.supplyFactor(terrainNow === "desert" && !byRiver);
  speedNowKmS *= debug.speed;
}

function updateWhere() {
  const { lat, lon } = toLatLon(walker.position);
  const kind = mask.at(lat, lon);
  const f = (x: number) => Math.abs(x).toFixed(2);
  const city = openCity ? ` · 🏛️ ${openCity.name}` : "";
  whereEl.textContent = `${f(lat)}° ${lat >= 0 ? "с.ш." : "ю.ш."}, ${f(lon)}° ${lon >= 0 ? "и.д." : "з.д."} · ${PLACE_NAMES[kind]}${city}`;
}

// ---------- Turn-based journey: pick a destination, travel day by day, events on the road ----------

const routeLine = new RouteLine(R);
unitWorld.add(routeLine.group);
const tripPanel = new TripPanel();
const eventCard = new EventCard();
const journal = new Journal();
$("journal").addEventListener("click", () => journal.open(story.journal));

/** Seconds of animation per travel day. */
const DAY_SECONDS = 1.6;
const TRAVEL_ALTITUDE = 70 / EARTH_RADIUS_KM; // the camera rises a little while travelling
const SNAP_KM = 15; // a click this close to a city / discovered place targets it

type Plan = { route: Route; target: string; est: RouteEstimate };
type Trip = {
  route: Route;
  target: string;
  estDays: number;
  total: number; // effort at the destination
  effort: number; // where we are now
  dayStart: number;
  dayEnd: number;
  dayOfTrip: number;
  waiting: boolean; // the day is over — an event card is open
};
let plan: Plan | null = null;
let trip: Trip | null = null;
const tripPos = new THREE.Vector3();
const tripDir = new THREE.Vector3();

function directionWord(from: THREE.Vector3, to: THREE.Vector3) {
  const dir = to.clone().addScaledVector(from, -to.dot(from));
  const bearing = dir.lengthSq() > 1e-12 ? bearingOf(from, dir.normalize()) : null;
  return bearing === null ? "" : DIRECTION_WORDS[Math.round(bearing / 45) % 8];
}

/** The destination for a clicked point: a nearby (revealed) city or discovered place, else the point itself. */
function resolveTarget(p: THREE.Vector3): { point: THREE.Vector3; name: string } {
  const revealed = (lat: number, lon: number) => debug.noFog || debug.revealAll || fog.isRevealed(lat, lon);
  let best: { point: THREE.Vector3; name: string; km: number } | null = null;
  for (const c of CITIES) {
    if (!cityLayer.isShown(c) || !revealed(c.lat, c.lon)) continue;
    const km = CityLayer.distanceKm(p, c);
    if (km < SNAP_KM && (!best || km < best.km)) best = { point: latLonToVec(c.lat, c.lon), name: c.name, km };
  }
  for (const pl of hiddenLayer.places) {
    if (!progress.isDiscovered(pl) && !debug.revealAll) continue;
    const v = latLonToVec(pl.lat, pl.lon);
    const km = p.angleTo(v) * EARTH_RADIUS_KM;
    if (km < SNAP_KM && (!best || km < best.km)) best = { point: v, name: `${HIDDEN_KINDS[pl.kind].icon} ${pl.name}`, km };
  }
  if (best) return best;
  const { lat, lon } = toLatLon(p);
  const unknown = !revealed(lat, lon);
  return { point: p, name: unknown ? `непознатата земя на ${directionWord(walker.position, p).replace("на ", "")}` : "избраното място" };
}

function cancelPlan() {
  plan = null;
  routeLine.clear();
  if (!trip) tripPanel.hide();
}

function planTrip(clicked: THREE.Vector3) {
  if (trip || eventCard.isOpen) return;
  if (!costGrid) return hint("🗺️ Картата още се зарежда…");
  if (onWater) return hint("⚓ Пътуването по вода още не е готово — слез на пристанище");
  if (isWaterAt(clicked)) return hint("🌊 Там е вода — избери място на сушата");
  const { point, name } = resolveTarget(clicked);
  if (walker.position.angleTo(point) * EARTH_RADIUS_KM < 3) return hint("📍 Вече си тук");
  const era = cityLayer.currentEra;
  const kind = progress.landKind(era);
  const route = planRoute(costGrid, walker.position, point, kind, {
    factor: (p) => {
      const { lat, lon } = toLatLon(p);
      return progress.terrainFactor(kind, terrainAt(lat, lon));
    },
    isDesert: (p) => {
      const { lat, lon } = toLatLon(p);
      return terrainAt(lat, lon) === "desert";
    },
    byRiver: (p) => rivers.isNear(p, 4),
  });
  if (!route) return hint("🚫 Дотам няма път по суша");
  const est = estimate(route);
  plan = { route, target: name, est };
  routeLine.show(route.points);
  const warns: string[] = [];
  if (est.food > progress.food) warns.push("храната няма да стигне — гладен вървиш наполовина");
  if (est.water > progress.water) warns.push("водата няма да стигне за пустинята");
  const straight = walker.position.angleTo(point) * EARTH_RADIUS_KM;
  if (route.km > straight * 1.5 && route.km - straight > 30) warns.push("пътят заобикаля планини или вода");
  tripPanel.plan(name, route.km, est, { food: progress.food, water: progress.water }, warns.length ? `⚠️ ${warns.join("; ")}` : null);
}

function startTrip() {
  if (!plan) return;
  const total = plan.route.effort[plan.route.effort.length - 1];
  trip = { route: plan.route, target: plan.target, estDays: plan.est.days, total, effort: 0, dayStart: 0, dayEnd: 0, dayOfTrip: 0, waiting: false };
  plan = null;
  showPopup(null);
  showPlace(null);
  dismissedCity = cityLayer.cityAt(walker.position); // leaving: don't reopen the window of the city we start from
  setFollow(true);
  altitudeGoal = Math.max(altitudeGoal, TRAVEL_ALTITUDE);
  startDay();
}

/** A new travel day: how far it reaches depends on hunger and thirst. */
function startDay() {
  if (!trip) return;
  const i = indexAt(trip.route, trip.effort);
  const desertNow = trip.route.desert[i] && !trip.route.river[i];
  const budget = usesSupplies(transportNow) ? progress.supplyFactor(desertNow) : 1;
  trip.dayStart = trip.effort;
  trip.dayEnd = Math.min(trip.total, trip.effort + budget);
  trip.dayOfTrip++;
  trip.waiting = false;
  routeLine.show(trip.route.points, i);
  tripPanel.travel(trip.target, story.day, trip.dayOfTrip, trip.estDays);
}

function placeOnRoute() {
  if (!trip) return;
  pointAt(trip.route, trip.effort, tripPos, tripDir);
  walker.position.copy(tripPos);
  if (tripDir.lengthSq() > 0.5) walker.heading.copy(tripDir);
}

const IDLE: WalkInput = { forward: 0, turn: 0, run: false };
const WALKING: WalkInput = { forward: 1, turn: 0, run: false };

function updateTrip(dt: number) {
  if (!trip || trip.waiting || guide.isOpen) {
    walker.update(dt, IDLE, 0);
    return;
  }
  const rate = (trip.dayEnd - trip.dayStart) / DAY_SECONDS;
  trip.effort = Math.min(trip.dayEnd, trip.effort + rate * dt);
  placeOnRoute();
  walker.update(dt, WALKING, 0); // moved along the route already — only the walking animation
  const r = roadLayer.roadAt(walker.position); // travelled road segments turn green as before
  roadNow = r?.road ?? null;
  if (r?.changed) progress.saveSoon();
  if (trip.effort >= trip.dayEnd) endOfDay();
}

function endOfDay() {
  if (!trip) return;
  const desert = dayInDesert(trip.route, trip.dayStart, trip.effort);
  story.day++;
  story.save();
  if (usesSupplies(transportNow)) showEvents(progress.consumeDay(desert));
  if (trip.effort >= trip.total) return finishTrip(true);
  trip.waiting = true;
  const { lat, lon } = toLatLon(walker.position);
  const i = indexAt(trip.route, trip.effort);
  const ctx: EventContext = {
    era: cityLayer.currentEra,
    lat,
    lon,
    desert: trip.route.desert[i],
    river: trip.route.river[i],
    mount: progress.mount,
    gold: progress.gold,
    food: progress.food,
    water: progress.water,
  };
  const ev = story.pickEvent(ctx);
  if (ev) showJourneyEvent(ev, ctx);
  else startDay();
}

function showJourneyEvent(ev: JourneyEvent, ctx: EventContext) {
  story.markSeen(ev);
  let stop = false;
  eventCard.show(
    ev,
    story.day,
    (c) => story.blocked(c, ctx),
    (c) => {
      if (c.journal) story.write(c.journal);
      stop = !!c.effect?.stop;
      return applyEffect(c.effect, ctx.desert && !ctx.river);
    },
    () => {
      if (!trip) return;
      if (stop || trip.effort >= trip.total) finishTrip(trip.effort >= trip.total);
      else startDay();
    },
  );
}

/** Applies a choice's consequences; returns extra lines for the card (e.g. what the rumor revealed). */
function applyEffect(e: Effect | undefined, desert: boolean): string[] {
  if (!e) return [];
  const lines: string[] = [];
  progress.gold = Math.max(0, progress.gold + (e.gold ?? 0));
  progress.food = Math.max(0, progress.food + (e.food ?? 0));
  progress.water = Math.max(0, progress.water + (e.water ?? 0));
  if (e.xp) showEvents(progress.addXp(e.xp));
  if (e.flag) story.setFlag(e.flag);
  for (let d = 0; d < (e.days ?? 0); d++) {
    story.day++;
    if (usesSupplies(transportNow)) showEvents(progress.consumeDay(desert));
  }
  if (e.advance && trip) {
    trip.effort = Math.min(trip.total, trip.effort + e.advance);
    placeOnRoute();
  }
  if (e.rumor) lines.push(rumor());
  story.save();
  progress.save();
  updateHud();
  return lines;
}

/** Someone tells you about the nearest undiscovered hidden place: it appears on the map. */
function rumor() {
  const near = hiddenLayer.places
    .filter((pl) => pl.kind !== "well" && !progress.isDiscovered(pl))
    .map((pl) => {
      const v = latLonToVec(pl.lat, pl.lon);
      return { pl, v, km: walker.position.angleTo(v) * EARTH_RADIUS_KM };
    })
    .filter((o) => o.km < 400)
    .sort((a, b) => a.km - b.km)[0];
  if (!near) return "…но не научаваш нищо ново: всички места наоколо вече ги знаеш.";
  showEvents(progress.spotPlace(near.pl));
  fog.reveal(near.v, 25);
  const k = HIDDEN_KINDS[near.pl.kind];
  return `🗺️ ${k.icon} ${near.pl.name} (${k.title.toLowerCase()}) — на около ${Math.round(near.km / 5) * 5} км ${directionWord(walker.position, near.v)}. Отбелязано е на картата.`;
}

function finishTrip(arrived: boolean) {
  if (!trip) return;
  const t = trip;
  trip = null;
  routeLine.clear();
  tripPanel.hide();
  altitudeGoal = PLAY_ALTITUDE;
  if (!arrived && t.effort > t.dayStart + 0.1) story.day++; // a partial day still counts
  story.save();
  toast({ kind: "quest", text: arrived ? `🏁 Пристигна: ${t.target} · ${t.dayOfTrip} ${t.dayOfTrip === 1 ? "ден" : "дни"} път` : "⛺ Спря да почиваш" });
  updateHud();
}

tripPanel.onGo = startTrip;
tripPanel.onCancel = cancelPlan;
tripPanel.onStop = () => finishTrip(false);

// Clicking the map (without dragging) picks a destination; a double click keeps its old meaning.
const raycaster = new THREE.Raycaster();
const globeSphere = new THREE.Sphere(new THREE.Vector3(), R);
let clickTimer: ReturnType<typeof setTimeout> | null = null;
function clickedPoint(x: number, y: number) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.ray.intersectSphere(globeSphere, new THREE.Vector3());
  return hit ? hit.divideScalar(R).normalize() : null;
}
function onMapClick(x: number, y: number) {
  if (clickTimer) clearTimeout(clickTimer);
  clickTimer = setTimeout(() => {
    clickTimer = null;
    const p = clickedPoint(x, y);
    if (p) planTrip(p);
  }, 260);
}

// ---------- Camera ----------

// The camera looks at a point on the surface — the "focus" — from height `altitude`, tilted by `tilt`
// from the vertical and rotated by `yaw` relative to the direction `focusHeading`.
// When following, the focus is the traveller; in free navigation (left button) it moves with the mouse.
// Everything here is in unit-sphere units; at the end it is multiplied by R.
//   left button + drag  — move around the map (free navigation)
//   right button + drag — rotate (yaw) and tilt
//   wheel               — height
const MIN_TILT = 0;
const MAX_TILT = THREE.MathUtils.degToRad(85);
const DEFAULT_TILT = THREE.MathUtils.degToRad(35);
const MIN_ALTITUDE = 2 / EARTH_RADIUS_KM;
const MAX_ALTITUDE = 4;
const PLAY_ALTITUDE = 35 / EARTH_RADIUS_KM; // play height: ~35 km
const INTRO_ALTITUDE = 3.2; // at the start the whole globe is visible
const INTRO_DELAY_MS = 700;
const INTRO_DURATION_MS = 3500;
let tilt = 0;
let yaw = 0;
let altitude = INTRO_ALTITUDE;
let altitudeGoal = INTRO_ALTITUDE; // the wheel changes the target, and the height follows it smoothly
// Smooth camera transition (when returning to the traveller); otherwise the camera stays exactly in place
// so it doesn't lag behind when riding fast.
let smoothUntil = 0;
const smoothCamera = () => (smoothUntil = performance.now() + 1200);
// Initial descent from the whole globe to the traveller (after the map has loaded);
// stops if the user interacts.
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
  const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; // ease in and out
  altitude = altitudeGoal = Math.exp(THREE.MathUtils.lerp(Math.log(INTRO_ALTITUDE), Math.log(PLAY_ALTITUDE), e));
  tilt = THREE.MathUtils.lerp(0, DEFAULT_TILT, e);
  if (t >= 1) stopIntro();
}
const focus = walker.position.clone(); // the point we look at
const focusHeading = walker.heading.clone(); // "forward" at yaw = 0 (tangent vector)
const lookTarget = new THREE.Vector3(); // smoothly follows focus (in scene scale)
const viewForward = new THREE.Vector3(); // the "up the screen" direction, along the surface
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

/** Screen "up": perpendicular to the view, in the plane of the vertical and the direction. */
function eyeUp(out: THREE.Vector3) {
  return out.copy(focus).multiplyScalar(Math.sin(tilt)).addScaledVector(viewForward, Math.cos(tilt));
}

/** Moves the focus along the sphere: along `along` by `angle` radians (the direction is carried along). */
// ---------- Compass ----------

const compass = document.getElementById("compass")!;
const compassRose = document.getElementById("compass-rose")!;
const compassNeedle = document.getElementById("compass-needle")!;
const compassText = document.getElementById("compass-text")!;
const compassTarget = document.getElementById("compass-target")!;
const DIRECTIONS = ["С", "СИ", "И", "ЮИ", "Ю", "ЮЗ", "З", "СЗ"];
const compassLetters = [...compassRose.querySelectorAll("text")];

/**
 * Bearing (degrees, clockwise from north) of tangent vector `dir` at point `at`.
 * Returns null at the pole itself, where directions are undefined.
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
  const view = bearingOf(focus, viewForward); // which way is "up" on the screen
  const heading = bearingOf(walker.position, walker.heading); // which way the traveller faces
  if (view !== null) {
    compassRose.setAttribute("transform", `rotate(${-view} 50 50)`);
    // the letters move with the rose but stay upright
    for (const t of compassLetters) t.setAttribute("transform", `rotate(${view} ${t.getAttribute("x")} ${t.getAttribute("y")})`);
  }
  if (view !== null && heading !== null) compassNeedle.setAttribute("transform", `rotate(${heading - view} 50 50)`);
  compassText.textContent = heading === null ? "полюс" : `${DIRECTIONS[Math.round(heading / 45) % 8]} · ${Math.round(heading)}°`;

  // blue arrow: direction to the quest target (along the great circle)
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

// Clicking the compass: north up on the screen.
compass.addEventListener("click", () => {
  const headingBearing = bearingOf(focus, focusHeading);
  if (headingBearing === null) return;
  // viewForward = focusHeading rotated by yaw clockwise → bearing = heading + yaw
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
  pressAt = { x: e.clientX, y: e.clientY, moved: 0 };
  canvas.setPointerCapture(e.pointerId);
  if (e.button === 0) canvas.style.cursor = "grabbing";
});
canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  drag.x = e.clientX;
  drag.y = e.clientY;
  if (pressAt) pressAt.moved += Math.abs(dx) + Math.abs(dy);
  if (drag.button === 2) {
    yaw += dx * 0.006;
    tilt = THREE.MathUtils.clamp(tilt - dy * 0.006, MIN_TILT, MAX_TILT);
    return;
  }
  // Left button: the map is "grabbed" — how many radians on the sphere one pixel is at this height.
  if (pressAt && pressAt.moved < 6) return; // could still be a click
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
let pressAt: { x: number; y: number; moved: number } | null = null;
canvas.addEventListener("pointerup", (e) => {
  // a left click without dragging: pick a destination
  if (e.button === 0 && pressAt && pressAt.moved < 6) {
    onMapClick(e.clientX, e.clientY);
  }
  pressAt = null;
  endDrag();
});
canvas.addEventListener("pointercancel", () => {
  pressAt = null;
  endDrag();
});

// Double click — back to the traveller, right behind them.
canvas.addEventListener("dblclick", () => {
  if (clickTimer) clearTimeout(clickTimer);
  clickTimer = null;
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

// ---------- Loop ----------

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
  if (trip) updateTrip(dt);
  else moveWalker(dt);
  fog.reveal(walker.position);
  fog.flush();
  updateCities();
  updatePlaces();
  updateHud();

  // The marker is shown when the traveller is smaller than ~15 px on screen.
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
  // the height smoothly follows the wheel (on a log scale)
  altitude = Math.exp(THREE.MathUtils.lerp(Math.log(altitude), Math.log(altitudeGoal), 1 - Math.pow(0.002, dt)));
  eyePosition(eye);
  focusWorld.copy(focus).multiplyScalar(R);
  eyeUp(upTarget);
  if (time < smoothUntil) {
    const t = 1 - Math.pow(0.0005, dt); // smooth catch-up during a transition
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
  atmosphere.update(focus, camera, R);
  const cameraKm = (camera.position.length() / R - 1) * EARTH_RADIUS_KM;
  rivers.update(cameraKm);
  palms.update(cameraKm);
  ancient.update(cameraUnit.copy(camera.position).divideScalar(R), (lat, lon) => debug.noFog || debug.revealAll || fog.isRevealed(lat, lon));

  // The camera near plane grows with altitude: this keeps depth precise so the fog
  // (250 m above ground) doesn't "leak" from afar. Below ~200 km it stays small because of the traveller (4–10 km).
  const altitudeKm = (camera.position.length() / R - 1) * EARTH_RADIUS_KM;
  const near = altitudeKm > 200 ? 0.3 * (altitudeKm / EARTH_RADIUS_KM) * R : 0.005;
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

// ---------- Debug panel ----------

const debugPanel = $("debug-panel");
const debugSpeed = $("debug-speed") as HTMLInputElement;
const debugSpeedLabel = $("debug-speed-label");
const debugNoFog = $("debug-nofog") as HTMLInputElement;
const debugNoclip = $("debug-noclip") as HTMLInputElement;
const debugRevealAll = $("debug-revealall") as HTMLInputElement;
debugRevealAll.addEventListener("change", () => {
  debug.revealAll = debugRevealAll.checked;
  applyFog();
  saveDebug();
});

function renderDebug() {
  debugNoFog.checked = debug.noFog;
  debugRevealAll.checked = debug.revealAll;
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
  applyFog();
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
