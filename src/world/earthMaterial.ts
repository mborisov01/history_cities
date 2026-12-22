// Our own Earth colouring in a shader — no pixelation when zooming in.
//
// The colour is not a ready-made picture: for every screen pixel the shader reads smooth fields
// (signed distance to the coast, elevation, depth, ice, forest, desert — see scripts/build-map-data.mjs)
// and decides what to paint. Boundaries are antialiased relative to the pixel size,
// and fractal noise adds detail that appears gradually as you zoom in.

import * as THREE from "three";
import { sunUniforms } from "./atmosphere";

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  #include <fog_pars_vertex>

  void main() {
    vUv = uv;
    vPos = position;
    vNormalView = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mv.xyz;
    gl_Position = projectionMatrix * mv;
    vec4 mvPosition = mv;
    #include <fog_vertex>
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D coastTex;   // signed distance to the coast, 8192×4096
  uniform sampler2D terrainTex; // R elevation, G depth, B ice
  uniform sampler2D coverTex;   // R forest, G desert
  uniform vec3 sunDirView;      // direction to the sun, view space (src/world/atmosphere.ts)
  #include <fog_pars_fragment>

  varying vec2 vUv;
  varying vec3 vPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  // ---------- 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT) ----------
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod289(i);
    vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }

  // Fractal noise; octaves finer than a pixel (pixelRad) fade out smoothly — no flicker from afar,
  // and new details "switch on" as you zoom in.
  float fbm(vec3 p, float baseFreq, float pixelRad) {
    float sum = 0.0;
    float amp = 0.5;
    float freq = baseFreq;
    for (int i = 0; i < 10; i++) {
      float fade = clamp(1.6 - freq * pixelRad * 3.0, 0.0, 1.0);
      if (fade <= 0.0) break;
      sum += amp * fade * snoise(p * freq);
      freq *= 2.03;
      amp *= 0.5;
    }
    return sum;
  }

  // Relief from height (bump mapping from screen-space derivatives, Mikkelsen 2010 — as in three.js).
  // Works at any zoom level, because the height comes from the noise, not from an image.
  vec3 perturbNormal(vec3 surfPos, vec3 surfNorm, float height) {
    vec3 vSigmaX = dFdx(surfPos);
    vec3 vSigmaY = dFdy(surfPos);
    vec3 R1 = cross(vSigmaY, surfNorm);
    vec3 R2 = cross(surfNorm, vSigmaX);
    float fDet = dot(vSigmaX, R1);
    vec2 dHdxy = vec2(dFdx(height), dFdy(height));
    vec3 grad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
    return normalize(abs(fDet) * surfNorm - grad);
  }

  // Dune profile along the wind: a long gentle windward slope, a short steep slip face (0…1, 1 at the crest).
  float duneProfile(float phase) {
    float f = fract(phase);
    return smoothstep(0.0, 0.7, f) * (1.0 - smoothstep(0.7, 1.0, f));
  }

  // Sharp antialiased edge: the transition is exactly one screen pixel wide.
  float edge(float v, float threshold) {
    float w = max(fwidth(v), 1e-5);
    return smoothstep(threshold - w, threshold + w, v);
  }

  const float PI = 3.14159265;
  const float COAST_PX_RAD = 2.0 * PI / 8192.0; // angle of one coastTex pixel

  // Colours
  const vec3 GRASS    = vec3(0.56, 0.71, 0.38);  // plains, steppes
  const vec3 TUNDRA   = vec3(0.74, 0.76, 0.48);  // yellowish green
  const vec3 FOREST   = vec3(0.20, 0.45, 0.19);  // green
  const vec3 DESERT   = vec3(0.88, 0.77, 0.57);  // light brown
  const vec3 MOUNTAIN = vec3(0.55, 0.42, 0.30);  // brownish
  const vec3 SNOW     = vec3(0.97, 0.97, 0.98);  // high ground
  const vec3 ICE      = vec3(0.94, 0.97, 1.00);  // ice
  const vec3 SHALLOW  = vec3(0.47, 0.74, 0.93);
  const vec3 MID      = vec3(0.18, 0.47, 0.80);
  const vec3 DEEP     = vec3(0.07, 0.24, 0.55);
  const vec3 ABYSS    = vec3(0.03, 0.11, 0.32);

  void main() {
    // UV derivatives without the jump at the ±180° seam (otherwise a blurred line shows there)
    vec2 uv = vUv;
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    if (abs(dx.x) > 0.5) dx.x -= sign(dx.x);
    if (abs(dy.x) > 0.5) dy.x -= sign(dy.x);

    vec3 p = normalize(vPos);
    float lat = degrees(asin(clamp(p.y, -1.0, 1.0)));
    float pixelRad = max(length(fwidth(p)), 1e-7); // how many radians on the sphere one screen pixel covers

    // Noises: coast, zone boundaries, relief
    float nCoast = fbm(p + vec3(11.3, 0.0, 0.0), 90.0, pixelRad);
    float nZone  = fbm(p * 1.13 + vec3(0.0, 7.7, 0.0), 40.0, pixelRad);
    float nRelief = fbm(p * 0.97 + vec3(0.0, 0.0, 3.1), 120.0, pixelRad);

    // ---------- Land / water ----------
    float sd = (textureGrad(coastTex, uv, dx, dy).r * 255.0 - 128.0) / 4.0 * COAST_PX_RAD;
    sd += nCoast * 3.0 * COAST_PX_RAD; // fractal coastline (±~15 km)
    float landA = edge(sd, 0.0);

    vec3 terrain = textureGrad(terrainTex, uv, dx, dy).rgb;
    vec2 cover = textureGrad(coverTex, uv, dx, dy).rg;

    // ---------- Water: darker blue where deeper ----------
    float depth = terrain.g * terrain.g * 11000.0;
    depth = max(0.0, depth * (1.0 + 0.25 * nCoast));
    vec3 water = mix(SHALLOW, MID, smoothstep(40.0, 1200.0, depth));
    water = mix(water, DEEP, smoothstep(1200.0, 4200.0, depth));
    water = mix(water, ABYSS, smoothstep(4200.0, 8000.0, depth));
    water = mix(water, SHALLOW * 1.05, (1.0 - smoothstep(0.0, 4.0 * COAST_PX_RAD, -sd)) * 0.6); // shallow near the coast

    // ---------- Land ----------
    float elev = terrain.r * 255.0 * 25.0;
    float rugged = smoothstep(150.0, 1200.0, elev);
    elev += nRelief * (120.0 + elev * 0.5) * (0.35 + 0.65 * rugged);

    // base: plains → tundra towards north/south
    vec3 land = mix(GRASS, TUNDRA, edge(abs(lat) + nZone * 7.0, 60.0));
    land = mix(land, FOREST * (0.9 + 0.25 * nRelief), edge(cover.r + nZone * 0.3, 0.5));
    float desertA = edge(cover.g - nZone * 0.3, 0.5);
    land = mix(land, DESERT * (0.96 + 0.08 * nRelief), desertA);
    // mountains: blend to brownish (the relief data is smoothed — peaks come out lower)
    land = mix(land, MOUNTAIN * (0.9 + 0.2 * nRelief), smoothstep(500.0, 1700.0, elev) * 0.9);
    // high ground: white above the snow line (lower towards the poles)
    float snowLine = mix(4000.0, 1000.0, smoothstep(15.0, 68.0, abs(lat)));
    land = mix(land, SNOW, edge(elev, snowLine));
    // ice: glaciers, Greenland, Antarctica
    land = mix(land, ICE, edge(terrain.b + nZone * 0.25, 0.5));

    // ---------- Dunes: long ridges across the wind in the sand seas (draa ~6 km, dunes ~1.3 km) ----------
    // not on the river plains (Mesopotamia, the Nile valley are flat silt) nor in the mountains
    float rawElev = terrain.r * 255.0 * 25.0;
    float duneW = desertA * landA * smoothstep(80.0, 260.0, rawElev) * (1.0 - smoothstep(1300.0, 1900.0, rawElev));
    float dunes = 0.0;
    if (duneW > 0.01) {
      const float F1 = 6371.0 / 6.0;
      const float F2 = 6371.0 / 1.3;
      float fade1 = clamp(1.6 - F1 * pixelRad * 6.0, 0.0, 1.0);
      float fade2 = clamp(1.6 - F2 * pixelRad * 14.0, 0.0, 1.0);
      // local flat coordinates (radians): x east, y north — fine away from the poles and the 180° seam
      float latR = asin(clamp(p.y, -1.0, 1.0));
      vec2 xy = vec2(atan(p.x, p.z) * cos(latR), latR);
      // ridges across a north-westerly wind; the phase wanders so the crests bend, split and merge
      vec2 wind1 = normalize(vec2(0.55, -0.83));
      vec2 wind2 = normalize(vec2(0.75, -0.66));
      float wander1 = snoise(vec3(xy * F1 * 0.08, 1.7)) * 3.0 + snoise(vec3(xy * F1 * 0.3, 4.2)) * 0.6;
      float wander2 = snoise(vec3(xy * F2 * 0.1, 7.3)) * 1.8 + snoise(vec3(xy * F2 * 0.3, 2.9)) * 0.5;
      float amp1 = 0.55 + 0.45 * snoise(vec3(xy * F1 * 0.05, 9.1));
      float amp2 = 0.5 + 0.5 * snoise(vec3(xy * F2 * 0.04, 3.3));
      float big = duneProfile(dot(xy, wind1) * F1 + wander1) * amp1 * fade1;
      float small = fade2 > 0.0 ? pow(0.5 + 0.5 * sin(6.2832 * (dot(xy, wind2) * F2 + wander2)), 2.0) * amp2 * fade2 : 0.0;
      // stronger in the sandy core of the desert, softer at its edges
      float sand = smoothstep(0.45, 0.85, cover.g + nZone * 0.15);
      dunes = (big * 45.0 + small * 9.0) * duneW * (0.3 + 0.7 * sand);
      land *= 1.0 + duneW * (big * 0.08 + small * 0.03 - 0.05); // crests catch the light, troughs a bit darker
    }

    // fine colour variation (fields, groves, rocks) that appears when zooming in
    land *= 0.93 + 0.14 * (0.5 + 0.5 * nZone);

    vec3 color = mix(water, land, landA);

    // ---------- Lighting: a warm low sun (src/world/atmosphere.ts) and a cool sky ----------
    // Height (in scene units: radius 100 = 6371 km), exaggerated ×12 (dunes ×6), land only
    // in the sand seas the rocky relief noise gives way to the dunes
    float height = (elev * landA * 12.0 * (1.0 - 0.6 * duneW) + dunes * 12.0) * (100.0 / 6371000.0);
    vec3 n = perturbNormal(vViewPos, normalize(vNormalView), height);
    vec3 L = normalize(sunDirView);
    float diffuse = max(dot(n, L), 0.0);
    vec3 V = normalize(-vViewPos);
    float spec = pow(max(dot(n, normalize(L + V)), 0.0), 60.0) * 0.45 * (1.0 - landA);
    vec3 sunCol = vec3(1.0, 0.9, 0.76);
    vec3 skyCol = vec3(0.42, 0.46, 0.55);
    gl_FragColor = vec4(color * (skyCol + sunCol * 0.85 * diffuse) + spec * sunCol, 1.0);
    #include <fog_fragment>
  }
