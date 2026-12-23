// Game progress: XP, animals, knowledge (unlocks eras), delivery quests and transport.
// Saved in localStorage so it survives a reload.

import { CITIES, ERAS, type City } from "../data/cities";
import type { TerrainKind } from "../world/terrain";
import type { VisitedRoads } from "../world/roads";
import type { HiddenPlace } from "../data/hiddenPlaces";

// ---------- Transport ----------

export type LandKind = "foot" | "camel" | "horse" | "train" | "car" | "plane";
/** Travelling on water is only possible by ship — you board and leave at a port. */
export type SeaKind = "boat" | "galley" | "caravel" | "steamship";
export type TransportKind = LandKind | SeaKind;
/** Animals are earned in the game; machines come with the era. */
export type AnimalKind = "foot" | "camel" | "horse";

export const TRANSPORT: Record<TransportKind, { name: string; icon: string; baseKmS: number }> = {
  // slower — for a sense of scale and distance
  foot: { name: "Пеш", icon: "🚶", baseKmS: 7 },
  camel: { name: "Камила", icon: "🐪", baseKmS: 16 },
  horse: { name: "Конче", icon: "🐎", baseKmS: 32 },
  train: { name: "Влак", icon: "🚂", baseKmS: 54 },
  car: { name: "Автомобил", icon: "🚗", baseKmS: 65 },
  plane: { name: "Самолет", icon: "✈️", baseKmS: 126 },
  boat: { name: "Лодка", icon: "🛶", baseKmS: 11 },
  galley: { name: "Галера", icon: "🚣", baseKmS: 16 },
  caravel: { name: "Каравела", icon: "⛵", baseKmS: 30 },
  steamship: { name: "Параход", icon: "🚢", baseKmS: 50 },
};

/** From which era (index into ERAS) the vehicle is available. */
const LAND_FROM_ERA: [LandKind, number][] = [
  ["plane", 11], // 1950–2000
  ["car", 10], // 1900–1950
  ["train", 9], // 1800–1900
];
const SEA_FROM_ERA: [SeaKind, number][] = [
  ["steamship", 9], // 1800–1900
  ["caravel", 8], // 1500–1800
  ["galley", 3], // 1000–500 BC — the Phoenician ships
]; // before that — a sailing boat

/** How the terrain affects speed (multiplier) for each land vehicle. */
const TERRAIN_SPEED: Record<LandKind, Partial<Record<TerrainKind, number>>> = {
  foot: { mountain: 0.6, desert: 0.8, forest: 0.8, ice: 0.6 },
  camel: { desert: 1.4, mountain: 0.6, forest: 0.7, ice: 0.5, tundra: 0.8 },
  horse: { grass: 1.3, tundra: 1.1, desert: 0.7, mountain: 0.7, forest: 0.8, ice: 0.5 },
  train: { mountain: 0.7, ice: 0.6 },
  car: { mountain: 0.7, forest: 0.9, ice: 0.6 },
  plane: {},
};

export const TERRAIN_NAMES: Record<TerrainKind, string> = {
  desert: "Пустиня",
  forest: "Гора",
  mountain: "Планина",
  ice: "Лед",
  tundra: "Тундра",
  grass: "Равнина",
};

// ---------- Rules ----------

export const XP_PER_CITY = 1; // new city (in a given era)
export const XP_PER_ERA = 2; // first city in a new era
export const XP_PER_ANSWER = 1; // correct answer to a question
export const SPEED_PER_XP = 0.03; // each XP point: +3% speed…
export const MAX_XP_BONUS = 3; // …up to ×3
export const CAMEL_XP = 10;
export const HORSE_MESOPOTAMIA_CITIES = 5;
/** The eras "around 1000 BC": 1600–1000 and 1000–500 BC (indices into ERAS). */
export const HORSE_ERAS = [2, 3];
/** How many correct answers in the latest unlocked era unlock the next one. */
export const KNOWLEDGE_TO_UNLOCK = 4;

// ---------- Gold, supplies, merchants ----------

export const GOLD_PER_QUEST = 10;
export const START_GOLD = 100;
export const START_SUPPLIES = 5;
/** Consumption: food — on land; water — only in the desert (km per unit). */
export const FOOD_KM = 300;
export const WATER_KM = 150;
/** Without food/water you are slower. */
export const HUNGRY_FACTOR = 0.5;
export const THIRSTY_FACTOR = 0.4;

