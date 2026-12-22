// Delivery quests and knowledge questions — generated from the city data.

import * as THREE from "three";
import { CITIES, type City } from "../data/cities";
import { latLonToVec } from "../world/geo";
import type { Quest } from "./progress";

const EARTH_RADIUS_KM = 6371;

/** Pseudo-random numbers from a string — the same city/era gives the same question. */
function seeded(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rnd: () => number) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function distanceKm(a: City, b: City) {
  return latLonToVec(a.lat, a.lon).angleTo(latLonToVec(b.lat, b.lon)) * EARTH_RADIUS_KM;
}

const citiesIn = (era: number) => CITIES.filter((c) => c.eras.includes(era));

// ---------- Quests ----------

/** Goods by era (indices into ERAS). */
const GOODS: [number, string[]][] = [
  [2, ["клинописни плочки", "бронзови сечива", "ечемик", "калай", "лапис лазули", "кедрово дърво", "тамян", "медни слитъци"]],
  [5, ["зехтин", "вино", "папирус", "пурпурна боя", "сребърни монети", "коприна", "тамян", "мраморна статуя"]],
  [7, ["ръкописи", "коприна", "подправки", "сол", "злато", "книги", "икони", "керамика"]],
  [8, ["подправки", "порцелан", "чай", "захар", "кафе", "карти и глобуси", "сребро", "тютюн"]],
  [11, ["писма", "вестници", "машинни части", "кафе", "лекарства", "фотоапарат", "телеграми", "радиоапарат"]],
];

/**
 * A quest from city `from`: goods to another city of the same era.
 * The target is at a reasonable distance — based on speed (~1 minute of travel), at least 150 km.
 */
export function makeQuest(from: City, era: number, speedKmS: number): Quest | null {
  const others = citiesIn(era).filter((c) => c !== from);
  if (!others.length) return null;
  const maxKm = THREE.MathUtils.clamp(speedKmS * 60, 400, 5000);
  const withDist = others.map((c) => ({ c, d: distanceKm(from, c) }));
  let candidates = withDist.filter((x) => x.d >= 150 && x.d <= maxKm);
  if (!candidates.length) candidates = withDist.sort((a, b) => a.d - b.d).slice(0, 3);
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  const goods = (GOODS.find(([upTo]) => era <= upTo) ?? GOODS[GOODS.length - 1])[1];
  const item = goods[Math.floor(Math.random() * goods.length)];
  const reward = Math.min(15, 3 + Math.round(pick.d / 250));
  return { item, from: from.name, to: pick.c.name, era, distanceKm: Math.round(pick.d), reward };
}

// ---------- Questions ----------

export type Quiz = { question: string; quote?: string; options: string[]; correct: number };

/**
 * A question about a city in a given era, with 4 answers (the wrong ones from other cities of the same era).
 * The answer is in the city's description — the question checks whether you read it.
 */
export function makeQuiz(city: City, era: number): Quiz {
  const rnd = seeded(`${city.name}@${era}`);
  let pool = citiesIn(era).filter((c) => c !== city);
  if (pool.length < 3) pool = CITIES.filter((c) => c !== city);
  const others = shuffle(pool, rnd).slice(0, 3);

  // Question type: about significance (if it doesn't give away the name), location or period.
  const kinds: ("significance" | "place" | "period")[] = ["place", "period"];
  if (!city.significance.includes(city.name.slice(0, 5))) kinds.push("significance");
  const kind = kinds[Math.floor(rnd() * kinds.length)];

  let question: string;
  let quote: string | undefined;
  let right: string;
  let wrong: string[];
  if (kind === "significance") {
    question = "За кой град се отнася това?";
    quote = city.significance;
    right = city.name;
    wrong = others.map((c) => c.name);
  } else if (kind === "place") {
    question = `Къде се намира ${city.name}?`;
    right = city.place;
    wrong = others.map((c) => c.place);
  } else {
    question = `Кой е периодът на ${city.name}?`;
    right = city.period;
    wrong = others.map((c) => c.period);
  }
  const options = shuffle([right, ...wrong.filter((w) => w !== right)], rnd);
  return { question, quote, options, correct: options.indexOf(right) };
}
