import { GX } from "../systems/gx";
import { decideTouch } from "../systems/runtime";
import { audio } from "../systems/audio";
import type { Poi } from "../systems/poi";

/** Start or resume the game from a user gesture (pointer lock / touch mode + audio). */
export function launch() {
  const g = GX();
  g.touch = decideTouch();
  audio.start();
  g.resume();
}

export function teleportTo(p: Poi) {
  const g = GX();
  g.teleport(p.x, p.y + 0.35, p.z);
  launch();
}
