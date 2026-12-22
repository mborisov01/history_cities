// Atmosphere of the play area: a warm low sun, sky dome near the ground and haze in the distance.
//
// The sun is not fixed in space — it is placed relative to the point the camera looks at, low in the west-south-west
// (late afternoon light: long shadows on the relief, golden stone). From high above it climbs, so the globe stays lit.
// Haze uses three.js FogExp2 (scene.fog) — our own shaders include the same fog chunks, so everything fades alike.

import * as THREE from "three";

const EARTH_RADIUS_KM = 6371;

/** Haze and sky-at-the-horizon colour (sRGB). */
export const HAZE_RGB: [number, number, number] = [0.86, 0.76, 0.62];
const ZENITH_RGB: [number, number, number] = [0.33, 0.52, 0.76];

/** Shared uniforms for our own shaders (Earth, rivers): the sun direction in view space. */
export const sunUniforms = {
  sunDirView: { value: new THREE.Vector3(0, 0, 1) },
};

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vDir = world.xyz - cameraPosition;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const skyFragment = /* glsl */ `
  uniform vec3 up;         // local "up" at the camera
  uniform vec3 sunDir;     // world direction to the sun
  uniform float dip;       // sin of the horizon dip below the horizontal (grows with altitude)
  uniform float opacity;
  uniform vec3 hazeColor;
  uniform vec3 zenithColor;
  varying vec3 vDir;

  void main() {
    vec3 d = normalize(vDir);
    float h = dot(d, up) + dip; // 0 at the visible horizon
    vec3 col = mix(hazeColor, zenithColor, smoothstep(0.0, 0.5, h));
    // warm glow around the sun and the disc itself
    float s = max(dot(d, sunDir), 0.0);
    col += vec3(1.0, 0.78, 0.5) * (pow(s, 6.0) * 0.28 + pow(s, 64.0) * 0.35);
    col = mix(col, vec3(1.0, 0.96, 0.86), smoothstep(0.9993, 0.9996, s));
    gl_FragColor = vec4(col, opacity);
  }
`;

export class Atmosphere {
  /** World direction to the sun (unit sphere = world, the globe is centred at the origin). */
  readonly sunDir = new THREE.Vector3(0, 0, 1);
  readonly sun = new THREE.DirectionalLight(0xffe0b8, 2.6);
  readonly sky = new THREE.HemisphereLight(0xcfe0ff, 0xa88458, 1.25);
  private dome: THREE.Mesh;
  private fog = new THREE.FogExp2(new THREE.Color().setRGB(...HAZE_RGB, THREE.SRGBColorSpace), 0);
  private east = new THREE.Vector3();
  private north = new THREE.Vector3();

  constructor(private scene: THREE.Scene) {
    scene.add(this.sun, this.sky);
    scene.fog = this.fog;
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      new THREE.ShaderMaterial({
        vertexShader: skyVertex,
        fragmentShader: skyFragment,
        uniforms: {
          up: { value: new THREE.Vector3(0, 1, 0) },
          sunDir: { value: this.sunDir },
          dip: { value: 0 },
          opacity: { value: 1 },
          hazeColor: { value: new THREE.Vector3(...HAZE_RGB) },
          zenithColor: { value: new THREE.Vector3(...ZENITH_RGB) },
        },
        side: THREE.BackSide,
        // not "transparent": three.js draws transparent objects after the opaque ones, and the dome must be first;
        // custom blending still lets the stars show through from high above
        transparent: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.SrcAlphaFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.dome.renderOrder = -100; // drawn first — the background behind everything
    this.dome.frustumCulled = false;
    scene.add(this.dome);
  }

  /**
   * focus — the point the camera looks at (unit sphere); camera — in scene units; R — scene units per unit sphere.
   * Call after the camera has moved, before rendering.
   */
  update(focus: THREE.Vector3, camera: THREE.PerspectiveCamera, R: number) {
    const altitudeKm = (camera.position.length() / R - 1) * EARTH_RADIUS_KM;
    const up = focus.clone().normalize();
    this.east.set(0, 1, 0).cross(up).normalize();
    this.north.crossVectors(up, this.east);

    // low warm sun from the WSW near the ground; higher (and whiter) seen from orbit
    const high = THREE.MathUtils.smoothstep(altitudeKm, 300, 4000);
    const elevation = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(24, 60, high));
    const azimuth = THREE.MathUtils.degToRad(250); // from north, clockwise
    const horizontal = this.north.clone().multiplyScalar(Math.cos(azimuth)).addScaledVector(this.east, Math.sin(azimuth));
    this.sunDir.copy(horizontal.multiplyScalar(Math.cos(elevation)).addScaledVector(up, Math.sin(elevation))).normalize();
    this.sun.position.copy(this.sunDir).multiplyScalar(R * 3); // the target stays at the origin
    this.sun.color.setRGB(1, THREE.MathUtils.lerp(0.86, 0.97, high), THREE.MathUtils.lerp(0.7, 0.93, high), THREE.SRGBColorSpace);
    this.sky.position.copy(up);

    // haze: thick near the ground (the far horizon melts into the sky), gone from orbit
    const hazeKm = 260 + altitudeKm * 3; // distance at which half of the colour is haze
    const fade = 1 - THREE.MathUtils.smoothstep(altitudeKm, 500, 1600);
    this.fog.density = (fade * Math.sqrt(Math.LN2)) / ((hazeKm / EARTH_RADIUS_KM) * R);

    // the sky dome around the camera — only near the ground, from orbit the stars show
    const mat = this.dome.material as THREE.ShaderMaterial;
    const camUp = camera.position.clone().normalize();
    mat.uniforms.up.value.copy(camUp);
    const a = Math.max(altitudeKm, 0) / EARTH_RADIUS_KM;
    mat.uniforms.dip.value = Math.sqrt(1 - 1 / ((1 + a) * (1 + a))); // sin(acos(1 / (1 + a)))
    mat.uniforms.opacity.value = 1 - THREE.MathUtils.smoothstep(altitudeKm, 400, 1500);
    this.dome.visible = mat.uniforms.opacity.value > 0.001;
    this.dome.position.copy(camera.position);
    this.dome.scale.setScalar(camera.far * 0.5);

    // for our own shaders: the sun in view space
    camera.updateMatrixWorld();
    sunUniforms.sunDirView.value.copy(this.sunDir).transformDirection(camera.matrixWorldInverse);
  }
}
