// Geometry and material helpers in CAD axes (Z up).
import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  LatheGeometry,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector2,
} from "three";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

export const material = {
  steel: new MeshStandardMaterial({ color: "#c3cbcd", metalness: 0.95, roughness: 0.28 }),
  darkSteel: new MeshStandardMaterial({ color: "#4b5459", metalness: 0.8, roughness: 0.42 }),
  petg: new MeshStandardMaterial({ color: "#e9ece4", metalness: 0, roughness: 0.55 }),
  petgClear: new MeshPhysicalMaterial({
    color: "#e9ece4",
    roughness: 0.4,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  }),
  board: new MeshStandardMaterial({ color: "#c9a876", metalness: 0, roughness: 0.8 }),
  copper: new MeshStandardMaterial({ color: "#c8713a", metalness: 0.75, roughness: 0.36 }),
  brass: new MeshStandardMaterial({ color: "#c9a24b", metalness: 0.9, roughness: 0.32 }),
  black: new MeshStandardMaterial({ color: "#23292b", metalness: 0.1, roughness: 0.6 }),
  north: new MeshStandardMaterial({ color: "#dcd6c6", metalness: 0.5, roughness: 0.35 }),
  south: new MeshStandardMaterial({ color: "#46545c", metalness: 0.5, roughness: 0.35 }),
  sleeve: new MeshPhysicalMaterial({
    color: "#dfe7e8",
    metalness: 0.2,
    roughness: 0.12,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  }),
  film: new MeshPhysicalMaterial({
    color: "#cfd8da",
    roughness: 0.15,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  }),
} as const;

export type Axis = "x" | "y" | "z";

export function solid(geometry: BufferGeometry, surface: Material, x = 0, y = 0, z = 0): Mesh {
  const mesh = new Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  mesh.castShadow = !surface.transparent;
  mesh.receiveShadow = true;
  return mesh;
}

/** Box whose Z starts at `z`, like the CAD helper. */
export function block(w: number, d: number, h: number, surface: Material, x = 0, y = 0, z = 0): Mesh {
  return solid(new BoxGeometry(w, d, h), surface, x, y, z + h / 2);
}

function align(geometry: BufferGeometry, axis: Axis): BufferGeometry {
  if (axis === "x") return geometry.rotateZ(-Math.PI / 2);
  if (axis === "z") return geometry.rotateX(Math.PI / 2);
  return geometry;
}

export function rod(diameter: number, length: number, axis: Axis): BufferGeometry {
  return align(new CylinderGeometry(diameter / 2, diameter / 2, length, 40), axis);
}

export function ring(inner: number, outer: number, length: number, axis: Axis): BufferGeometry {
  const profile = [
    new Vector2(inner / 2, -length / 2),
    new Vector2(outer / 2, -length / 2),
    new Vector2(outer / 2, length / 2),
    new Vector2(inner / 2, length / 2),
    new Vector2(inner / 2, -length / 2),
  ];
  return align(toCreasedNormals(new LatheGeometry(profile, 64), Math.PI / 6), axis);
}
