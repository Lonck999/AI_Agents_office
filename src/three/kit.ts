// 3D 基本工具：尺寸、顏色、材質快取、方塊、亂數。所有樓層和模型都從這裡拿
import * as THREE from 'three'

export const FH = 4.6 // 樓高
export const BW = 36 // 大樓寬
export const BD = 24 // 大樓深

export const C = {
  WALNUT_MID: 0x9a7653, WALNUT_LIGHT: 0xd9bd94, LINEN: 0xe8dfd0, STONE: 0x8d877e,
  WHITE: 0xf6f5f1, ALU: 0xd9dfdf, OAK: 0xcfae84, WAL: 0x6b5141, CHAR: 0x3a3e41,
  HEDGE: 0x4c7743, LEAF: 0x6e9b58, GRASS: 0x9cc27c, MARBLE: 0xeeebe5,
} as const

const glass = (color: number, opacity: number, roughness: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, transparent: true, opacity, roughness, depthWrite: false, ...extra })
export const GLASS = glass(0xf3f7f7, .36, .25, { metalness: .05 })
export const FROST = glass(0xf7f9f9, .62, .85)
export const CLEAR = glass(0xe2eff0, .14, .1)
export const WATER = new THREE.MeshStandardMaterial({ color: 0x86bccb, transparent: true, opacity: .85, roughness: .12, metalness: .1 })

// 同色同粗糙度共用一個材質，避免每次重蓋都產生新材質
const mats = new Map<string, THREE.MeshStandardMaterial>()
export function mat(color: number, roughness = .85) {
  const k = color + ':' + roughness
  let m = mats.get(k)
  if (!m) mats.set(k, (m = new THREE.MeshStandardMaterial({ color, roughness })))
  return m
}
export function emi(color: number, intensity: number) {
  const k = 'e' + color + ':' + intensity
  let m = mats.get(k)
  if (!m) mats.set(k, (m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: .4 })))
  return m
}

export const blend = (a: number, b: number, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex()
export const hex = (c: number) => '#' + c.toString(16).padStart(6, '0')

export function rbox(w: number, h: number, d: number, m: THREE.Material, shadow = true) {
  const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m)
  g.castShadow = shadow
  g.receiveShadow = true
  return g
}
export function cyl(rTop: number, rBottom: number, h: number, seg: number, m: THREE.Material) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), m)
}
export function ball(r: number, m: THREE.Material, w = 8, h = 6) {
  return new THREE.Mesh(new THREE.SphereGeometry(r, w, h), m)
}
export function put<T extends THREE.Object3D>(parent: THREE.Object3D, o: T, x: number, y: number, z: number): T {
  o.position.set(x, y, z)
  parent.add(o)
  return o
}

// 固定種子的亂數：同樣的資料每次蓋出一樣的書架、樹
let seed = 7
export const setSeed = (s: number) => { seed = s }
export const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646 }
