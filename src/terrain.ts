// Какъв е теренът в дадена точка — от същите данни, с които се оцветява картата (public/map/*.png).
// Картинките се свиват до 1024×512 и се четат от процесора (за скоростта на превозните средства).

export type TerrainKind = "desert" | "forest" | "mountain" | "ice" | "tundra" | "grass";

const W = 1024;
const H = 512;
const METERS_PER_UNIT = 25; // височина в terrain.png (виж scripts/build-map-data.mjs)
const MOUNTAIN_M = 1200; // данните са изгладени — върховете излизат по-ниски

let cover: Uint8ClampedArray | null = null; // R гора, G пустиня
let terrain: Uint8ClampedArray | null = null; // R височина, G дълбочина, B лед

async function loadPixels(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, W, H);
  return ctx.getImageData(0, 0, W, H).data;
}

/** Зарежда данните; дотогава всичко е "равнина". */
export async function loadTerrain() {
  [cover, terrain] = await Promise.all([loadPixels("/map/cover.png"), loadPixels("/map/terrain.png")]);
}

function offset(latDeg: number, lonDeg: number) {
  const x = Math.min(W - 1, Math.max(0, Math.floor(((lonDeg + 180) / 360) * W)));
  const y = Math.min(H - 1, Math.max(0, Math.floor(((90 - latDeg) / 180) * H)));
  return (y * W + x) * 4;
}

/** Височина в метри (изгладена — върховете излизат по-ниски). */
export function elevationAt(latDeg: number, lonDeg: number) {
  return terrain ? terrain[offset(latDeg, lonDeg)] * METERS_PER_UNIT : 0;
}

export function isIceAt(latDeg: number, lonDeg: number) {
  return terrain ? terrain[offset(latDeg, lonDeg) + 2] > 127 : false;
}

export function terrainAt(latDeg: number, lonDeg: number): TerrainKind {
  if (!cover || !terrain) return "grass";
  const x = Math.min(W - 1, Math.max(0, Math.floor(((lonDeg + 180) / 360) * W)));
  const y = Math.min(H - 1, Math.max(0, Math.floor(((90 - latDeg) / 180) * H)));
  const o = (y * W + x) * 4;
  if (terrain[o + 2] > 127) return "ice";
  if (terrain[o] * METERS_PER_UNIT > MOUNTAIN_M) return "mountain";
  if (cover[o + 1] > 127) return "desert";
  if (cover[o] > 127) return "forest";
  if (Math.abs(latDeg) > 60) return "tundra";
  return "grass";
}
