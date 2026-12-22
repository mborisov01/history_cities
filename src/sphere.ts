import * as THREE from "three";
import ThreeGlobe from "three-globe";
import { buildContinentMask, OCEAN } from "./earth";
import { createEarthMesh } from "./earthMaterial";
import { CITIES, ERAS, formatYear, type City } from "./cities";
import { CityLayer, latLonToVec } from "./cityLayer";
import { Walker, type WalkInput } from "./walker";
import { MOUNTS, Progress, type GameEvent } from "./game";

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
unitWorld.add(createEarthMesh(renderer, () => startIntro()));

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
walker.setMount(progress.mount);
unitWorld.add(walker.object);

// ---------- Табло: животно, XP, скорост, следваща цел; съобщения ----------

const hudIcon = document.getElementById("hud-icon")!;
const hudMount = document.getElementById("hud-mount")!;
const hudXp = document.getElementById("hud-xp")!;
const hudSpeed = document.getElementById("hud-speed")!;
const hudCities = document.getElementById("hud-cities")!;
const hudGoal = document.getElementById("hud-goal")!;
const hudBar = document.getElementById("hud-bar")!;
const toasts = document.getElementById("toasts")!;

function updateHud() {
  const m = MOUNTS[progress.mount];
  hudIcon.textContent = m.icon;
  hudMount.textContent = m.name;
  hudXp.textContent = String(progress.xp);
  hudSpeed.textContent = `${Math.round(progress.speedKmS)} км/с`;
  hudCities.textContent = String(progress.visitedCount);
  hudGoal.textContent = progress.nextGoal;
  hudBar.style.width = `${Math.round(progress.goalProgress * 100)}%`;
}

function toast(event: GameEvent) {
  const el = document.createElement("div");
  el.className = `toast ${event.kind}`;
  el.textContent = event.text;
  toasts.append(el);
  setTimeout(() => el.classList.add("hide"), event.kind === "mount" ? 4500 : 2600);
  setTimeout(() => el.remove(), event.kind === "mount" ? 5200 : 3300);
}

document.getElementById("hud-reset")!.addEventListener("click", () => {
  if (!confirm("Да започнем ли играта отначало? XP и животните ще се загубят.")) return;
  progress.reset();
  walker.setMount(progress.mount);
  updateHud();
});
updateHud();

// ---------- Древните градове ----------

const cityLayer = new CityLayer(CITIES, R);
unitWorld.add(cityLayer.group);

const popup = document.getElementById("city-popup")!;
const CLOSE_AFTER_KM = 300; // прозорецът се затваря сам, когато човечето се отдалечи
let openCity: City | null = null;
let dismissedCity: City | null = null; // затворен с ×: не се отваря пак, докато човечето е в квадратчето

function showPopup(city: City | null) {
  openCity = city;
  popup.hidden = !city;
  if (!city) return;
  popup.querySelector("h2")!.textContent = city.name;
  popup.querySelector(".place")!.textContent = city.place;
  popup.querySelector(".significance")!.textContent = city.significance;
  popup.querySelector(".period")!.textContent = city.period;
  popup.querySelector(".history")!.textContent = city.history;
}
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

// Ленти под плъзгача; клик избира средата на епохата.
ERAS.forEach((era, i) => {
  const band = document.createElement("button");
  band.className = "era-band" + (era.to <= 0 ? " bc" : "");
  band.textContent = era.short;
  band.title = `${era.name} (${era.label})`;
  band.dataset.era = String(i);
  band.addEventListener("click", () => {
    yearInput.value = String(i * STEPS_PER_ERA + STEPS_PER_ERA / 2);
    applyYear();
  });
  eraBands.append(band);
});

function applyYear() {
  const { era, year } = sliderToYear(Number(yearInput.value));
  yearLabel.textContent = formatYear(year);
  eraLabel.textContent = `${ERAS[era].name} (${ERAS[era].label})`;
  for (const band of eraBands.children as HTMLCollectionOf<HTMLElement>) {
    band.classList.toggle("active", band.dataset.era === String(era));
  }
  cityLayer.setEra(era);
  if (openCity && !cityLayer.isShown(openCity)) showPopup(null);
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
    const events = progress.visit(stepped, era, ERAS[era].name);
    if (events.length) {
      events.forEach(toast);
      walker.setMount(progress.mount);
      updateHud();
    }
  }
  if (stepped !== dismissedCity) dismissedCity = null;
  if (stepped && stepped !== openCity && stepped !== dismissedCity) showPopup(stepped);
  if (openCity && CityLayer.distanceKm(walker.position, openCity) > CLOSE_AFTER_KM) showPopup(null);
  cityLayer.update(openCity, cameraUnit.copy(camera.position).divideScalar(R), (city) =>
    progress.hasVisited(city, cityLayer.currentEra),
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

function updateWhere() {
  const { lat, lon } = toLatLon(walker.position);
  const kind = mask.at(lat, lon);
  walker.swimming = kind === OCEAN;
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
  walker.update(dt, readInput(), progress.speedKmS / EARTH_RADIUS_KM);
  updateCities();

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

resize();
camera.position.copy(eyePosition(eye));
lookTarget.copy(walker.position).multiplyScalar(R);
eyeUp(camera.up);
camera.lookAt(lookTarget);
requestAnimationFrame(frame);
