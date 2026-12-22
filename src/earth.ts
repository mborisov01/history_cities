// Маска на сушата: по географска ширина/дължина казва дали точката е в Европа, Северна Америка, друга суша или океан.
// Данни: Natural Earth 1:50m (пакет world-atlas). Държавите се рисуват веднъж върху
// equirectangular (lon/lat) растер и после само се чете пиксел — много по-бързо от точка-в-полигон.

import { geoEquirectangular, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { Feature, Geometry } from "geojson";
import world from "world-atlas/countries-50m.json";

export const OCEAN = 0;
export const EUROPE = 1;
export const NORTH_AMERICA = 2;
export const OTHER_LAND = 3;

/** Ограничение по lon/lat — за държави, от които взимаме само част (напр. Русия до Урал). */
type Box = { lonMin: number; lonMax: number; latMin: number; latMax: number };
const ANY: Box = { lonMin: -180, lonMax: 180, latMin: -90, latMax: 90 };

// Европа: без задморските територии (Фр. Гвиана, Канарски о-ви, Мадейра…) → само над 34° с.ш.
const EUROPE_BOX: Box = { lonMin: -32, lonMax: 180, latMin: 34, latMax: 90 };

const EUROPE_COUNTRIES: Record<string, Box> = {
  Albania: EUROPE_BOX,
  Andorra: EUROPE_BOX,
  Austria: EUROPE_BOX,
  Belarus: EUROPE_BOX,
  Belgium: EUROPE_BOX,
  "Bosnia and Herz.": EUROPE_BOX,
  Bulgaria: EUROPE_BOX,
  Croatia: EUROPE_BOX,
  Czechia: EUROPE_BOX,
  Denmark: EUROPE_BOX,
  Estonia: EUROPE_BOX,
  "Faeroe Is.": EUROPE_BOX,
  Finland: EUROPE_BOX,
  France: EUROPE_BOX,
  Germany: EUROPE_BOX,
  Greece: EUROPE_BOX,
  Guernsey: EUROPE_BOX,
  Hungary: EUROPE_BOX,
  Iceland: EUROPE_BOX,
  Ireland: EUROPE_BOX,
  "Isle of Man": EUROPE_BOX,
  Italy: EUROPE_BOX,
  Jersey: EUROPE_BOX,
  Kosovo: EUROPE_BOX,
  Latvia: EUROPE_BOX,
  Liechtenstein: EUROPE_BOX,
  Lithuania: EUROPE_BOX,
  Luxembourg: EUROPE_BOX,
  Macedonia: EUROPE_BOX,
  Malta: EUROPE_BOX,
  Moldova: EUROPE_BOX,
  Monaco: EUROPE_BOX,
  Montenegro: EUROPE_BOX,
  Netherlands: EUROPE_BOX,
  Norway: EUROPE_BOX,
  Poland: EUROPE_BOX,
  Portugal: EUROPE_BOX,
  Romania: EUROPE_BOX,
  "San Marino": EUROPE_BOX,
  Serbia: EUROPE_BOX,
  Slovakia: EUROPE_BOX,
  Slovenia: EUROPE_BOX,
  Spain: EUROPE_BOX,
  Sweden: EUROPE_BOX,
  Switzerland: EUROPE_BOX,
  Ukraine: EUROPE_BOX,
  "United Kingdom": EUROPE_BOX,
  Vatican: EUROPE_BOX,
  Åland: EUROPE_BOX,
  // Само европейските части: Русия до Урал (~60° и.д.), Турция — Източна Тракия (западно от Босфора).
  Russia: { lonMin: 0, lonMax: 60, latMin: 41, latMax: 90 },
  Turkey: { lonMin: 25, lonMax: 29.1, latMin: 40.3, latMax: 43 },
};

const NORTH_AMERICA_COUNTRIES: Record<string, Box> = Object.fromEntries(
  [
    "Anguilla",
    "Antigua and Barb.",
    "Aruba",
    "Bahamas",
    "Barbados",
    "Belize",
    "Bermuda",
    "British Virgin Is.",
    "Canada",
    "Cayman Is.",
    "Costa Rica",
    "Cuba",
    "Curaçao",
    "Dominica",
    "Dominican Rep.",
    "El Salvador",
    "Greenland",
    "Grenada",
    "Guatemala",
    "Haiti",
    "Honduras",
    "Jamaica",
    "Mexico",
    "Montserrat",
    "Nicaragua",
    "Panama",
    "Puerto Rico",
    "Saint Lucia",
    "Sint Maarten",
    "St-Barthélemy",
    "St-Martin",
    "St. Kitts and Nevis",
    "St. Pierre and Miquelon",
    "St. Vin. and Gren.",
    "Trinidad and Tobago",
    "Turks and Caicos Is.",
    "U.S. Virgin Is.",
    "United States of America",
  ].map((name) => [name, ANY]),
);

const W = 4096; // ~11 пиксела на градус
const H = 2048;

export type ContinentMask = {
  /** Какво има в точката (OCEAN / EUROPE / NORTH_AMERICA / OTHER_LAND). */
  at(latDeg: number, lonDeg: number): number;
  /** Прозрачна equirectangular картинка: Европа и Северна Америка в цвят, останалото прозрачно. */
  overlay(): HTMLCanvasElement;
  /** Имена от списъците, които липсват в данните (за проверка). */
  missing: string[];
};

export function buildContinentMask(): ContinentMask {
  const topo = world as unknown as Topology<{
    countries: GeometryCollection<{ name: string }>;
    land: GeometryCollection;
  }>;
  const countries = feature(topo, topo.objects.countries).features as Feature<Geometry, { name: string }>[];

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const projection = geoEquirectangular()
    .scale(W / (2 * Math.PI))
    .translate([W / 2, H / 2]);
  const path = geoPath(projection, ctx);

  const x = (lon: number) => ((lon + 180) / 360) * W;
  const y = (lat: number) => ((90 - lat) / 180) * H;

  // Цялата суша → син канал (после Европа и Северна Америка се рисуват отгоре).
  ctx.beginPath();
  path(feature(topo, topo.objects.land as GeometryCollection));
  ctx.fillStyle = "#0000ff";
  ctx.fill();

  // Европа → червен канал, Северна Америка → зелен канал.
  const groups: [Record<string, Box>, string][] = [
    [EUROPE_COUNTRIES, "#ff0000"],
    [NORTH_AMERICA_COUNTRIES, "#00ff00"],
  ];
  const found = new Set<string>();
  for (const [list, color] of groups) {
    for (const c of countries) {
      const box = list[c.properties.name];
      if (!box) continue;
      found.add(c.properties.name);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x(box.lonMin), y(box.latMax), x(box.lonMax) - x(box.lonMin), y(box.latMin) - y(box.latMax));
      ctx.clip();
      ctx.beginPath();
      path(c);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }
  }

  const pixels = ctx.getImageData(0, 0, W, H).data;
  const missing = [...Object.keys(EUROPE_COUNTRIES), ...Object.keys(NORTH_AMERICA_COUNTRIES)].filter(
    (name) => !found.has(name),
  );

  return {
    missing,
    at(latDeg, lonDeg) {
      const px = Math.min(W - 1, Math.max(0, Math.floor(x(lonDeg))));
      const py = Math.min(H - 1, Math.max(0, Math.floor(y(latDeg))));
      const o = (py * W + px) * 4;
      if (pixels[o] > 127) return EUROPE;
      if (pixels[o + 1] > 127) return NORTH_AMERICA;
      if (pixels[o + 2] > 127) return OTHER_LAND;
      return OCEAN;
    },
    overlay() {
      const out = document.createElement("canvas");
      out.width = W;
      out.height = H;
      const octx = out.getContext("2d")!;
      const img = octx.createImageData(W, H);
      const d = img.data;
      for (let o = 0; o < d.length; o += 4) {
        const color = pixels[o] > 127 ? [76, 175, 80] : pixels[o + 1] > 127 ? [224, 160, 48] : null;
        if (!color) continue;
        d[o] = color[0];
        d[o + 1] = color[1];
        d[o + 2] = color[2];
        d[o + 3] = 255;
      }
      octx.putImageData(img, 0, 0);
      return out;
    },
  };
}