`;

function loadDataTexture(loader: THREE.TextureLoader, url: string, anisotropy: number) {
  const t = loader.load(url);
  t.colorSpace = THREE.NoColorSpace; // data, not colour
  t.wrapS = THREE.RepeatWrapping; // longitude wraps around
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  return t;
}

/**
 * Sphere of radius 1 with our own colouring. Orientation: longitude 0° towards +Z, east towards +X, north towards +Y.
 * onReady is called once all data (textures) has loaded.
 */
export function createEarthMesh(renderer: THREE.WebGLRenderer, onReady?: () => void) {
  const manager = new THREE.LoadingManager(onReady);
  const loader = new THREE.TextureLoader(manager);
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    fog: true, // haze in the distance (scene.fog)
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...sunUniforms,
      coastTex: { value: loadDataTexture(loader, "/map/coast.png", anisotropy) },
      terrainTex: { value: loadDataTexture(loader, "/map/terrain.png", anisotropy) },
      coverTex: { value: loadDataTexture(loader, "/map/cover.png", anisotropy) },
    },
  });
  // 512×256 segments: at ~0.7° per segment the sphere looks smooth even from a few km up
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 512, 256), material);
  // SphereGeometry starts at longitude −180° on the −X axis; ours has 0° towards +Z.
  mesh.rotation.y = -Math.PI / 2;
  return mesh;
}
