// Extracts the rivers of Mesopotamia and Egypt from Natural Earth (1:10m) into public/map/rivers.json:
//   [{ name, width, lines: [[[lat, lon], ...], ...] }]
// The lines are simplified (Douglas–Peucker, ~0.5 km) to keep the file small.
//
// Run: npm run map-data (together with the other map data) or node scripts/build-rivers.mjs

import fs from "node:fs";
import path from "node:path";

const RAW = "data/raw";
const FILE = "ne_10m_rivers_lake_centerlines";
const URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/${FILE}.geojson`;
const BOX = { latMin: 20, latMax: 40, lonMin: 24, lonMax: 52 };

/** Natural Earth name → [display name, width in km]. */
const RIVERS = {
  Nile: ["Нил", 1.6],
  "Rosetta Branch": ["Нил (ръкав Розета)", 1.0],
  "Damietta Branch": ["Нил (ръкав Дамиета)", 1.0],
  Euphrates: ["Ефрат", 1.2],
  "Al Furat": ["Ефрат", 1.2],
  Firat: ["Ефрат", 1.2],
  Tigris: ["Тигър", 1.2],
  Dicle: ["Тигър", 1.2],
  "Shatt al Arab": ["Шат ал-Араб", 1.4],
  Karkheh: ["Керхе", 0.7],
  "Gharraf Canal": ["Гараф", 0.6],
  "Shatt al Hillah": ["Шат ал-Хила", 0.6],
  "Hindiyah Channel": ["Хиндия", 0.5],
  Jordan: ["Йордан", 0.5],
};

fs.mkdirSync(RAW, { recursive: true });
const file = path.join(RAW, `${FILE}.geojson`);
if (!fs.existsSync(file)) {
  process.stdout.write(`  downloading ${FILE}… `);
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  console.log("ok");
}
const data = JSON.parse(fs.readFileSync(file, "utf8"));

const inBox = ([lon, lat]) => lat >= BOX.latMin && lat <= BOX.latMax && lon >= BOX.lonMin && lon <= BOX.lonMax;

/** Douglas–Peucker simplification in degrees. */
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  let maxD = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1e-9;
    const d = Math.abs(dy * x - dx * y + b[0] * a[1] - b[1] * a[0]) / len;
    if (d > maxD) {
      maxD = d;
      index = i;
    }
  }
  if (maxD <= tolerance) return [a, b];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}

const out = new Map();
for (const f of data.features) {
  const def = RIVERS[f.properties.name];
  if (!def || !f.geometry) continue;
  const [name, width] = def;
  const lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const line of lines) {
    // keep only the parts inside the region
    let part = [];
    const flush = () => {
      if (part.length > 1) {
        if (!out.has(name)) out.set(name, { name, width, lines: [] });
        out.get(name).lines.push(simplify(part, 0.005).map(([lon, lat]) => [+lat.toFixed(4), +lon.toFixed(4)]));
      }
      part = [];
    };
    for (const c of line) {
      if (inBox(c)) part.push(c);
      else flush();
    }
    flush();
  }
}

const result = [...out.values()];
fs.mkdirSync("public/map", { recursive: true });
fs.writeFileSync("public/map/rivers.json", JSON.stringify(result));
const points = result.reduce((n, r) => n + r.lines.reduce((m, l) => m + l.length, 0), 0);
console.log(`  public/map/rivers.json: ${result.length} rivers, ${points} points, ${(fs.statSync("public/map/rivers.json").size / 1024).toFixed(0)} KB`);
