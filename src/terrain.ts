// What the terrain is at a given point — from the same data the map is coloured with (public/map/*.png).
// The images are downscaled to 1024×512 and read on the CPU (for vehicle speeds).

export type TerrainKind = "desert" | "forest" | "mountain" | "ice" | "tundra" | "grass";

const W = 1024;
const H = 512;
const METERS_PER_UNIT = 25; // elevation in terrain.png (see scripts/build-map-data.mjs)
const MOUNTAIN_M = 1200; // the data is smoothed — peaks come out lower

let cover: Uint8ClampedArray | null = null; // R forest, G desert
let terrain: Uint8ClampedArray | null = null; // R elevation, G depth, B ice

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

/** Loads the data; until then everything is "plains". */
export async function loadTerrain() {
  [cover, terrain] = await Promise.all([loadPixels("/map/cover.png"), loadPixels("/map/terrain.png")]);
}

function offset(latDeg: number, lonDeg: number) {
  const x = Math.min(W - 1, Math.max(0, Math.floor(((lonDeg + 180) / 360) * W)));
  const y = Math.min(H - 1, Math.max(0, Math.floor(((90 - latDeg) / 180) * H)));
  return (y * W + x) * 4;
}

/** Elevation in metres (smoothed — peaks come out lower). */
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