export type ShopItem = "water" | "food" | "gear";
export const SHOP: Record<ShopItem, { name: string; icon: string; price: number; note: string }> = {
  water: { name: "Вода", icon: "💧", price: 2, note: "1 на ден път в пустинята (до река — без)" },
  food: { name: "Храна", icon: "🍞", price: 3, note: "1 на ден път" },
  gear: { name: "Планинска екипировка", icon: "🧗", price: 25, note: "за постоянно — минаваш през планините" },
};

/** Merchants are in the larger cities: the ones in the list and cities present in at least 3 eras. */
const MERCHANT_CITIES = new Set([
  "Урук", "Ур", "Мемфис", "Мохенджо-Даро", "Суза", // early bronze
  "Вавилон", "Библос", "Кносос", "Троя", "Мари", // middle bronze
  "Хатуса", "Микена", "Угарит", "Тир", "Ниневия", "Анянг", // late bronze
]);
export const hasMerchant = (city: City) => MERCHANT_CITIES.has(city.name) || city.eras.length >= 3;

/**
 * Hidden places: XP when you spot them (less for wells);
 * on entering: an oasis refills water and a tribe gives food (up to REFILL_TO, every time),
 * a settlement gives gold and a well a little water (once).
 */
export const XP_PER_DISCOVERY = 3;
export const XP_PER_WELL = 1;
export const REFILL_TO = 8;
export const SETTLEMENT_GOLD = 5;
export const WELL_WATER = 3;

/** Animals and walking consume supplies; ships and machines don't. */
export const usesSupplies = (kind: TransportKind) => kind === "foot" || kind === "camel" || kind === "horse";

/** Mesopotamia: the Tigris and Euphrates valleys (roughly a latitude/longitude rectangle). */
export function isMesopotamia(city: City) {
  return city.lat >= 29 && city.lat <= 37.5 && city.lon >= 38.5 && city.lon <= 48.5;
}

export type GameEvent = { text: string; kind: "xp" | "era" | "mount" | "quest" | "knowledge" | "sense" };

export type Quest = {
  item: string;
  from: string; // city name
  to: string; // city name
  era: number;
  distanceKm: number;
  reward: number;
};

type Saved = {
  xp: number;
  visits: string[];
  eras: number[];
  mesopotamia: string[];
  horseEra: boolean;
  mount: AnimalKind;
  unlockedEra?: number;
  knowledge?: Record<string, number>;
  answers?: Record<string, boolean>;
  quest?: Quest | null;
  roads?: Record<string, number[]>;
  gold?: number;
  water?: number;
  food?: number;
  gear?: boolean;
  discovered?: string[];
  claimed?: string[];
};

const STORAGE_KEY = "history-cities:progress";
const key = (city: City, era: number) => `${city.name}@${era}`;

export class Progress {
  xp = 0;
  /** The earned animal (on foot / camel / horse). */
  mount: AnimalKind = "foot";
  /** The latest unlocked era (index into ERAS). */
  unlockedEra = 0;
  quest: Quest | null = null;
  gold = START_GOLD;
  /** Supplies (fractional — consumed gradually; shown rounded up). */
  water = START_SUPPLIES;
  food = START_SUPPLIES;
  /** Mountain gear. */
  gear = false;
  private visits = new Set<string>(); // "city@era"
  private discovered = new Set<string>(); // ids of spotted hidden places
  private claimed = new Set<string>(); // one-time rewards (settlements, wells) that have been collected
  private eras = new Set<number>();
  private mesopotamia = new Set<string>();
  private horseEra = false;
  private knowledge: Record<number, number> = {};
  private answers: Record<string, boolean> = {}; // "city@era" → whether the answer was correct

  constructor() {
    this.load();
  }

  get visitedCount() {
    return this.visits.size;
  }

  hasVisited(city: City, era: number) {
    return this.visits.has(key(city, era));
  }

  // ---------- Transport ----------

  /** Land vehicle in a given era: machines come with the era, otherwise the earned animal. */
  landKind(era: number): LandKind {
    for (const [kind, from] of LAND_FROM_ERA) if (era >= from) return kind;
    return this.mount;
  }

  /** Ship in a given era (the earliest is a sailing boat). */
  seaKind(era: number): SeaKind {
    for (const [kind, from] of SEA_FROM_ERA) if (era >= from) return kind;
    return "boat";
  }

  /** What you are travelling with now: the plane also flies over water. */
  transport(era: number, inWater: boolean): TransportKind {
    const land = this.landKind(era);
    if (land === "plane" || !inWater) return land;
    return this.seaKind(era);
  }

