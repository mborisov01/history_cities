// Прогрес в играта: XP, животни, знание (отключва епохите), задачи за доставка и транспорт.
// Пази се в localStorage, за да не се губи при презареждане.

import { CITIES, ERAS, type City } from "./cities";
import type { TerrainKind } from "./terrain";
import type { VisitedRoads } from "./roads";

// ---------- Транспорт ----------

export type LandKind = "foot" | "camel" | "horse" | "train" | "car" | "plane";
/** По вода се пътува само с кораб — качваш се и слизаш на пристанище. */
export type SeaKind = "boat" | "galley" | "caravel" | "steamship";
export type TransportKind = LandKind | SeaKind;
/** Животните се печелят в играта; машините идват с епохата. */
export type AnimalKind = "foot" | "camel" | "horse";

export const TRANSPORT: Record<TransportKind, { name: string; icon: string; baseKmS: number }> = {
  foot: { name: "Пеш", icon: "🚶", baseKmS: 40 },
  camel: { name: "Камила", icon: "🐪", baseKmS: 90 },
  horse: { name: "Конче", icon: "🐎", baseKmS: 180 },
  train: { name: "Влак", icon: "🚂", baseKmS: 300 },
  car: { name: "Автомобил", icon: "🚗", baseKmS: 360 },
  plane: { name: "Самолет", icon: "✈️", baseKmS: 700 },
  boat: { name: "Лодка", icon: "🛶", baseKmS: 60 },
  galley: { name: "Галера", icon: "🚣", baseKmS: 90 },
  caravel: { name: "Каравела", icon: "⛵", baseKmS: 170 },
  steamship: { name: "Параход", icon: "🚢", baseKmS: 280 },
};

/** От коя епоха (индекс в ERAS) е достъпно превозното средство. */
const LAND_FROM_ERA: [LandKind, number][] = [
  ["plane", 11], // 1950–2000
  ["car", 10], // 1900–1950
  ["train", 9], // 1800–1900
];
const SEA_FROM_ERA: [SeaKind, number][] = [
  ["steamship", 9], // 1800–1900
  ["caravel", 8], // 1500–1800
  ["galley", 3], // 1000–500 г. пр.н.е. — финикийските кораби
]; // преди това — платноходна лодка

/** Как теренът влияе на скоростта (множител) за всяко средство по суша. */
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

// ---------- Правила ----------

export const XP_PER_CITY = 1; // нов град (в дадена епоха)
export const XP_PER_ERA = 2; // първи град в нова епоха
export const XP_PER_ANSWER = 1; // верен отговор на въпрос
export const SPEED_PER_XP = 0.03; // всяка точка XP: +3% скорост…
export const MAX_XP_BONUS = 3; // …до ×3
export const CAMEL_XP = 10;
export const HORSE_MESOPOTAMIA_CITIES = 5;
/** Епохите „около 1000 г. пр.н.е.“: 1600–1000 и 1000–500 г. пр.н.е. (индекси в ERAS). */
export const HORSE_ERAS = [2, 3];
/** Колко верни отговора в най-новата отключена епоха отключват следващата. */
export const KNOWLEDGE_TO_UNLOCK = 4;

// ---------- Жълтици, запаси, търговци ----------

export const GOLD_PER_QUEST = 10;
export const START_GOLD = 100;
export const START_SUPPLIES = 5;
/** Изразходване: храна — по суша; вода — само в пустинята (км на единица). */
export const FOOD_KM = 300;
export const WATER_KM = 150;
/** Без храна/вода си по-бавен. */
export const HUNGRY_FACTOR = 0.5;
export const THIRSTY_FACTOR = 0.4;

export type ShopItem = "water" | "food" | "gear";
export const SHOP: Record<ShopItem, { name: string; icon: string; price: number; note: string }> = {
  water: { name: "Вода", icon: "💧", price: 2, note: `1 на ${WATER_KM} км в пустинята` },
  food: { name: "Храна", icon: "🍞", price: 3, note: `1 на ${FOOD_KM} км по суша` },
  gear: { name: "Планинска екипировка", icon: "🧗", price: 25, note: "за постоянно — минаваш през планините" },
};

/** Търговци има в по-големите градове: тези от списъка и градовете от поне 3 епохи. */
const MERCHANT_CITIES = new Set([
  "Урук", "Ур", "Мемфис", "Мохенджо-Даро", "Суза", // ранна бронзова
  "Вавилон", "Библос", "Кносос", "Троя", "Мари", // средна бронзова
  "Хатуса", "Микена", "Угарит", "Тир", "Ниневия", "Анянг", // късна бронзова
]);
export const hasMerchant = (city: City) => MERCHANT_CITIES.has(city.name) || city.eras.length >= 3;

/** Животни и пеш харчат запаси; корабите и машините — не. */
export const usesSupplies = (kind: TransportKind) => kind === "foot" || kind === "camel" || kind === "horse";

/** Месопотамия: долините на Тигър и Ефрат (приблизително правоъгълник по ширина/дължина). */
export function isMesopotamia(city: City) {
  return city.lat >= 29 && city.lat <= 37.5 && city.lon >= 38.5 && city.lon <= 48.5;
}

export type GameEvent = { text: string; kind: "xp" | "era" | "mount" | "quest" | "knowledge" };

