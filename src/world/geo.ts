// Geography helpers shared across modules.

import * as THREE from "three";

export const EARTH_RADIUS_KM = 6371;

/** Point on the unit sphere: Y points to the North Pole, longitude 0° towards +Z, eastern longitudes towards +X. */
export function latLonToVec(latDeg: number, lonDeg: number) {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lonDeg);
  return new THREE.Vector3(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
}
