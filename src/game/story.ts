// The story state of the travel events: the day counter, story flags, seen events and the travel journal.
// Saved in localStorage separately from Progress.

import { JOURNEY_EVENTS, type Choice, type JourneyEvent, type Region } from "../data/events";
import type { TransportKind } from "./progress";

/** Km of travel that make one "day on the road" (the day counter, and a chance of an event). */
export const DAY_KM: Record<TransportKind, number> = {
  foot: 30,
  camel: 45,
  horse: 60,
  train: 400,
  car: 500,
  plane: 4000,
  boat: 60,
  galley: 90,
  caravel: 150,
  steamship: 350,
};

/** Rough latitude/longitude boxes for the event regions. */
const REGIONS: Record<Region, (lat: number, lon: number) => boolean> = {
  sumer: (lat, lon) => lat >= 29.5 && lat <= 33.8 && lon >= 43.5 && lon <= 48.8,
  egypt: (lat, lon) => lat >= 22 && lat <= 31.7 && lon >= 28.5 && lon <= 33.8,
  levant: (lat, lon) => lat >= 30 && lat <= 37 && lon >= 33.8 && lon <= 38.5,
  steppe: (lat, lon) => lat >= 28 && lat <= 37.5 && lon >= 38 && lon <= 44,
};

/** Where the traveller is at the end of a day — what the events are filtered by. */
export type EventContext = {
  era: number;
  lat: number;
  lon: number;
  desert: boolean;
  river: boolean;
  mount: string;
  gold: number;
  food: number;
  water: number;
};

export type JournalEntry = { day: number; text: string };

/** Chance of an event at the end of a travel day. */
export const EVENT_CHANCE = 0.45;

type Saved = { day: number; flags: string[]; seen: string[]; journal: JournalEntry[]; lastDay?: Record<string, number> };
const STORAGE_KEY = "history-cities:story";

export class Story {
  day = 1;
  journal: JournalEntry[] = [];
  private flags = new Set<string>();
  private seen = new Set<string>();
  /** The day each event last happened (for the cooldown of repeating events). */
  private lastDay: Record<string, number> = {};

  constructor() {
    this.load();
  }

  hasFlag(flag: string) {
    return this.flags.has(flag);
  }

  setFlag(flag: string) {
    this.flags.add(flag);
    this.save();
  }

  /** Whether a choice can be taken now; returns the reason if not. */
  blocked(choice: Choice, ctx: EventContext): string | null {
    const n = choice.need;
    if (!n) return null;
    if (n.gold && ctx.gold < n.gold) return `трябват ${n.gold} 🪙`;
    if (n.food && ctx.food < n.food) return "нямаш храна";
    if (n.water && ctx.water < n.water) return "нямаш вода";
    if (n.flag && !this.flags.has(n.flag)) return "не знаеш как";
    if (n.mount && ctx.mount !== n.mount) return n.mount === "camel" ? "нужна е камила" : "нужен е кон";
    return null;
  }

  private fits(ev: JourneyEvent, ctx: EventContext) {
    const w = ev.when;
    if (!ev.repeat && this.seen.has(ev.id)) return false;
    if (ev.cooldown && this.lastDay[ev.id] !== undefined && this.day - this.lastDay[ev.id] < ev.cooldown) return false;
    if (w.eras && !w.eras.includes(ctx.era)) return false;
    if (w.regions && !w.regions.some((r) => REGIONS[r](ctx.lat, ctx.lon))) return false;
    if (w.terrain === "desert" && !ctx.desert) return false;
    if (w.terrain === "green" && ctx.desert) return false;
    if (w.river !== undefined && w.river !== ctx.river) return false;
    if (w.flag && !this.flags.has(w.flag)) return false;
    if (w.notFlag && this.flags.has(w.notFlag)) return false;
    if (w.minDay && this.day < w.minDay) return false;
    // at least one choice must be possible
    return ev.choices.some((c) => !this.blocked(c, ctx));
  }

  /** Maybe an event for the end of the day (weighted random among the fitting ones), or null. */
  pickEvent(ctx: EventContext, rand = Math.random): JourneyEvent | null {
    if (rand() > EVENT_CHANCE) return null;
    const fitting = JOURNEY_EVENTS.filter((ev) => this.fits(ev, ctx));
    const total = fitting.reduce((s, ev) => s + (ev.weight ?? 1), 0);
    let r = rand() * total;
    for (const ev of fitting) {
      r -= ev.weight ?? 1;
      if (r <= 0) return ev;
    }
    return null;
  }

  markSeen(ev: JourneyEvent) {
    this.seen.add(ev.id);
    this.lastDay[ev.id] = this.day;
    this.save();
  }

  write(text: string) {
    this.journal.push({ day: this.day, text });
    this.save();
  }

  reset() {
    this.day = 1;
    this.journal = [];
    this.flags.clear();
    this.seen.clear();
    this.lastDay = {};
    this.save();
  }

  save() {
    const data: Saved = { day: this.day, flags: [...this.flags], seen: [...this.seen], journal: this.journal, lastDay: this.lastDay };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // private mode — the game continues without saving
    }
  }

  private load() {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Saved | null;
      if (!data) return;
      this.day = Math.max(1, data.day ?? 1);
      this.flags = new Set(data.flags ?? []);
      this.seen = new Set(data.seen ?? []);
      this.lastDay = data.lastDay ?? {};
      this.journal = Array.isArray(data.journal) ? data.journal : [];
    } catch {
      // corrupted — start over
    }
  }
}
