/* Typed bridge to the (patched) Gorge Reborn engine exposed as window.GX */

export interface PlayerState {
  ready: boolean;
  playing: boolean;
  active: boolean;
  flying: boolean;
  grounded: boolean;
  rtx: boolean;
  quality: "auto" | "beauty" | "smooth";
  renderScale: number;
  x: number;
  y: number; // feet
  z: number;
  eyeY: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  spawn: { position: number[]; yaw: number } | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface GXApi {
  hold: { up: boolean; down: boolean; run: boolean; boost: boolean };
  move: { x: number; y: number };
  sens: number;
  touch: boolean;
  THREE: Record<string, any>;
  world: {
    scene: any;
    sky: any;
    camera: any;
    renderer: any;
    sun: any;
    sunTarget: any;
    sunOffset: any;
    sunPos: any;
    sunSky: any;
    bloom: any;
    hemis: any[];
  };
  Rf: {
    radius: number;
    height: number;
    eyeOffset: number;
    walkSpeed: number;
    runSpeed: number;
    flySpeed: number;
    flyBoostSpeed: number;
    jumpSpeed: number;
    gravity: number;
  };
  addCollider(geometry: any, bounds: any): void;
  forceShadow(): void;
  touchMode(): boolean;
  enterTouch(): void;
  resume(): void;
  pause(): void;
  toMenu(): void;
  clearInput(): void;
  respawn(): void;
  setFlying(b: boolean): void;
  toggleRtx(): void;
  setRenderQuality(v: "auto" | "beauty" | "smooth"): void;
  setFov(v: number): void;
  look(dx: number, dy: number): void;
  teleport(x: number, y: number, z: number, yaw?: number): void;
  addVelocityY(v: number): void;
  state(): PlayerState;
  frame(t: number, e: number): void;
  onFrame?: (t: number, e: number) => void;
}

export const GX = (): GXApi => (window as unknown as { GX: GXApi }).GX;

/** Fire a synthetic key press so the original keyboard handlers react (works for touch buttons). */
export function pressKey(code: string, down: boolean) {
  document.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code, bubbles: true }));
}
export function tapKey(code: string) {
  pressKey(code, true);
  setTimeout(() => pressKey(code, false), 40);
}