  get xpFactor() {
    return Math.min(MAX_XP_BONUS, 1 + SPEED_PER_XP * this.xp);
  }

  /** Terrain multiplier (land only). */
  terrainFactor(kind: TransportKind, terrain: TerrainKind) {
    return (TERRAIN_SPEED as Record<string, Partial<Record<TerrainKind, number>>>)[kind]?.[terrain] ?? 1;
  }

  /**
   * Speed in km/s: the vehicle's base speed × XP × terrain.
   * On a road the terrain doesn't hinder you — the road multiplier applies (roads are the fastest).
   */
  speedKmS(kind: TransportKind, terrain: TerrainKind | null, roadFactor = 0) {
    const ground = terrain ? this.terrainFactor(kind, terrain) : 1;
    return TRANSPORT[kind].baseKmS * this.xpFactor * Math.max(ground, roadFactor);
  }

  // ---------- Travelled roads ----------

  /** Road segments that have been travelled (shared with RoadLayer). */
  readonly roads: VisitedRoads = new Map();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  /** Saves a bit later (segments change often when moving fast). */
  saveSoon() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 1500);
  }

  // ---------- Visits ----------

  /** Visiting a city in a given era. Returns the events to show. */
  visit(city: City, era: number): GameEvent[] {
    const events: GameEvent[] = [];
    // quest delivery
    if (this.quest && this.quest.to === city.name && this.quest.era === era) {
      this.xp += this.quest.reward;
      this.gold += GOLD_PER_QUEST;
      events.push({ kind: "quest", text: `📦 Достави ${this.quest.item} в ${city.name} · +${this.quest.reward} XP · +${GOLD_PER_QUEST} 🪙` });
      this.quest = null;
    }
    const k = key(city, era);
    if (!this.visits.has(k)) {
      this.visits.add(k);
      this.xp += XP_PER_CITY;
      events.push({ kind: "xp", text: `+${XP_PER_CITY} XP · ${city.name}` });
      if (!this.eras.has(era)) {
        this.eras.add(era);
        this.xp += XP_PER_ERA;
        events.push({ kind: "era", text: `Нова епоха: ${ERAS[era].name} · +${XP_PER_ERA} XP` });
      }
      if (isMesopotamia(city)) this.mesopotamia.add(city.name);
      if (HORSE_ERAS.includes(era)) this.horseEra = true;
    }
    events.push(...this.checkMount());
    this.save();
    return events;
  }

  private checkMount(): GameEvent[] {
    const before = this.mount;
    if (this.mount !== "horse" && this.mesopotamia.size >= HORSE_MESOPOTAMIA_CITIES && this.horseEra) this.mount = "horse";
    else if (this.mount === "foot" && this.xp >= CAMEL_XP) this.mount = "camel";
    if (this.mount === before) return [];
    const t = TRANSPORT[this.mount];
    return [{ kind: "mount", text: `${t.icon} Вече яздиш ${t.name.toLowerCase()}! Скоростта расте.` }];
  }

  // ---------- Knowledge (questions) ----------

  /** undefined = not answered yet; true/false = correct/wrong answer. */
  answerOf(city: City, era: number) {
    return this.answers[key(city, era)];
  }

  knowledgeIn(era: number) {
    return this.knowledge[era] ?? 0;
  }

  /** Answering the city's question. A correct answer gives knowledge (and XP); knowledge unlocks eras. */
  answer(city: City, era: number, correct: boolean): GameEvent[] {
    const k = key(city, era);
    if (k in this.answers) return [];
    this.answers[k] = correct;
    const events: GameEvent[] = [];
    if (correct) {
      this.knowledge[era] = this.knowledgeIn(era) + 1;
      this.xp += XP_PER_ANSWER;
      events.push({ kind: "knowledge", text: `📜 Вярно! +1 знание · +${XP_PER_ANSWER} XP` });
      if (era === this.unlockedEra && this.unlockedEra < ERAS.length - 1 && this.knowledgeIn(era) >= KNOWLEDGE_TO_UNLOCK) {
        this.unlockedEra++;
        events.push({ kind: "era", text: `🔓 Отключи нова епоха: ${ERAS[this.unlockedEra].name} (${ERAS[this.unlockedEra].label})` });
      }
      events.push(...this.checkMount());
    } else {
      events.push({ kind: "knowledge", text: "✗ Грешен отговор — опитай в друг град" });
    }
    this.save();
    return events;
  }

  // ---------- Quests ----------

  acceptQuest(quest: Quest) {
    this.quest = quest;
    this.save();
  }

  cancelQuest() {
    this.quest = null;
    this.save();
  }

  // ---------- Hidden places ----------

  isDiscovered(place: HiddenPlace) {
    return this.discovered.has(place.id);
  }

  get discoveredCount() {
    return this.discovered.size;
  }

  /** Spotting a hidden place (from afar): it appears on the map and gives XP. */
  spotPlace(place: HiddenPlace): GameEvent[] {
    if (this.discovered.has(place.id)) return [];
    this.discovered.add(place.id);
    const xp = place.kind === "well" ? XP_PER_WELL : XP_PER_DISCOVERY;
    this.xp += xp;
    const events: GameEvent[] = [{ kind: "era", text: `👁 Забеляза: ${place.name} · +${xp} XP` }];
    events.push(...this.checkMount());
    this.save();
    return events;
  }

  /** Entering a hidden place: oasis/tribe refill every time, settlement/well give a one-time reward. */
  enterPlace(place: HiddenPlace): GameEvent[] {
    const events = this.spotPlace(place); // in case they entered without having spotted it first
    if (place.kind === "oasis" && this.water < REFILL_TO) {
      events.push({ kind: "quest", text: `💧 Напълни меховете с вода (+${Math.ceil(REFILL_TO - this.water)})` });
      this.water = REFILL_TO;
    }
    if (place.kind === "tribe" && this.food < REFILL_TO) {
      events.push({ kind: "quest", text: `🍞 Племето те нагости (+${Math.ceil(REFILL_TO - this.food)} храна)` });
      this.food = REFILL_TO;
    }
    if (!this.claimed.has(place.id)) {
      if (place.kind === "settlement") {
        this.claimed.add(place.id);
        this.gold += SETTLEMENT_GOLD;
        events.push({ kind: "quest", text: `🪙 Жителите на ${place.name} те даряват (+${SETTLEMENT_GOLD} 🪙)` });
      } else if (place.kind === "well") {
        this.claimed.add(place.id);
        this.water += WELL_WATER;
        events.push({ kind: "quest", text: `💧 Вода от кладенеца (+${WELL_WATER})` });
      }
    }
    this.save();
    return events;
  }

  /** Whether the one-time reward (settlement, well) has been collected. */
  isClaimed(place: HiddenPlace) {
    return this.claimed.has(place.id);
  }

  // ---------- Trade and supplies ----------

  /** Buys from the merchant. Returns an error text, or null on success. */
  buy(item: ShopItem): string | null {
    const { price } = SHOP[item];
    if (item === "gear" && this.gear) return "Вече имаш планинска екипировка.";
    if (this.gold < price) return `Нямаш достатъчно жълтици (трябват ${price} 🪙).`;
    this.gold -= price;
    if (item === "water") this.water += 1;
    else if (item === "food") this.food += 1;
    else this.gear = true;
    this.save();
    return null;
  }

  /** Km travelled on land (on foot or by animal): consumes food, and in the desert water too. */
  consume(km: number, inDesert: boolean) {
    const hadFood = this.food > 0;
    const hadWater = this.water > 0;
    this.food = Math.max(0, this.food - km / FOOD_KM);
    if (inDesert) this.water = Math.max(0, this.water - km / WATER_KM);
    this.saveSoon();
    const events: GameEvent[] = [];
    if (hadFood && this.food === 0) events.push({ kind: "quest", text: "🍞 Свърши храната — гладен си и си по-бавен. Купи от търговец." });
    if (hadWater && this.water === 0) events.push({ kind: "quest", text: "💧 Свърши водата — в пустинята си много по-бавен. Купи от търговец." });
    return events;
  }

  /** One day on the road (turn-based journey): 1 food, and 1 water on a desert day away from rivers. */
  consumeDay(inDesert: boolean) {
    const before = { food: this.food, water: this.water };
    this.food = Math.max(0, this.food - 1);
    if (inDesert) this.water = Math.max(0, this.water - 1);
    this.save();
    const events: GameEvent[] = [];
    if (before.food > 0 && this.food === 0) events.push({ kind: "quest", text: "🍞 Свърши храната — гладен си и вървиш по-бавно." });
    else if (before.food === 0) events.push({ kind: "quest", text: "🍞 Гладуваш — днес извървя по-малко." });
    if (inDesert && before.water > 0 && this.water === 0) events.push({ kind: "quest", text: "💧 Свърши водата — в пустинята това е опасно." });
    return events;
  }

  /** XP from a story event (may earn an animal). */
  addXp(xp: number): GameEvent[] {
    this.xp = Math.max(0, this.xp + xp);
    const events = this.checkMount();
    this.save();
    return events;
  }

  /** Speed multiplier from hunger and thirst. */
  supplyFactor(inDesert: boolean) {
    return (this.food > 0 ? 1 : HUNGRY_FACTOR) * (inDesert && this.water <= 0 ? THIRSTY_FACTOR : 1);
  }

  // ---------- HUD ----------

  /** What comes next for the animals. */
  get nextGoal() {
    if (this.mount === "foot") return `Следва 🐪 камила при ${CAMEL_XP} XP (${this.xp}/${CAMEL_XP})`;
    if (this.mount === "camel") {
      const m = Math.min(this.mesopotamia.size, HORSE_MESOPOTAMIA_CITIES);
      return `Следва 🐎 конче: градове в Месопотамия ${m}/${HORSE_MESOPOTAMIA_CITIES} · град от епохите около 1000 г. пр.н.е. ${this.horseEra ? "✓" : "✗"}`;
    }
    return "Имаш конче. Влак, автомобил и самолет идват с новите епохи.";
  }

  /** Fraction (0..1) of the way to the next animal — for the progress bar. */
  get goalProgress() {
    if (this.mount === "foot") return Math.min(1, this.xp / CAMEL_XP);
    if (this.mount === "camel") {
      return (Math.min(this.mesopotamia.size, HORSE_MESOPOTAMIA_CITIES) / HORSE_MESOPOTAMIA_CITIES) * 0.8 + (this.horseEra ? 0.2 : 0);
    }
    return 1;
  }

  reset() {
    this.xp = 0;
    this.mount = "foot";
    this.unlockedEra = 0;
    this.quest = null;
    this.visits.clear();
    this.eras.clear();
    this.mesopotamia.clear();
    this.horseEra = false;
    this.knowledge = {};
    this.answers = {};
    this.roads.clear();
    this.gold = START_GOLD;
    this.water = START_SUPPLIES;
    this.food = START_SUPPLIES;
    this.gear = false;
    this.discovered.clear();
    this.claimed.clear();
    this.save();
  }

  save() {
    const data: Saved = {
      xp: this.xp,
      visits: [...this.visits],
      eras: [...this.eras],
      mesopotamia: [...this.mesopotamia],
      horseEra: this.horseEra,
      mount: this.mount,
      unlockedEra: this.unlockedEra,
      knowledge: Object.fromEntries(Object.entries(this.knowledge).map(([k, v]) => [k, v])),
      answers: this.answers,
      quest: this.quest,
      roads: Object.fromEntries([...this.roads].map(([k, set]) => [k, [...set]])),
      gold: this.gold,
      water: this.water,
      food: this.food,
      gear: this.gear,
      discovered: [...this.discovered],
      claimed: [...this.claimed],
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // e.g. in private mode — the game continues without saving
    }
  }

  private load() {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Saved | null;
      if (!data) return;
      this.xp = data.xp ?? 0;
      this.visits = new Set(data.visits ?? []);
      this.eras = new Set(data.eras ?? []);
      this.mesopotamia = new Set(data.mesopotamia ?? []);
      this.horseEra = !!data.horseEra;
      this.mount = data.mount === "camel" || data.mount === "horse" ? data.mount : "foot";
      this.unlockedEra = Math.max(0, Math.min(ERAS.length - 1, data.unlockedEra ?? 0));
      this.knowledge = Object.fromEntries(Object.entries(data.knowledge ?? {}).map(([k, v]) => [Number(k), v]));
      this.answers = data.answers ?? {};
      const q = data.quest;
      this.quest = q && CITIES.some((c) => c.name === q.to) ? q : null;
      for (const [k, chunks] of Object.entries(data.roads ?? {})) this.roads.set(k, new Set(chunks));
      this.gold = data.gold ?? START_GOLD;
      this.water = data.water ?? START_SUPPLIES;
      this.food = data.food ?? START_SUPPLIES;
      this.gear = !!data.gear;
      this.discovered = new Set(data.discovered ?? []);
      this.claimed = new Set(data.claimed ?? []);
    } catch {
      // corrupted data — start from scratch
    }
  }
}
