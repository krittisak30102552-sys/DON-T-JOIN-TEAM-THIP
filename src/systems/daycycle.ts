/**
 * Day / night cycle.
 * The BSP world uses baked lighting, so the cycle works through exposure, sky + fog colours,
 * a moving sun/moon (and shadows), stars, and a multiply colour-grade overlay.
 */
import { GX } from "./gx";
import { getSettings, setSettingsSilent } from "./store";

export interface DayInfo {
  hour: number;
  sunElev: number; // -1..1
  daylight: number; // 0..1
  night: number; // 0..1
  dusk: number; // 0..1
  label: string;
  icon: string;
}

let hour = getSettings().hour;
let lastSaved = hour;
let saveAcc = 0;
let info: DayInfo = compute(hour);
let inited = false;

function clamp01(x: number) {
  return Math.min(1, Math.max(0, x));
}
function smooth(a: number, b: number, x: number) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function compute(h: number): DayInfo {
  const e = Math.sin(((h - 6) / 24) * Math.PI * 2);
  const daylight = smooth(-0.08, 0.3, e);
  const night = 1 - smooth(-0.3, 0.02, e);
  const dusk = clamp01(1 - Math.abs(e) / 0.28);
  let label = "กลางวัน";
  let icon = "☀";
  if (h >= 4.5 && h < 6.5) (label = "รุ่งสาง"), (icon = "🌅");
  else if (h >= 6.5 && h < 11) (label = "เช้า"), (icon = "🌤");
  else if (h >= 11 && h < 15) (label = "เที่ยง"), (icon = "☀");
  else if (h >= 15 && h < 17.5) (label = "บ่าย"), (icon = "🌞");
  else if (h >= 17.5 && h < 19.5) (label = "เย็น"), (icon = "🌇");
  else if (h >= 19.5 || h < 4.5) (label = "กลางคืน"), (icon = "🌙");
  return { hour: h, sunElev: e, daylight, night, dusk, label, icon };
}

export const getDayInfo = () => info;
export function formatHour(h: number) {
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/* ---------- sky objects ---------- */
/* eslint-disable @typescript-eslint/no-explicit-any */
let stars: any, starMat: any;
let sun: any, sunMat: any;
let moon: any, moonMat: any;
const tmp: Record<string, any> = {};

function glowTexture(T: any, kind: "sun" | "moon") {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const x = c.getContext("2d")!;
  if (kind === "sun") {
    const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, "rgba(255,255,240,1)");
    g.addColorStop(0.1, "rgba(255,244,200,1)");
    g.addColorStop(0.14, "rgba(255,220,150,0.65)");
    g.addColorStop(0.35, "rgba(255,170,90,0.22)");
    g.addColorStop(1, "rgba(255,140,60,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, 256, 256);
  } else {
    const g = x.createRadialGradient(128, 128, 40, 128, 128, 128);
    g.addColorStop(0, "rgba(160,190,255,0.35)");
    g.addColorStop(1, "rgba(120,150,255,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, 256, 256);
    x.beginPath();
    x.arc(128, 128, 38, 0, Math.PI * 2);
    x.fillStyle = "#e9eefc";
    x.fill();
    x.fillStyle = "rgba(150,165,200,0.55)";
    for (const [cx, cy, r] of [
      [116, 116, 9],
      [140, 130, 7],
      [122, 144, 6],
      [143, 106, 4],
    ]) {
      x.beginPath();
      x.arc(cx, cy, r, 0, Math.PI * 2);
      x.fill();
    }
  }
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = "srgb";
  return tex;
}

function makeQuad(T: any, size: number) {
  const h = size / 2;
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute([-h, -h, 0, h, -h, 0, h, h, 0, -h, -h, 0, h, h, 0, -h, h, 0], 3));
  geo.setAttribute("normal", new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
  return geo;
}

function makeStarSphere(T: any) {
  const c = document.createElement("canvas");
  c.width = 2048;
  c.height = 1024;
  const x = c.getContext("2d")!;
  x.clearRect(0, 0, 2048, 1024);
  // milky way band
  x.save();
  x.translate(1024, 512);
  x.rotate(-0.35);
  const mg = x.createLinearGradient(0, -150, 0, 150);
  mg.addColorStop(0, "rgba(150,170,255,0)");
  mg.addColorStop(0.5, "rgba(170,185,255,0.16)");
  mg.addColorStop(1, "rgba(150,170,255,0)");
  x.fillStyle = mg;
  x.fillRect(-1400, -150, 2800, 300);
  x.restore();
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 1700; i++) {
    const px = rnd() * 2048;
    const py = rnd() * 1024;
    const r = rnd() ** 3 * 2.2 + 0.5;
    const warm = rnd();
    const col = warm > 0.8 ? "255,225,190" : warm < 0.2 ? "185,210,255" : "255,255,255";
    x.fillStyle = `rgba(${col},${(0.45 + rnd() * 0.55).toFixed(2)})`;
    x.beginPath();
    x.arc(px, py, r, 0, Math.PI * 2);
    x.fill();
  }
  x.globalAlpha = 1;
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = "srgb";

  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  const LAT = 18;
  const LON = 36;
  const R = 600;
  const P = (i: number, j: number) => {
    const v = i / LAT;
    const u = j / LON;
    const th = v * Math.PI;
    const ph = u * Math.PI * 2;
    return { p: [R * Math.sin(th) * Math.cos(ph), R * Math.cos(th), R * Math.sin(th) * Math.sin(ph)], uv: [u, 1 - v] };
  };
  for (let i = 0; i < LAT; i++)
    for (let j = 0; j < LON; j++) {
      const a = P(i, j), b = P(i + 1, j), c2 = P(i + 1, j + 1), d = P(i, j + 1);
      for (const q of [a, b, c2, a, c2, d]) {
        pos.push(...q.p);
        uv.push(...q.uv);
        nor.push(0, 1, 0);
      }
    }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new T.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  starMat = new T.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: 1,
    fog: false,
  });
  starMat.color.setScalar(2.6);
  const m = new T.InstancedMesh(geo, starMat, 1);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

