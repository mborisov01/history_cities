// Прогрес в играта: XP за посетени градове и епохи, животно за езда и скорост.
// Пази се в localStorage, за да не се губи при презареждане.

import type { City } from "./cities";
import type { MountKind } from "./walker";

export const MOUNTS: Record<MountKind, { name: string; icon: string; baseKmS: number }> = {
  foot: { name: "Пеш", icon: "🚶", baseKmS: 40 },
  camel: { name: "Камила", icon: "🐪", baseKmS: 90 },
  horse: { name: "Конче", icon: "🐎", baseKmS: 180 },
};

export const XP_PER_CITY = 1; // нов град (в дадена епоха)
export const XP_PER_ERA = 2; // първи град в нова епоха
export const SPEED_PER_XP = 0.03; // всяка точка XP: +3% скорост
export const CAMEL_XP = 10;
export const HORSE_MESOPOTAMIA_CITIES = 5;
/** Епохите „около 1000 г. пр.н.е.“: 1600–1000 и 1000–500 г. пр.н.е. (индекси в ERAS). */
export const HORSE_ERAS = [2, 3];

/** Месопотамия: долините на Тигър и Ефрат (приблизително правоъгълник по ширина/дължина). */
export function isMesopotamia(city: City) {
  return city.lat >= 29 && city.lat <= 37.5 && city.lon >= 38.5 && city.lon <= 48.5;
}

export type GameEvent = { text: string; kind: "xp" | "era" | "mount" };

type Saved = { xp: number; visits: string[]; eras: number[]; mesopotamia: string[]; horseEra: boolean; mount: MountKind };

const STORAGE_KEY = "history-cities:progress";

export class Progress {
  xp = 0;
  mount: MountKind = "foot";
  private visits = new Set<string>(); // "град@епоха"
  private eras = new Set<number>();
  private mesopotamia = new Set<string>();
  private horseEra = false;

  constructor() {
    this.load();
  }

  get visitedCount() {
    return this.visits.size;
  }

  hasVisited(city: City, era: number) {
    return this.visits.has(`${city.name}@${era}`);
  }

  /** Посещение на град в дадена епоха. Връща събитията (XP, нова епоха, ново животно) за показване. */
  visit(city: City, era: number, eraName: string): GameEvent[] {
    const key = `${city.name}@${era}`;
    if (this.visits.has(key)) return [];
    const events: GameEvent[] = [];
    this.visits.add(key);
    this.xp += XP_PER_CITY;
    events.push({ kind: "xp", text: `+${XP_PER_CITY} XP · ${city.name}` });
    if (!this.eras.has(era)) {
      this.eras.add(era);
      this.xp += XP_PER_ERA;
      events.push({ kind: "era", text: `Нова епоха: ${eraName} · +${XP_PER_ERA} XP` });
    }
    if (isMesopotamia(city)) this.mesopotamia.add(city.name);
    if (HORSE_ERAS.includes(era)) this.horseEra = true;

    const before = this.mount;
    if (this.mount !== "horse" && this.mesopotamia.size >= HORSE_MESOPOTAMIA_CITIES && this.horseEra) this.mount = "horse";
    else if (this.mount === "foot" && this.xp >= CAMEL_XP) this.mount = "camel";
    if (this.mount !== before) {
      const m = MOUNTS[this.mount];
      events.push({ kind: "mount", text: `${m.icon} Вече яздиш ${m.name.toLowerCase()}! Скоростта расте.` });
    }
    this.save();
    return events;
  }

  /** Скорост в км/с: базовата на животното, увеличена с всяка точка XP. */
  get speedKmS() {
    return MOUNTS[this.mount].baseKmS * (1 + SPEED_PER_XP * this.xp);
  }

  /** Какво следва — за таблото. */
  get nextGoal() {
    if (this.mount === "foot") {
      return `Следва 🐪 камила при ${CAMEL_XP} XP (${this.xp}/${CAMEL_XP})`;
    }
    if (this.mount === "camel") {
      const m = Math.min(this.mesopotamia.size, HORSE_MESOPOTAMIA_CITIES);
      return `Следва 🐎 конче: градове в Месопотамия ${m}/${HORSE_MESOPOTAMIA_CITIES} · град от епохите около 1000 г. пр.н.е. ${this.horseEra ? "✓" : "✗"}`;
    }
    return "Още животни — скоро";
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
    this.visits.clear();
    this.eras.clear();
    this.mesopotamia.clear();
    this.horseEra = false;
    this.save();
  }

  private save() {
    const data: Saved = {
      xp: this.xp,
      visits: [...this.visits],
      eras: [...this.eras],
      mesopotamia: [...this.mesopotamia],
      horseEra: this.horseEra,
      mount: this.mount,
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
      this.mount = data.mount && data.mount in MOUNTS ? data.mount : "foot";
    } catch {
      // повредени данни — започваме отначало
    }
  }
}
