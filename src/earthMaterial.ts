// Собствено оцветяване на Земята в шейдър — без пикселизиране при приближаване.
//
// Цветът не е готова картинка: за всеки пиксел на екрана шейдърът чете гладки полета
// (знаково разстояние до брега, височина, дълбочина, лед, гора, пустиня — виж scripts/build-map-data.mjs)
// и сам решава какво да нарисува. Границите се изчисляват с антиалиасинг спрямо размера на пиксела,
// а фрактален шум добавя детайл, който се появява постепенно при приближаване.

import * as THREE from "three";

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vPos = position;
    vNormalView = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D coastTex;   // знаково разстояние до брега, 8192×4096
  uniform sampler2D terrainTex; // R височина, G дълбочина, B лед
  uniform sampler2D coverTex;   // R гора, G пустиня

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

  // Фрактален шум; октавите, по-фини от пиксела (pixelRad), плавно изчезват — без трептене отдалеч,
  // а при приближаване се "включват" нови детайли.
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

  // Релеф от височина (bump mapping по производните на екрана, Mikkelsen 2010 — като в three.js).
  // Работи при всяко приближаване, защото височината идва от шума, а не от картинка.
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

  // Рязка граница с антиалиасинг: ширината на прехода е точно един пиксел на екрана.
  float edge(float v, float threshold) {
    float w = max(fwidth(v), 1e-5);
    return smoothstep(threshold - w, threshold + w, v);
  }

  const float PI = 3.14159265;
  const float COAST_PX_RAD = 2.0 * PI / 8192.0; // ъгъл на един пиксел от coastTex

  // Цветове
  const vec3 GRASS    = vec3(0.56, 0.71, 0.38);  // равнини, степи
  const vec3 TUNDRA   = vec3(0.74, 0.76, 0.48);  // жълтеникаво зелено
  const vec3 FOREST   = vec3(0.20, 0.45, 0.19);  // зелено
  const vec3 DESERT   = vec3(0.88, 0.77, 0.57);  // светло кафяво
  const vec3 MOUNTAIN = vec3(0.55, 0.42, 0.30);  // кафеникаво
  const vec3 SNOW     = vec3(0.97, 0.97, 0.98);  // високите части
  const vec3 ICE      = vec3(0.94, 0.97, 1.00);  // лед
  const vec3 SHALLOW  = vec3(0.47, 0.74, 0.93);
  const vec3 MID      = vec3(0.18, 0.47, 0.80);
  const vec3 DEEP     = vec3(0.07, 0.24, 0.55);
  const vec3 ABYSS    = vec3(0.03, 0.11, 0.32);

  void main() {
    // UV производни без скок на шева при дължина ±180° (иначе там се вижда размазана линия)
    vec2 uv = vUv;
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    if (abs(dx.x) > 0.5) dx.x -= sign(dx.x);
    if (abs(dy.x) > 0.5) dy.x -= sign(dy.x);

    vec3 p = normalize(vPos);
    float lat = degrees(asin(clamp(p.y, -1.0, 1.0)));
    float pixelRad = max(length(fwidth(p)), 1e-7); // колко радиана по сферата е един пиксел на екрана

    // Шумове: бряг, граници на зоните, релеф
    float nCoast = fbm(p + vec3(11.3, 0.0, 0.0), 90.0, pixelRad);
    float nZone  = fbm(p * 1.13 + vec3(0.0, 7.7, 0.0), 40.0, pixelRad);
    float nRelief = fbm(p * 0.97 + vec3(0.0, 0.0, 3.1), 120.0, pixelRad);

    // ---------- Суша / вода ----------
    float sd = (textureGrad(coastTex, uv, dx, dy).r * 255.0 - 128.0) / 4.0 * COAST_PX_RAD;
    sd += nCoast * 3.0 * COAST_PX_RAD; // фрактален бряг (±~15 км)
    float landA = edge(sd, 0.0);

    vec3 terrain = textureGrad(terrainTex, uv, dx, dy).rgb;
    vec2 cover = textureGrad(coverTex, uv, dx, dy).rg;

    // ---------- Вода: по-тъмно синьо за по-дълбоко ----------
    float depth = terrain.g * terrain.g * 11000.0;
    depth = max(0.0, depth * (1.0 + 0.25 * nCoast));
    vec3 water = mix(SHALLOW, MID, smoothstep(40.0, 1200.0, depth));
    water = mix(water, DEEP, smoothstep(1200.0, 4200.0, depth));
    water = mix(water, ABYSS, smoothstep(4200.0, 8000.0, depth));
    water = mix(water, SHALLOW * 1.05, (1.0 - smoothstep(0.0, 4.0 * COAST_PX_RAD, -sd)) * 0.6); // плитко до брега

    // ---------- Суша ----------
    float elev = terrain.r * 255.0 * 25.0;
    float rugged = smoothstep(150.0, 1200.0, elev);
    elev += nRelief * (120.0 + elev * 0.5) * (0.35 + 0.65 * rugged);

    // основа: равнини → тундра на север/юг
    vec3 land = mix(GRASS, TUNDRA, edge(abs(lat) + nZone * 7.0, 60.0));
    land = mix(land, FOREST * (0.9 + 0.25 * nRelief), edge(cover.r + nZone * 0.3, 0.5));
    land = mix(land, DESERT * (0.96 + 0.08 * nRelief), edge(cover.g - nZone * 0.3, 0.5));
    // планини: плавно към кафеникаво (данните за релефа са изгладени — върховете излизат по-ниски)
    land = mix(land, MOUNTAIN * (0.9 + 0.2 * nRelief), smoothstep(500.0, 1700.0, elev) * 0.9);
    // високите части: бяло над снежната граница (по-ниско към полюсите)
    float snowLine = mix(4000.0, 1000.0, smoothstep(15.0, 68.0, abs(lat)));
    land = mix(land, SNOW, edge(elev, snowLine));
    // лед: ледници, Гренландия, Антарктида
    land = mix(land, ICE, edge(terrain.b + nZone * 0.25, 0.5));

    // ситни разлики в цвета (поля, горички, скали), които се появяват при приближаване
    land *= 0.93 + 0.14 * (0.5 + 0.5 * nZone);

    vec3 color = mix(water, land, landA);

    // ---------- Осветление: светлината е от камерата ----------
    // Височината (в единиците на сцената: радиус 100 = 6371 км), преувеличена ×12, само за сушата
    float height = elev * landA * (100.0 / 6371000.0) * 12.0;
    vec3 n = perturbNormal(vViewPos, normalize(vNormalView), height);
    vec3 L = normalize(vec3(1.0, 1.5, 2.0));
    float diffuse = max(dot(n, L), 0.0);
    vec3 V = normalize(-vViewPos);
    float spec = pow(max(dot(n, normalize(L + V)), 0.0), 60.0) * 0.3 * (1.0 - landA);
    gl_FragColor = vec4(color * (0.45 + 0.65 * diffuse) + spec, 1.0);
  }
