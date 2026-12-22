// Подготвя данните за собственото оцветяване на Земята (виж src/earthMaterial.ts).
// Шейдърът рисува картата сам; тук само се изчисляват гладки полета, от които той чете:
//
//   public/map/coast.png   8192×4096, сиво: знаково разстояние до брега (128 = брегът, >128 суша, <128 вода)
//   public/map/terrain.png 4096×2048, RGB: R = височина (25 м/ед.), G = дълбочина (√ скала до 11 000 м), B = лед
//   public/map/cover.png   4096×2048, RGB: R = гора, G = пустиня, B = (не се ползва)
//
// Източници (обществено достояние):
//   Natural Earth — суша, езера, ледници, шелфови ледове, батиметрия (изтеглят се в data/raw/)
//   NASA Blue Marble и релеф — от пакета three-globe (за класификация на гори/пустини и височини)
//
// Пускане: npm run map-data

import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import jpeg from "jpeg-js";

const RAW = "data/raw";
const OUT = "public/map";
const NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/";
const IMG = "node_modules/three-globe/example/img/";

fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

// ---------- Изтегляне (с кеш) ----------

async function geojson(name) {
  const file = path.join(RAW, `${name}.geojson`);
  if (!fs.existsSync(file)) {
    process.stdout.write(`  изтегляне ${name}… `);
    const res = await fetch(NE + `${name}.geojson`);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    console.log("ok");
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// ---------- Растеризация на полигони (lon/lat → equirectangular), правило even-odd ----------

function rasterize(collections, W, H) {
  const rows = Array.from({ length: H }, () => []);
  const addRing = (ring) => {
    for (let k = 0; k < ring.length - 1; k++) {
      const x1 = ((ring[k][0] + 180) / 360) * W;
      const y1 = ((90 - ring[k][1]) / 180) * H;
      const x2 = ((ring[k + 1][0] + 180) / 360) * W;
      const y2 = ((90 - ring[k + 1][1]) / 180) * H;
      if (y1 === y2) continue;
      const top = Math.min(y1, y2);
      const bottom = Math.max(y1, y2);
      // редове, чийто център (y + 0.5) е в [top, bottom)
      for (let y = Math.max(0, Math.ceil(top - 0.5)); y < H && y + 0.5 < bottom; y++) {
        const yc = y + 0.5;
        rows[y].push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
  };
  for (const fc of collections) {
    for (const f of fc.features) {
      const g = f.geometry;
      if (!g) continue;
      const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      for (const poly of polys) for (const ring of poly) addRing(ring);
    }
  }
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const xs = rows[y].sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5));
      const to = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = from; x <= to; x++) mask[y * W + x] ^= 1;
    }
  }
  return mask;
}

// ---------- Точна евклидова трансформация на разстоянието (Felzenszwalb) ----------

function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s;
    do {
      const p = v[k];
      s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
    } while (s <= z[k] && --k >= 0);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

/** Разстояние (в пиксели) от всеки пиксел до най-близкия пиксел с mask == target. */
function distanceTo(mask, target, W, H) {
  const INF = 1e20;
  const grid = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) grid[i] = mask[i] === target ? 0 : INF;
  const n = Math.max(W, H);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) f[y] = grid[y * W + x];
    edt1d(f, H, d, v, z);
    for (let y = 0; y < H; y++) grid[y * W + x] = d[y];
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) f[x] = grid[y * W + x];
    edt1d(f, W, d, v, z);
    for (let x = 0; x < W; x++) grid[y * W + x] = Math.sqrt(d[x]);
  }
  return grid;
}

// ---------- Помощни ----------

/** Размазване (box blur, няколко прохода ≈ гаус); по дължина е циклично. */
function blur(src, W, H, radius, passes = 2) {
  let a = Float32Array.from(src);
  const b = new Float32Array(W * H);
  const n = 2 * radius + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < H; y++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) s += a[y * W + ((k + W) % W)];
      for (let x = 0; x < W; x++) {
        b[y * W + x] = s / n;
        s += a[y * W + ((x + radius + 1) % W)] - a[y * W + ((x - radius + W) % W)];
      }
    }
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) s += b[Math.max(0, Math.min(H - 1, k)) * W + x];
      for (let y = 0; y < H; y++) {
        a[y * W + x] = s / n;
        s += b[Math.min(H - 1, y + radius + 1) * W + x] - b[Math.max(0, y - radius) * W + x];
      }
    }
  }
  return a;
}

/** Билинейно четене на картинка (канал 0) в координати на изход W×H. */
function sampler(img, W, H, channel = 0) {
  return (x, y) => {
    const fx = ((x + 0.5) / W) * img.width - 0.5;
    const fy = Math.max(0, Math.min(img.height - 1.001, ((y + 0.5) / H) * img.height - 0.5));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const xa = (x0 + img.width) % img.width;
    const xb = (x0 + 1) % img.width;
    const v = (xx, yy) => img.data[(yy * img.width + xx) * 4 + channel];
    return (v(xa, y0) * (1 - tx) + v(xb, y0) * tx) * (1 - ty) + (v(xa, y0 + 1) * (1 - tx) + v(xb, y0 + 1) * tx) * ty;
  };
}

