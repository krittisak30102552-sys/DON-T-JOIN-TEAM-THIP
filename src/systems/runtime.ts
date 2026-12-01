/**
 * Glue: hooks the per-frame callback of the engine and runs every new system
 * (settings, flight tuning, day cycle, expansion, exploration points, audio).
 */
import { GX } from "./gx";
import { getSettings, subscribe, discoverPoi, setSettings, isDiscovered } from "./store";
import { buildExpansion, updateExpansion, applyLift } from "./expansion";
import { initDay, updateDay, getDayInfo } from "./daycycle";
import { audio } from "./audio";
import { POIS } from "./poi";

export function decideTouch() {
  const s = getSettings();
  if (s.touch === "on") return true;
  if (s.touch === "off") return false;
  return window.matchMedia?.("(pointer: coarse)").matches || navigator.maxTouchPoints > 1 && !window.matchMedia?.("(pointer: fine)").matches;
}

let ready = false;

function applySettings() {
  const g = GX();
  const s = getSettings();
  g.Rf.walkSpeed = s.walk;
  g.Rf.runSpeed = s.run;
  g.Rf.flySpeed = s.fly;
  g.Rf.flyBoostSpeed = s.fly * 1.9;
  g.sens = s.sens;
  g.setFov(s.fov);
  g.setRenderQuality(s.quality);
  audio.setVolumes({ master: s.master, sfx: s.sfx, ambient: s.ambient });
}

export function startRuntime() {
  const g = GX();
  applySettings();
  subscribe(applySettings);

  window.addEventListener("gx-ready", () => {
    initDay();
    buildExpansion();
    ready = true;
  });

  // decide touch / desktop mode and unlock audio on the user gesture that starts or resumes the game
  document.addEventListener(
    "click",
    (ev) => {
      const t = ev.target as HTMLElement | null;
      if (t?.closest("#enter-button, #toast")) {
        g.touch = decideTouch();
        audio.start();
      }
    },
    true,
  );
  document.getElementById("menu-settings")?.addEventListener("click", () => window.dispatchEvent(new CustomEvent("gx-open-panel", { detail: "settings" })));
  document.getElementById("menu-controls")?.addEventListener("click", () => window.dispatchEvent(new CustomEvent("gx-open-panel", { detail: "controls" })));

  // fly speed adjust: Q / E and mouse wheel
  const bump = (d: number) => {
    const st = g.state();
    if (!st.playing || !st.flying) return;
    const next = Math.min(60, Math.max(3, Math.round((getSettings().fly + d) * 2) / 2));
    setSettings({ fly: next });
  };
  document.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    const st = g.state();
    if (!st.playing) return;
    if (e.code === "KeyE") bump(2);
    else if (e.code === "KeyQ") bump(-2);
    else if (e.code === "KeyM") {
      window.dispatchEvent(new CustomEvent("gx-open-panel", { detail: "poi" }));
      g.pause();
    }
  });
  window.addEventListener(
    "wheel",
    (e) => {
      if (e.deltaY === 0) return;
      bump(e.deltaY < 0 ? 1 : -1);
    },
    { passive: true },
  );

  let poiAcc = 0;
  let visualAcc = 0;
  g.onFrame = (dt, e) => {
    if (!ready) return;
    const s = g.state();
    const timeSec = e / 1000;

    if (s.playing) applyLift();

    // Sky colours and decorative expansion animation do not need to mutate scene
    // objects at the display refresh rate. A fixed 30 Hz update halves their CPU
    // overhead while movement/collision and audio remain frame-accurate.
    visualAcc += dt;
    if (visualAcc >= 1 / 30) {
      updateDay(visualAcc, timeSec, s.playing);
      const visualDay = getDayInfo();
      updateExpansion(timeSec, visualDay.night, s.x, s.y, s.z);
      visualAcc = 0;
    }
    const day = getDayInfo();

    if (s.playing) {
      poiAcc += dt;
      if (poiAcc > 0.25) {
        poiAcc = 0;
        for (const p of POIS) {
          if (isDiscovered(p.id)) continue;
          const dx = s.x - p.x, dz = s.z - p.z, dy = s.y - p.y;
          if (dx * dx + dz * dz < 64 && Math.abs(dy) < 7) {
            if (discoverPoi(p.id)) window.dispatchEvent(new CustomEvent("gx-poi", { detail: p }));
          }
        }
      }
    }
    audio.update(dt, s, day, { walk: getSettings().walk });
  };
}