`;

function loadDataTexture(loader: THREE.TextureLoader, url: string, anisotropy: number) {
  const t = loader.load(url);
  t.colorSpace = THREE.NoColorSpace; // данни, не цвят
  t.wrapS = THREE.RepeatWrapping; // дължината е циклична
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  return t;
}

/**
 * Сфера с радиус 1 и собствено оцветяване. Ориентация: дължина 0° към +Z, изток към +X, север към +Y.
 * onReady се вика, когато всички данни (текстури) са заредени.
 */
export function createEarthMesh(renderer: THREE.WebGLRenderer, onReady?: () => void) {
  const manager = new THREE.LoadingManager(onReady);
  const loader = new THREE.TextureLoader(manager);
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      coastTex: { value: loadDataTexture(loader, "/map/coast.png", anisotropy) },
      terrainTex: { value: loadDataTexture(loader, "/map/terrain.png", anisotropy) },
      coverTex: { value: loadDataTexture(loader, "/map/cover.png", anisotropy) },
    },
  });
  // 512×256 сегмента: при ~0.7° на сегмент сферата е гладка дори от няколко км височина
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 512, 256), material);
  // SphereGeometry започва от дължина −180° по оста −X; при нас 0° е към +Z.
  mesh.rotation.y = -Math.PI / 2;
  return mesh;
}
