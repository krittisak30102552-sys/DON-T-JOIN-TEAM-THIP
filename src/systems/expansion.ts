/**
 * Map expansion — NEW geometry only. The original BSP map and TF2 props are untouched.
 *  - Sky Lift (ground pad + light column)
 *  - Sky Deck observatory floating above the gorge
 *  - Ramp + Star Deck viewing platform
 *  - Light beacons for every exploration point
 * All solid pieces are registered into the engine's real capsule-collision system.
 */
import { GX } from "./gx";
import { POIS, type Poi } from "./poi";
import { isDiscovered } from "./store";

type V3 = [number, number, number];

class Soup {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  private tri(a: V3, b: V3, c: V3, n: V3, rgb: V3) {
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(n[0], n[1], n[2]);
      this.col.push(rgb[0], rgb[1], rgb[2]);
    }
  }
  /** quad with automatic outward orientation relative to `center` */
  quad(a: V3, b: V3, c: V3, d: V3, center: V3, rgb: V3) {
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    const mid: V3 = [
      (a[0] + b[0] + c[0] + d[0]) / 4 - center[0],
      (a[1] + b[1] + c[1] + d[1]) / 4 - center[1],
      (a[2] + b[2] + c[2] + d[2]) / 4 - center[2],
    ];
    if (n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] < 0) {
      n = [-n[0], -n[1], -n[2]];
      this.tri(a, c, b, n, rgb);
      this.tri(a, d, c, n, rgb);
    } else {
      this.tri(a, b, c, n, rgb);
      this.tri(a, c, d, n, rgb);
    }
  }
  /** generic hexahedron from 8 corners ordered [end][side][level] => idx = e*4+s*2+l */
  hexa(c: V3[], rgb: V3) {
    const center: V3 = [0, 0, 0];
    for (const p of c) {
      center[0] += p[0] / 8;
      center[1] += p[1] / 8;
      center[2] += p[2] / 8;
    }
    const q = (i: number, j: number, k: number, l: number) => this.quad(c[i], c[j], c[k], c[l], center, rgb);
    q(0, 2, 6, 4); // level 0 side? (grouped below by pairs)
    q(1, 3, 7, 5);
    q(0, 1, 5, 4);
    q(2, 3, 7, 6);
    q(0, 1, 3, 2);
    q(4, 5, 7, 6);
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rgb: V3) {
    const c: V3[] = [];
    for (const x of [x0, x1]) for (const z of [z0, z1]) for (const y of [y0, y1]) c.push([x, y, z]);
    this.hexa(c, rgb);
  }
  /** oriented slab from A to B (top surface heights ay -> by) */
  slab(ax: number, az: number, ay: number, bx: number, bz: number, by: number, width: number, thick: number, rgb: V3) {
    const dx = bx - ax;
    const dz = bz - az;
    const l = Math.hypot(dx, dz) || 1;
    const sx = (-dz / l) * (width / 2);
    const sz = (dx / l) * (width / 2);
    const c: V3[] = [];
    for (const [px, pz, py] of [
      [ax, az, ay],
      [bx, bz, by],
    ] as V3[]) {
      for (const s of [-1, 1]) for (const lv of [0, 1]) c.push([px + sx * s, py - thick * lv, pz + sz * s]);
    }
    this.hexa(c, rgb);
  }
  /** vertical prism (n-gon) */
  prism(cx: number, cz: number, y0: number, y1: number, r: number, n: number, rgb: V3, capTop = true) {
    const ring = (y: number): V3[] =>
      Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2;
        return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r] as V3;
      });
    const lo = ring(y0);
    const hi = ring(y1);
    const center: V3 = [cx, (y0 + y1) / 2, cz];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.quad(lo[i], lo[j], hi[j], hi[i], center, rgb);
      if (capTop) {
        const t: V3 = [cx, y1, cz];
        this.tri(hi[i], hi[j], t, [0, 1, 0], rgb);
        const bt: V3 = [cx, y0, cz];
        this.tri(lo[j], lo[i], bt, [0, -1, 0], rgb);
      }
    }
  }
}

