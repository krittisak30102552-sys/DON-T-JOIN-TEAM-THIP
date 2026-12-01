import { useSyncExternalStore } from "react";

export interface Settings {
  master: number; // 0..1
  sfx: number;
  ambient: number;
  sens: number; // 0.2..3
  walk: number;
  run: number;
  fly: number;
  fov: number;
  quality: "auto" | "beauty" | "smooth";
  touch: "auto" | "on" | "off";
  btnScale: number; // 0.7..1.5
  dayMinutes: number; // minutes per full day
  timeFrozen: boolean;
  hour: number; // 0..24 (current, saved)
  hints: boolean;
}

export const DEFAULTS: Settings = {
  master: 0.8,
  sfx: 1,
  ambient: 0.8,
  sens: 1,
  walk: 5.4,
  run: 8.4,
  fly: 12,
  fov: 75,
  quality: "auto",
  touch: "auto",
  btnScale: 1,
  dayMinutes: 8,
  timeFrozen: false,
  hour: 9,
  hints: true,
};

const KEY = "gorge-explorer-settings-v1";

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...DEFAULTS };
}

let settings: Settings = load();
const listeners = new Set<() => void>();
let saveTimer: number | undefined;

function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
  }, 250);
}

export const getSettings = () => settings;

export function setSettings(patch: Partial<Settings>) {
  settings = { ...settings, ...patch };
  persist();
  listeners.forEach((l) => l());
}

/** Update a value without notifying React (used for the per-frame clock) */
export function setSettingsSilent(patch: Partial<Settings>) {
  settings = { ...settings, ...patch };
  persist();
}

export function resetSettings() {
  settings = { ...DEFAULTS, hour: settings.hour };
  persist();
  listeners.forEach((l) => l());
}

export function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

/* ---------- mobile button layout ---------- */
export type ButtonId = "stick" | "up" | "down" | "fly" | "run" | "boost" | "pause" | "map";
export interface Pos {
  x: number; // 0..1 fraction of viewport width (center)
  y: number; // 0..1 fraction of viewport height (center)
}
export const DEFAULT_LAYOUT: Record<ButtonId, Pos> = {
  stick: { x: 0.16, y: 0.74 },
  up: { x: 0.9, y: 0.7 },
  down: { x: 0.9, y: 0.86 },
  fly: { x: 0.78, y: 0.84 },
  run: { x: 0.26, y: 0.45 },
  boost: { x: 0.78, y: 0.64 },
  pause: { x: 0.94, y: 0.22 },
  map: { x: 0.94, y: 0.34 },
};
const LKEY = "gorge-explorer-layout-v1";
let layout: Record<ButtonId, Pos> = (() => {
  try {
    const raw = localStorage.getItem(LKEY);
    if (raw) return { ...DEFAULT_LAYOUT, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_LAYOUT };
})();
const lListeners = new Set<() => void>();
export const getLayout = () => layout;
export function setButtonPos(id: ButtonId, p: Pos) {
  layout = { ...layout, [id]: p };
  try {
    localStorage.setItem(LKEY, JSON.stringify(layout));
  } catch {
    /* ignore */
  }
  lListeners.forEach((l) => l());
}
export function resetLayout() {
  layout = { ...DEFAULT_LAYOUT };
  try {
    localStorage.removeItem(LKEY);
  } catch {
    /* ignore */
  }
  lListeners.forEach((l) => l());
}
export function useLayout() {
  return useSyncExternalStore(
    (cb) => {
      lListeners.add(cb);
      return () => lListeners.delete(cb);
    },
    getLayout,
    getLayout,
  );
}

/* ---------- discovered POIs ---------- */
const PKEY = "gorge-explorer-poi-v1";
let discovered = new Set<string>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(PKEY) || "[]");
    } catch {
      return [];
    }
  })(),
);
const pListeners = new Set<() => void>();
let discoveredSnapshot: string[] = [...discovered];
export function discoverPoi(id: string) {
  if (discovered.has(id)) return false;
  discovered.add(id);
  discoveredSnapshot = [...discovered];
  try {
    localStorage.setItem(PKEY, JSON.stringify(discoveredSnapshot));
  } catch {
    /* ignore */
  }
  pListeners.forEach((l) => l());
  return true;
}
export const isDiscovered = (id: string) => discovered.has(id);
export function resetDiscovered() {
  discovered = new Set();
  discoveredSnapshot = [];
  try {
    localStorage.removeItem(PKEY);
  } catch {
    /* ignore */
  }
  pListeners.forEach((l) => l());
}
export function useDiscovered(): string[] {
  return useSyncExternalStore(
    (cb) => {
      pListeners.add(cb);
      return () => pListeners.delete(cb);
    },
    () => discoveredSnapshot,
    () => discoveredSnapshot,
  );
}