function writePng(file, W, H, channels) {
  const png = new PNG({ width: W, height: H, colorType: channels.length === 1 ? 0 : 2, inputColorType: 6 });
  for (let i = 0; i < W * H; i++) {
    for (let c = 0; c < 3; c++) {
      const src = channels[Math.min(c, channels.length - 1)];
      png.data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(src[i])));
    }
    png.data[i * 4 + 3] = 255;
  }
  const buf = PNG.sync.write(png, { colorType: channels.length === 1 ? 0 : 2 });
  fs.writeFileSync(file, buf);
  console.log(`  ${file}: ${W}×${H}, ${(buf.length / 1e6).toFixed(1)} MB`);
}

const timed = async (label, fn) => {
  const t = Date.now();
  console.log(label);
  const r = await fn();
  console.log(`  (${((Date.now() - t) / 1000).toFixed(1)} с)`);
  return r;
};

// ---------- 1. Бряг: знаково разстояние, 8192×4096 ----------

const land = await geojson("ne_50m_land");
const lakes = await geojson("ne_50m_lakes");

await timed("Бряг (знаково разстояние)…", () => {
  const W = 8192;
  const H = 4096;
  const isLand = rasterize([land], W, H);
  const isLake = rasterize([lakes], W, H);
  for (let i = 0; i < W * H; i++) if (isLake[i]) isLand[i] = 0;
  const toWater = distanceTo(isLand, 0, W, H);
  const toLand = distanceTo(isLand, 1, W, H);
  const SCALE = 4; // стойности на пиксел разстояние → обхват ±32 px (~150 км)
  const out = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const sd = isLand[i] ? toWater[i] - 0.5 : -(toLand[i] - 0.5);
    out[i] = 128 + Math.max(-128, Math.min(127, sd * SCALE));
  }
  writePng(path.join(OUT, "coast.png"), W, H, [out]);
});

// ---------- 2. Височина, дълбочина, лед — 4096×2048 ----------

const W = 4096;
const H = 2048;
const landMask = rasterize([land], W, H);
const lakeMask = rasterize([lakes], W, H);
const latOf = (y) => 90 - ((y + 0.5) / H) * 180;

await timed("Височина, дълбочина, лед…", async () => {
  // Височина: релефът от three-globe (~25 м на единица), гладко увеличен
  const topo = PNG.sync.read(fs.readFileSync(IMG + "earth-topology.png"));
  const topoAt = sampler(topo, W, H);
  const elev = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) elev[y * W + x] = topoAt(x, y);
  const elevSmooth = blur(elev, W, H, 1);

  // Дълбочина: нива на батиметрията — всеки полигон е "по-дълбоко от N м"
  const LEVELS = [
    ["L_0", 0],
    ["K_200", 200],
    ["J_1000", 1000],
    ["I_2000", 2000],
    ["H_3000", 3000],
    ["G_4000", 4000],
    ["F_5000", 5000],
    ["E_6000", 6000],
    ["D_7000", 7000],
    ["C_8000", 8000],
    ["B_9000", 9000],
    ["A_10000", 10000],
  ];
  const depth = new Float32Array(W * H);
  for (const [name, meters] of LEVELS) {
    const m = rasterize([await geojson(`ne_10m_bathymetry_${name}`)], W, H);
    // до 200 м: плитчина до брега (~100 м); по-надолу — средата на интервала
    const value = meters === 0 ? 100 : meters + 500;
    for (let i = 0; i < W * H; i++) if (m[i]) depth[i] = value;
  }
  const depthSmooth = blur(depth, W, H, 3);
  const depthEnc = depthSmooth.map((d) => Math.sqrt(Math.max(0, d) / 11000) * 255);

  // Лед: ледници + шелфови ледове + Антарктида
  const glaciers = rasterize([await geojson("ne_50m_glaciated_areas"), await geojson("ne_50m_antarctic_ice_shelves_polys")], W, H);
  const ice = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const antarctic = latOf(y) < -60;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (glaciers[i] || (antarctic && landMask[i])) ice[i] = 255;
    }
  }
  writePng(path.join(OUT, "terrain.png"), W, H, [elevSmooth, depthEnc, blur(ice, W, H, 2)]);
});

// ---------- 3. Гори и пустини — по цвета на NASA Blue Marble ----------

await timed("Гори и пустини…", () => {
  const bm = jpeg.decode(fs.readFileSync(IMG + "earth-blue-marble.jpg"), { useTArray: true });
  if (bm.width !== W || bm.height !== H) throw new Error(`Blue Marble е ${bm.width}×${bm.height}`);
  const forest = new Float32Array(W * H);
  const desert = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (!landMask[i] || lakeMask[i]) continue;
    const r = bm.data[i * 4] / 255;
    const g = bm.data[i * 4 + 1] / 255;
    const b = bm.data[i * 4 + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const value = max;
    const sat = max === 0 ? 0 : (max - min) / max;
    let hue = 0;
    if (max !== min) {
      if (max === r) hue = 60 * (((g - b) / (max - min) + 6) % 6);
      else if (max === g) hue = 60 * ((b - r) / (max - min) + 2);
      else hue = 60 * ((r - g) / (max - min) + 4);
    }
    // Гора: тъмно, наситено зелено
    if (hue >= 65 && hue <= 170 && value < 0.42 && sat > 0.18) forest[i] = 255;
    // Пустиня: светло, жълтеникаво-кафяво (пясък, гола скала)
    else if (hue >= 15 && hue <= 55 && value > 0.5 && sat > 0.15 && sat < 0.6) desert[i] = 255;
  }
  writePng(path.join(OUT, "cover.png"), W, H, [blur(forest, W, H, 2), blur(desert, W, H, 2), new Float32Array(W * H)]);
});

console.log("Готово.");