const rgbOf = (hex: number): V3 => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

/* ------------------------------------------------------------------ */

export const LIFT = { x: -153, z: -120, groundY: 1.05, topY: 24, radius: 2.3 };

interface Animated {
  update(time: number, night: number, px: number, py: number, pz: number): void;
}
const animated: Animated[] = [];
let built = false;

export function buildExpansion() {
  if (built) return;
  built = true;
  const g = GX();
  const T = g.THREE;
  const scene = g.world.scene;

  const makeGeo = (s: Soup, withColor = true) => {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(s.pos, 3));
    geo.setAttribute("normal", new T.Float32BufferAttribute(s.nor, 3));
    if (withColor) geo.setAttribute("color", new T.Float32BufferAttribute(s.col, 3));
    return geo;
  };
  const bounds = (s: Soup) => {
    const b = new T.Box3();
    const v = new T.Vector3();
    for (let i = 0; i < s.pos.length; i += 3) b.expandByPoint(v.set(s.pos[i], s.pos[i + 1], s.pos[i + 2]));
    b.min.addScalar(-0.1);
    b.max.addScalar(0.1);
    return b;
  };
  const addMesh = (geo: unknown, mat: unknown, opts: { shadow?: boolean; noAO?: boolean; order?: number } = {}) => {
    const m = new T.InstancedMesh(geo, mat, 1);
    // These meshes have valid geometry bounds, so let Three.js skip off-screen
    // beacons, lift rings, and deck details instead of drawing all of them forever.
    m.frustumCulled = true;
    m.castShadow = !!opts.shadow;
    m.receiveShadow = !!opts.shadow;
    m.userData.excludeGTAO = !!opts.noAO;
    if (opts.order) m.renderOrder = opts.order;
    m.userData.expansion = true;
    scene.add(m);
    return m;
  };

  /* ---------- solid structures (collidable) ---------- */
  const solid = new Soup();
  const deckC = rgbOf(0x39434a);
  const deckC2 = rgbOf(0x2c353b);
  const trim = rgbOf(0x6b777d);
  const T0 = 24; // deck top
  const TH = 1.2;

  // Sky Deck, with a 7x7 hole for the lift column at (-153,-120)
  const X0 = -170, X1 = -136, Z0 = -130, Z1 = -98;
  const hx0 = LIFT.x - 3.5, hx1 = LIFT.x + 3.5, hz0 = LIFT.z - 3.5, hz1 = LIFT.z + 3.5;
  solid.box(X0, T0 - TH, hz1, X1, T0, Z1, deckC); // north strip
  solid.box(X0, T0 - TH, Z0, X1, T0, hz0, deckC); // south strip
  solid.box(X0, T0 - TH, hz0, hx0, T0, hz1, deckC2); // west strip
  solid.box(hx1, T0 - TH, hz0, X1, T0, hz1, deckC2); // east strip
  // underside keel (stepped, stays clear of the lift column)
  solid.box(X0 + 4, T0 - TH - 1.4, hz1, X1 - 4, T0 - TH, Z1 - 3, trim);
  solid.box(X0 + 9, T0 - TH - 2.6, hz1 + 2, X1 - 9, T0 - TH - 1.4, Z1 - 6, deckC2);
  solid.box(X0 + 4, T0 - TH - 1.4, Z0 + 3, X1 - 4, T0 - TH, hz0, trim);

  // railings
  const R = 1.15;
  const rt = 0.22;
  solid.box(X0, T0, Z1 - rt, X1, T0 + R, Z1, trim); // north
  solid.box(X0, T0, Z0, X1, T0 + R, Z0 + rt, trim); // south
  solid.box(X0, T0, Z0, X0 + rt, T0 + R, Z1, trim); // west
  solid.box(X1 - rt, T0, Z0, X1, T0 + R, -113, trim); // east (gap for ramp at z -113..-107)
  solid.box(X1 - rt, T0, -107, X1, T0 + R, Z1, trim);

  // central monument: low steps + pedestal
  const stepC = rgbOf(0x4a555c);
  solid.box(-157, T0, -108, -149, T0 + 0.22, -100, stepC);
  solid.box(-156, T0 + 0.22, -107, -150, T0 + 0.44, -101, stepC);
  solid.box(-155, T0 + 0.44, -106, -151, T0 + 0.66, -102, stepC);
  solid.box(-154.2, T0 + 0.66, -105.2, -151.8, T0 + 2.2, -102.8, rgbOf(0x2a3238));
  // corner pylons
  const pylonC = rgbOf(0x2a3238);
  for (const [px, pz] of [
    [X0 + 1.2, Z0 + 1.2],
    [X1 - 1.2, Z0 + 1.2],
    [X0 + 1.2, Z1 - 1.2],
    [X1 - 1.2, Z1 - 1.2],
  ]) {
    solid.box(px - 0.45, T0, pz - 0.45, px + 0.45, T0 + 6.5, pz + 0.45, pylonC);
  }
  // benches
  for (const bx of [-165, -141]) solid.box(bx - 1.6, T0, -103.4, bx + 1.6, T0 + 0.5, -102.6, rgbOf(0x8a5a3a));
  // pillars flanking the lift hole
  for (const sx of [-1, 1]) solid.box(LIFT.x + sx * 4.6 - 0.35, T0, LIFT.z - 0.35, LIFT.x + sx * 4.6 + 0.35, T0 + 3.2, LIFT.z + 0.35, pylonC);

  // ramp to the Star Deck
  const RX0 = X1, RX1 = -112, RZ = -110, RW = 5.5;
  const T1 = 30;
  solid.slab(RX0, RZ, T0, RX1, RZ, T1, RW, 0.9, deckC);
  for (const s of [-1, 1]) {
    const z = RZ + s * (RW / 2 - 0.11);
    solid.slab(RX0, z, T0 + 1.1, RX1, z, T1 + 1.1, 0.22, 1.1, trim);
  }

  // Star Deck 20x20
  const SX0 = -112, SX1 = -92, SZ0 = -120, SZ1 = -100;
  solid.box(SX0, T1 - TH, SZ0, SX1, T1, SZ1, deckC);
  solid.box(SX0 + 3, T1 - TH - 1.8, SZ0 + 3, SX1 - 3, T1 - TH, SZ1 - 3, trim);
  solid.box(SX0 + 7, T1 - TH - 3.2, SZ0 + 7, SX1 - 7, T1 - TH - 1.8, SZ1 - 7, deckC2);
  solid.box(SX0, T1, SZ0, SX1, T1 + R, SZ0 + rt, trim);
  solid.box(SX0, T1, SZ1 - rt, SX1, T1 + R, SZ1, trim);
  solid.box(SX1 - rt, T1, SZ0, SX1, T1 + R, SZ1, trim);
  solid.box(SX0, T1, SZ0, SX0 + rt, T1 + R, RZ - RW / 2, trim);
  solid.box(SX0, T1, RZ + RW / 2, SX0 + rt, T1 + R, SZ1, trim);
  // antenna mast + telescope mount
  solid.box(-98.4, T1, -110.4, -97.6, T1 + 7.6, -109.6, pylonC);
  solid.box(-103.4, T1, -110.4, -100.6, T1 + 1.0, -107.6, rgbOf(0x4a555c));
  solid.slab(-102, -109, T1 + 1.9, -97.6, -109, T1 + 2.7, 0.7, 0.7, rgbOf(0x8d99a0)); // telescope tube
  for (const [px, pz] of [
    [SX0 + 1, SZ0 + 1],
    [SX1 - 1, SZ0 + 1],
    [SX0 + 1, SZ1 - 1],
    [SX1 - 1, SZ1 - 1],
  ]) solid.box(px - 0.4, T1, pz - 0.4, px + 0.4, T1 + 4.5, pz + 0.4, pylonC);

  const solidGeo = makeGeo(solid);
  g.addCollider(solidGeo, bounds(solid));
  addMesh(solidGeo, new T.MeshLambertMaterial({ vertexColors: true }), { shadow: true });

  /* ---------- glowing details (visual only) ---------- */
  const glow = new Soup();
  const orange = rgbOf(0xf0743e);
  const cyan = rgbOf(0x62d6ff);
  // deck edge light strips
  const strip = (x0: number, z0: number, x1: number, z1: number, y: number, c: V3) =>
    glow.box(x0, y, z0, x1, y + 0.08, z1, c);
  strip(X0 + 0.25, Z1 - 0.9, X1 - 0.25, Z1 - 0.7, T0 + 0.01, orange);
  strip(X0 + 0.25, Z0 + 0.7, X1 - 0.25, Z0 + 0.9, T0 + 0.01, orange);
  strip(X0 + 0.7, Z0 + 0.9, X0 + 0.9, Z1 - 0.9, T0 + 0.01, orange);
  strip(X1 - 0.9, Z0 + 0.9, X1 - 0.7, -113.2, T0 + 0.01, orange);
  strip(X1 - 0.9, -106.8, X1 - 0.7, Z1 - 0.9, T0 + 0.01, orange);
  // hole rim
  strip(hx0 - 0.15, hz0 - 0.15, hx1 + 0.15, hz0 + 0.05, T0 + 0.01, cyan);
  strip(hx0 - 0.15, hz1 - 0.05, hx1 + 0.15, hz1 + 0.15, T0 + 0.01, cyan);
  strip(hx0 - 0.15, hz0, hx0 + 0.05, hz1, T0 + 0.01, cyan);
  strip(hx1 - 0.05, hz0, hx1 + 0.15, hz1, T0 + 0.01, cyan);
  // under glow
  glow.box(X0 + 6, T0 - TH - 1.43, hz1 + 0.5, X1 - 6, T0 - TH - 1.4, Z1 - 4, cyan);
  // pylon caps
  for (const [px, pz] of [
    [X0 + 1.2, Z0 + 1.2],
    [X1 - 1.2, Z0 + 1.2],
    [X0 + 1.2, Z1 - 1.2],
    [X1 - 1.2, Z1 - 1.2],
  ])
    glow.box(px - 0.5, T0 + 6.5, pz - 0.5, px + 0.5, T0 + 7.1, pz + 0.5, orange);
  // monument crystal
  glow.prism(-153, -104, T0 + 2.2, T0 + 3.6, 0.7, 6, cyan);
  // lift pad
  glow.prism(LIFT.x, LIFT.z, LIFT.groundY - 0.02, LIFT.groundY + 0.07, 2.6, 24, rgbOf(0x1c2a30));
  glow.prism(LIFT.x, LIFT.z, LIFT.groundY + 0.07, LIFT.groundY + 0.11, 2.1, 24, cyan);
  glow.prism(LIFT.x, LIFT.z, LIFT.groundY + 0.11, LIFT.groundY + 0.15, 1.5, 24, rgbOf(0x1c2a30));
  // ramp edge lights
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const x = RX0 + (RX1 - RX0) * t;
    const y = T0 + (T1 - T0) * t;
    for (const s of [-1, 1]) glow.box(x - 0.15, y + 1.15, RZ + s * (RW / 2 - 0.11) - 0.12, x + 0.15, y + 1.25, RZ + s * (RW / 2 - 0.11) + 0.12, orange);
  }
  // Star deck strips + compass rose
  strip(SX0 + 0.3, SZ0 + 0.7, SX1 - 0.3, SZ0 + 0.9, T1 + 0.01, cyan);
  strip(SX0 + 0.3, SZ1 - 0.9, SX1 - 0.3, SZ1 - 0.7, T1 + 0.01, cyan);
  strip(SX1 - 0.9, SZ0 + 0.9, SX1 - 0.7, SZ1 - 0.9, T1 + 0.01, cyan);
  glow.prism(-102, -110, T1 + 0.005, T1 + 0.03, 6, 40, rgbOf(0x16232a), false);
  glow.prism(-102, -110, T1 + 0.03, T1 + 0.05, 5.6, 40, cyan, false);
  glow.prism(-102, -110, T1 + 0.05, T1 + 0.07, 5.3, 40, rgbOf(0x16232a), false);
  strip(-108.4, -110.1, -95.6, -109.9, T1 + 0.08, orange);
  strip(-102.1, -116.4, -101.9, -103.6, T1 + 0.08, orange);
  glow.box(-98.5, T1 + 7.6, -110.5, -97.5, T1 + 8.0, -109.5, orange);
  for (const [px, pz] of [
    [SX0 + 1, SZ0 + 1],
    [SX1 - 1, SZ0 + 1],
    [SX0 + 1, SZ1 - 1],
    [SX1 - 1, SZ1 - 1],
  ])
    glow.box(px - 0.5, T1 + 4.5, pz - 0.5, px + 0.5, T1 + 5.0, pz + 0.5, cyan);

  const glowGeo = makeGeo(glow);
  const glowMat = new T.MeshBasicMaterial({ vertexColors: true, fog: false });
  glowMat.color.setScalar(1.8);
  addMesh(glowGeo, glowMat, { noAO: true });

  /* ---------- Sky Lift light column ---------- */
  const column = new Soup();
  const colorWhite: V3 = [1, 1, 1];
  const buildTube = (r: number, y0: number, y1: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      const p = (a: number, y: number): V3 => [LIFT.x + Math.cos(a) * r, y, LIFT.z + Math.sin(a) * r];
      const a = p(a0, y0), b = p(a1, y0), c = p(a1, y1), d = p(a0, y1);
      column.pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (let k = 0; k < 6; k++) column.col.push(...colorWhite);
      for (let k = 0; k < 6; k++) column.nor.push(0, 1, 0);
    }
  };
  buildTube(LIFT.radius, LIFT.groundY, LIFT.topY + 1.2, 20);
  const colGeo = makeGeo(column);
  const colMat = new T.MeshBasicMaterial({
    vertexColors: true,
    color: new T.Color(0x62d6ff),
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: 2,
    blending: 2,
    fog: false,
  });
  addMesh(colGeo, colMat, { noAO: true, order: 5 });

  // rising rings
  const ringGeoSoup = new Soup();
  const ringN = 28;
  const rIn = LIFT.radius - 0.15, rOut = LIFT.radius + 0.05;
  for (let i = 0; i < ringN; i++) {
    const a0 = (i / ringN) * Math.PI * 2;
    const a1 = ((i + 1) / ringN) * Math.PI * 2;
    const P = (r: number, a: number): V3 => [Math.cos(a) * r, 0, Math.sin(a) * r];
    const A = P(rIn, a0), B = P(rOut, a0), C = P(rOut, a1), D = P(rIn, a1);
    ringGeoSoup.pos.push(...A, ...B, ...C, ...A, ...C, ...D);
    for (let k = 0; k < 6; k++) {
      ringGeoSoup.col.push(1, 1, 1);
      ringGeoSoup.nor.push(0, 1, 0);
    }
  }
  const ringGeo = makeGeo(ringGeoSoup);
  const rings: { mesh: any; mat: any; phase: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const mat = new T.MeshBasicMaterial({
      vertexColors: true,
      color: new T.Color(0x9be8ff),
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      side: 2,
      blending: 2,
      fog: false,
    });
    const mesh = addMesh(ringGeo, mat, { noAO: true, order: 6 });
    rings.push({ mesh, mat, phase: i / 6 });
  }
  animated.push({
    update(time, night) {
      colMat.opacity = 0.12 + 0.05 * Math.sin(time * 2) + night * 0.1;
      for (const r of rings) {
        const p = (time * 0.25 + r.phase) % 1;
        r.mesh.position.set(LIFT.x, LIFT.groundY + 0.2 + p * (LIFT.topY - LIFT.groundY), LIFT.z);
        r.mat.opacity = Math.sin(p * Math.PI) * 0.9;
      }
    },
  });

  /* ---------- beacons for exploration points ---------- */
  const beamSoup = new Soup();
  const bn = 6;
  const bh = 46;
  const br = 0.42;
  for (let i = 0; i < bn; i++) {
    const a0 = (i / bn) * Math.PI * 2;
    const a1 = ((i + 1) / bn) * Math.PI * 2;
    const A: V3 = [Math.cos(a0) * br, 0, Math.sin(a0) * br];
    const B: V3 = [Math.cos(a1) * br, 0, Math.sin(a1) * br];
    const C: V3 = [B[0], bh, B[2]];
    const D: V3 = [A[0], bh, A[2]];
    beamSoup.pos.push(...A, ...B, ...C, ...A, ...C, ...D);
    for (let k = 0; k < 6; k++) {
      beamSoup.col.push(1, 1, 1);
      beamSoup.nor.push(0, 1, 0);
    }
  }
  const beamGeo = makeGeo(beamSoup);
  // octahedron marker
  const octa = new Soup();
  const o = 0.7;
  const pts: V3[] = [[o, 0, 0], [-o, 0, 0], [0, o * 1.4, 0], [0, -o * 1.4, 0], [0, 0, o], [0, 0, -o]];
  for (const [i, j, k] of [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5]]) {
    octa.pos.push(...pts[i], ...pts[j], ...pts[k]);
    for (let q = 0; q < 3; q++) {
      octa.col.push(1, 1, 1);
      octa.nor.push(0, 1, 0);
    }
  }
  const octaGeo = makeGeo(octa);

  const beacons: { poi: Poi; beam: any; beamMat: any; gem: any; gemMat: any }[] = [];
  const colorFor = (p: Poi, done: boolean) => (done ? 0x58d68d : p.kind === "new" ? 0x62d6ff : 0xf0743e);
  for (const p of POIS) {
    const beamMat = new T.MeshBasicMaterial({
      vertexColors: true,
      color: new T.Color(colorFor(p, false)),
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      side: 2,
      blending: 2,
      fog: false,
    });
    const gemMat = new T.MeshBasicMaterial({
      vertexColors: true,
      color: new T.Color(colorFor(p, false)),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      side: 2,
      blending: 2,
      fog: false,
    });
    const beam = addMesh(beamGeo, beamMat, { noAO: true, order: 4 });
    beam.position.set(p.x, p.y + 0.3, p.z);
    const gem = addMesh(octaGeo, gemMat, { noAO: true, order: 4 });
    gem.position.set(p.x, p.y + 2.4, p.z);
    beacons.push({ poi: p, beam, beamMat, gem, gemMat });
  }
  animated.push({
    update(time, night, px, py, pz) {
      for (const b of beacons) {
        const dist = Math.hypot(px - b.poi.x, (py - b.poi.y) * 0.5, pz - b.poi.z);
        const near = Math.min(1, Math.max(0, (dist - 3) / 12));
        const done = isDiscovered(b.poi.id);
        const c = colorFor(b.poi, done);
        if (b.beamMat.userData.c !== c) {
          b.beamMat.userData.c = c;
          b.beamMat.color.setHex(c);
          b.gemMat.color.setHex(c);
        }
        const base = done ? 0.1 : 0.3;
        b.beamMat.opacity = (base + 0.1 * Math.sin(time * 2.2 + b.poi.x) + night * 0.12) * near;
        b.gem.rotation.y = time * 1.4;
        b.gem.position.y = b.poi.y + 2.4 + Math.sin(time * 1.6 + b.poi.z) * 0.25;
        b.gemMat.opacity = (done ? 0.5 : 0.95) * near;
      }
    },
  });
}

export function updateExpansion(time: number, night: number, px: number, py: number, pz: number) {
  for (const a of animated) a.update(time, night, px, py, pz);
}

/** Sky Lift: lifts walkers standing on the glowing pad up to the Sky Deck. */
export function applyLift(): boolean {
  const g = GX();
  const s = g.state();
  if (!s.playing || s.flying) return false;
  const dx = s.x - LIFT.x;
  const dz = s.z - LIFT.z;
  if (dx * dx + dz * dz > LIFT.radius * LIFT.radius) return false;
  if (s.y < LIFT.groundY - 2.5 || s.y > LIFT.topY - 0.6) return false;
  g.addVelocityY(11);
  return true;
}