export function initDay() {
  if (inited) return;
  inited = true;
  const g = GX();
  const T = g.THREE;
  const w = g.world;
  tmp.a = new T.Color();
  tmp.b = new T.Color();
  tmp.c = new T.Color();
  tmp.nightSky = new T.Color(0x060a15);
  tmp.daySky = new T.Color(0x8ba9b5);
  tmp.duskSky = new T.Color(0xd98a66);
  tmp.nightFog = new T.Color(0x0b1220);
  tmp.dayFogW = new T.Color(0x708c94);
  tmp.dayFogS = new T.Color(0x78859e);
  tmp.duskFog = new T.Color(0xb5806a);
  tmp.sunDay = new T.Color(0xffe5bd);
  tmp.sunDusk = new T.Color(0xff9a60);
  tmp.sunNight = new T.Color(0x8fa8ff);
  tmp.v = new T.Vector3();

  stars = makeStarSphere(T);
  w.sky.add(stars);

  sunMat = new T.MeshBasicMaterial({
    map: glowTexture(T, "sun"),
    transparent: true,
    depthWrite: false,
    blending: 2,
    fog: false,
  });
  sun = new T.InstancedMesh(makeQuad(T, 150), sunMat, 1);
  sun.frustumCulled = false;
  sun.renderOrder = -9;
  w.sky.add(sun);

  moonMat = new T.MeshBasicMaterial({
    map: glowTexture(T, "moon"),
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  moonMat.color.setScalar(1.5);
  moon = new T.InstancedMesh(makeQuad(T, 90), moonMat, 1);
  moon.frustumCulled = false;
  moon.renderOrder = -9;
  w.sky.add(moon);
}

let lastShadow = 0;
let lastDirKey = "";
let tintAcc = 1;
const tintEl = () => document.getElementById("tint");
let lastTime = 0;

/** Advance the clock and apply the visuals. `timeSec` = performance time in seconds. */
export function updateDay(dt: number, timeSec: number, advance: boolean) {
  if (!inited) return;
  const s = getSettings();
  const g = GX();
  const w = g.world;

  // adopt external changes (slider)
  if (Math.abs(s.hour - lastSaved) > 1e-6) {
    hour = s.hour;
    lastSaved = s.hour;
  }
  if (advance && !s.timeFrozen) {
    hour = (hour + (dt * 24) / (Math.max(1, s.dayMinutes) * 60)) % 24;
  }
  saveAcc += dt;
  if (saveAcc > 2) {
    saveAcc = 0;
    lastSaved = hour;
    setSettingsSilent({ hour });
  }
  info = compute(hour);
  const { sunElev: e, daylight, night, dusk } = info;

  // sky + fog
  const a = tmp.a, b = tmp.b;
  a.lerpColors(tmp.nightSky, tmp.daySky, daylight).lerp(tmp.duskSky, dusk * 0.7 * (1 - night * 0.6));
  w.sky.background.copy(a);
  b.lerpColors(tmp.nightFog, tmp.dayFogS, daylight).lerp(tmp.duskFog, dusk * 0.7 * (1 - night * 0.6));
  w.sky.fog.color.copy(b);
  a.lerpColors(tmp.nightFog, tmp.dayFogW, daylight).lerp(tmp.duskFog, dusk * 0.6 * (1 - night * 0.6));
  w.scene.fog.color.copy(a);
  w.scene.fog.density = 0.0055 + night * 0.0018;

  w.renderer.toneMappingExposure = 0.62 + daylight * 0.5 - dusk * 0.08;

  // sun direction
  const ang = ((hour - 6) / 24) * Math.PI * 2;
  const sd = tmp.v.set(-Math.cos(ang) * 0.85, Math.sin(ang), 0.42).normalize();
  const sx = sd.x, sy = sd.y, sz = sd.z;
  const cam = w.camera.position;

  // billboards
  sun.position.set(cam.x + sx * 500, cam.y + sy * 500, cam.z + sz * 500);
  sun.lookAt(cam);
  sunMat.opacity = smooth(-0.1, 0.06, sy);
  sunMat.color.setScalar(0.9 + dusk * 0.3);
  moon.position.set(cam.x - sx * 500, cam.y - sy * 500, cam.z - sz * 500);
  moon.lookAt(cam);
  moonMat.opacity = smooth(-0.1, 0.06, -sy) * (0.55 + 0.45 * night);
  stars.position.copy(cam);
  stars.rotation.set(0, hour * 0.2618, 0.55);
  starMat.opacity = night * night;

  // lights
  const useSun = sy > 0.02;
  let lx = useSun ? sx : -sx, ly = useSun ? sy : -sy, lz = useSun ? sz : -sz;
  ly = Math.max(ly, 0.38);
  const ll = Math.hypot(lx, ly, lz);
  lx /= ll;
  ly /= ll;
  lz /= ll;
  const intensity = 0.1 + daylight * 0.55;
  w.sun.intensity = intensity;
  w.sunSky.intensity = intensity;
  c3(w.sun.color, tmp, daylight, dusk);
  c3(w.sunSky.color, tmp, daylight, dusk);
  for (const h of w.hemis) h.intensity = 0.3 + daylight * 0.6;

  // Updating a large directional shadow map for every tiny sun-angle change causes
  // periodic frame spikes. Roughly 2-second / 2-degree steps are visually smooth
  // across an eight-minute day and share the engine's throttled shadow queue.
  const key = `${Math.round(lx * 30)},${Math.round(ly * 30)},${Math.round(lz * 30)}`;
  if (key !== lastDirKey && timeSec - lastShadow > 2) {
    lastDirKey = key;
    lastShadow = timeSec;
    w.sunOffset.set(lx * 136, ly * 136, lz * 136);
    g.forceShadow();
  }

  // colour-grade overlay (cheap, updates a few times a second)
  tintAcc += timeSec - lastTime;
  lastTime = timeSec;
  if (tintAcc > 0.2) {
    tintAcc = 0;
    const el = tintEl();
    if (el) {
      const nA = (night * 0.62).toFixed(3);
      const dA = (dusk * 0.5 * (1 - night * 0.5)).toFixed(3);
      el.style.background = `linear-gradient(rgba(255,150,92,${dA}),rgba(255,150,92,${dA})),linear-gradient(rgba(78,104,178,${nA}),rgba(78,104,178,${nA}))`;
    }
  }
  void e;
}

function c3(color: any, t: Record<string, any>, daylight: number, dusk: number) {
  color.lerpColors(t.sunNight, t.sunDay, daylight).lerp(t.sunDusk, dusk * 0.8);
}