export type Quest = {
  item: string;
  from: string; // име на град
  to: string; // име на град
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
};

const STORAGE_KEY = "history-cities:progress";
const key = (city: City, era: number) => `${city.name}@${era}`;

export class Progress {
  xp = 0;
  /** Спечеленото животно (пеш / камила / конче). */
  mount: AnimalKind = "foot";
  /** Най-новата отключена епоха (индекс в ERAS). */
  unlockedEra = 0;
  quest: Quest | null = null;
  gold = START_GOLD;
  /** Запаси (дробни — харчат се постепенно; показват се закръглени нагоре). */
  water = START_SUPPLIES;
  food = START_SUPPLIES;
  /** Планинска екипировка. */
  gear = false;
  private visits = new Set<string>(); // "град@епоха"
  private eras = new Set<number>();
  private mesopotamia = new Set<string>();
  private horseEra = false;
  private knowledge: Record<number, number> = {};
  private answers: Record<string, boolean> = {}; // "град@епоха" → верен ли е отговорът

  constructor() {
    this.load();
  }

  get visitedCount() {
    return this.visits.size;
  }

  hasVisited(city: City, era: number) {
    return this.visits.has(key(city, era));
  }

  // ---------- Транспорт ----------

  /** Средство по суша в дадена епоха: машините идват с епохата, иначе — спечеленото животно. */
  landKind(era: number): LandKind {
    for (const [kind, from] of LAND_FROM_ERA) if (era >= from) return kind;
    return this.mount;
  }

  /** Кораб в дадена епоха (най-рано — платноходна лодка). */
  seaKind(era: number): SeaKind {
    for (const [kind, from] of SEA_FROM_ERA) if (era >= from) return kind;
    return "boat";
  }

  /** С какво се движи в момента: самолетът лети и над водата. */
  transport(era: number, inWater: boolean): TransportKind {
    const land = this.landKind(era);
    if (land === "plane" || !inWater) return land;
    return this.seaKind(era);
  }

  get xpFactor() {
    return Math.min(MAX_XP_BONUS, 1 + SPEED_PER_XP * this.xp);
  }

  /** Множител на терена (само по суша). */
  terrainFactor(kind: TransportKind, terrain: TerrainKind) {
    return (TERRAIN_SPEED as Record<string, Partial<Record<TerrainKind, number>>>)[kind]?.[terrain] ?? 1;
  }

  /**
   * Скорост в км/с: базовата на средството × XP × терен.
   * По път теренът не пречи — важи множителят на пътя (по пътя е най-бързо).
   */
  speedKmS(kind: TransportKind, terrain: TerrainKind | null, roadFactor = 0) {
    const ground = terrain ? this.terrainFactor(kind, terrain) : 1;
    return TRANSPORT[kind].baseKmS * this.xpFactor * Math.max(ground, roadFactor);
  }

  // ---------- Изминати пътища ----------

  /** Отсечките от пътищата, по които е минато (споделя се с RoadLayer). */
  readonly roads: VisitedRoads = new Map();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  /** Запазва малко по-късно (отсечките се сменят често при бързо движение). */
  saveSoon() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 1500);
  }

  // ---------- Посещения ----------

  /** Посещение на град в дадена епоха. Връща събитията за показване. */
  visit(city: City, era: number): GameEvent[] {
    const events: GameEvent[] = [];
    // доставка на задача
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

  // ---------- Знание (въпроси) ----------

  /** undefined = още не е отговорено; true/false = верен/грешен отговор. */
  answerOf(city: City, era: number) {
    return this.answers[key(city, era)];
  }

  knowledgeIn(era: number) {
    return this.knowledge[era] ?? 0;
  }

  /** Отговор на въпроса в града. Верният дава знание (и XP); знанието отключва епохите. */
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

  // ---------- Задачи ----------

  acceptQuest(quest: Quest) {
    this.quest = quest;
    this.save();
  }

  cancelQuest() {
    this.quest = null;
    this.save();
  }

  // ---------- Търговия и запаси ----------

  /** Купува от търговеца. Връща текст за грешка или null при успех. */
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

  /** Изминати км по суша (с животно или пеш): харчи храна, а в пустинята — и вода. */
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

  /** Множител на скоростта от глад и жажда. */
  supplyFactor(inDesert: boolean) {
    return (this.food > 0 ? 1 : HUNGRY_FACTOR) * (inDesert && this.water <= 0 ? THIRSTY_FACTOR : 1);
  }

  // ---------- Табло ----------

  /** Какво следва при животните. */
  get nextGoal() {
    if (this.mount === "foot") return `Следва 🐪 камила при ${CAMEL_XP} XP (${this.xp}/${CAMEL_XP})`;
    if (this.mount === "camel") {
      const m = Math.min(this.mesopotamia.size, HORSE_MESOPOTAMIA_CITIES);
      return `Следва 🐎 конче: градове в Месопотамия ${m}/${HORSE_MESOPOTAMIA_CITIES} · град от епохите около 1000 г. пр.н.е. ${this.horseEra ? "✓" : "✗"}`;
    }
    return "Имаш конче. Влак, автомобил и самолет идват с новите епохи.";
  }

  /** Част (0..1) от пътя до следващото животно — за лентата. */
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
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // напр. в частен режим — играта продължава без запазване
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
    } catch {
      // повредени данни — започваме отначало
    }
  }
}
