import { useCallback, useEffect, useState } from "react";
import { GX } from "./systems/gx";
import { resetLayout, setSettings, useSettings } from "./systems/store";
import { SettingsContent } from "./ui/SettingsContent";
import { ControlsHelp } from "./ui/ControlsHelp";
import { PoiPanel } from "./ui/PoiPanel";
import { HudExtras } from "./ui/HudExtras";
import { MobileControls } from "./ui/MobileControls";
import { Btn, Slider } from "./ui/primitives";
import { launch } from "./ui/actions";

type Phase = "menu" | "playing" | "paused";
type Panel = "settings" | "controls" | "poi" | null;

const TABS: { id: Exclude<Panel, null>; label: string; icon: string }[] = [
  { id: "settings", label: "ตั้งค่า", icon: "⚙" },
  { id: "controls", label: "วิธีเล่น", icon: "⌨" },
  { id: "poi", label: "จุดสำรวจ", icon: "🧭" },
];

export default function App() {
  const [phase, setPhase] = useState<Phase>("menu");
  const [panel, setPanel] = useState<Panel>(null);
  const [editing, setEditing] = useState(false);
  const [touch, setTouch] = useState(false);
  const [flying, setFlying] = useState(false);
  const settings = useSettings();

  useEffect(() => {
    const onResume = () => {
      setPhase("playing");
      setPanel(null);
      setTouch(GX().touch);
      document.body.classList.toggle("touch-mode", GX().touch);
    };
    const onPause = () => setPhase("paused");
    const onMenu = () => {
      setPhase("menu");
      setPanel(null);
    };
    const onPanel = (e: Event) => setPanel((e as CustomEvent<Panel>).detail);
    window.addEventListener("gx-resume", onResume);
    window.addEventListener("gx-pause", onPause);
    window.addEventListener("gx-menu", onMenu);
    window.addEventListener("gx-open-panel", onPanel);
    return () => {
      window.removeEventListener("gx-resume", onResume);
      window.removeEventListener("gx-pause", onPause);
      window.removeEventListener("gx-menu", onMenu);
      window.removeEventListener("gx-open-panel", onPanel);
    };
  }, []);

  // poll flying flag for the touch buttons
  useEffect(() => {
    if (phase !== "playing") return;
    const id = setInterval(() => setFlying(GX().state().flying), 120);
    return () => clearInterval(id);
  }, [phase]);

  const openMap = useCallback(() => {
    setPanel("poi");
    GX().pause();
  }, []);

  const showOverlay = !editing && (phase === "paused" || panel !== null);

  /* ---------- layout edit mode ---------- */
  if (editing) {
    return (
      <>
        <div className="fixed inset-0 z-[40] bg-[#050a0b]/70 backdrop-blur-[1px]" />
        <MobileControls editing flying={true} onPause={() => undefined} onMap={() => undefined} />
        <div className="fixed left-1/2 top-4 z-[70] w-[min(560px,94vw)] -translate-x-1/2 border border-[#f0743e]/50 bg-[#0b1214]/95 p-4 font-['Chakra_Petch'] shadow-2xl">
          <div className="mb-1 text-[0.65rem] uppercase tracking-[0.25em] text-[#f0743e]">โหมดจัดวางปุ่ม</div>
          <p className="mb-3 text-[0.78rem] text-white/70" style={{ fontFamily: "Inter, Noto Sans Thai, sans-serif" }}>
            ลากปุ่มหรือจอยสติ๊กไปยังตำแหน่งที่ถนัด ระบบจะบันทึกให้อัตโนมัติ
          </p>
          <Slider
            label="ขนาดปุ่ม"
            value={settings.btnScale}
            min={0.7}
            max={1.6}
            step={0.05}
            onChange={(v) => setSettings({ btnScale: v })}
            format={(v) => `${Math.round(v * 100)}%`}
          />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Btn onClick={resetLayout}>↺ รีเซ็ตตำแหน่ง</Btn>
            <Btn
              variant="primary"
              onClick={() => {
                setEditing(false);
                setPanel("settings");
              }}
            >
              ✓ เสร็จสิ้น
            </Btn>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {phase === "playing" && <HudExtras touch={touch} />}
      {phase === "playing" && touch && (
        <MobileControls editing={false} flying={flying} onPause={() => GX().pause()} onMap={openMap} />
      )}

      {showOverlay && (
        <div className="gx-fade fixed inset-0 z-[40] flex items-center justify-center bg-[#04080a]/80 p-3 backdrop-blur-md sm:p-6">
          <div className="flex max-h-full w-full max-w-[880px] flex-col border border-white/15 bg-[#0a1113]/95 shadow-[0_30px_90px_rgba(0,0,0,0.6)]">
            {/* header */}
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-6">
              <div>
                <div className="font-['Chakra_Petch'] text-[0.6rem] uppercase tracking-[0.3em] text-[#f0743e]">
                  {phase === "paused" ? "PAUSED · หยุดเกม" : "MENU"}
                </div>
                <div className="font-['Chakra_Petch'] text-lg font-bold tracking-[0.12em] text-white">
                  GORGE <span className="text-[#f0743e]">REBORN</span>
                </div>
              </div>
              {panel && (
                <button
                  type="button"
                  onClick={() => setPanel(null)}
                  className="border border-white/20 px-3 py-1.5 font-['Chakra_Petch'] text-[0.7rem] tracking-widest text-white/80 hover:border-[#f0743e]"
                >
                  {phase === "paused" ? "← กลับ" : "✕ ปิด"}
                </button>
              )}
            </div>

            {/* tabs */}
            {panel && (
              <div className="flex gap-1 border-b border-white/10 px-3 pt-2 sm:px-5">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setPanel(t.id)}
                    className={`-mb-px border-b-2 px-3 py-2.5 font-['Chakra_Petch'] text-[0.75rem] font-semibold tracking-[0.03em] transition-colors ${
                      panel === t.id ? "border-[#f0743e] text-white" : "border-transparent text-white/45 hover:text-white/80"
                    }`}
                  >
                    {t.icon} {t.label}
                  </button>
                ))}
              </div>
            )}

            {/* body */}
            <div className="gx-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
              {panel === null && phase === "paused" && (
                <div className="grid gap-2.5">
                  <Btn variant="primary" onClick={launch}>
                    ▶ เล่นต่อ
                  </Btn>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <Btn onClick={() => setPanel("settings")}>⚙ ตั้งค่า</Btn>
                    <Btn onClick={() => setPanel("poi")}>🧭 จุดสำรวจ</Btn>
                    <Btn onClick={() => setPanel("controls")}>⌨ วิธีเล่น</Btn>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <Btn
                      onClick={() => {
                        GX().respawn();
                        launch();
                      }}
                    >
                      ↺ เกิดใหม่ที่จุดเริ่มต้น
                    </Btn>
                    <Btn variant="danger" onClick={() => GX().toMenu()}>
                      ⌂ กลับเมนูหลัก
                    </Btn>
                  </div>
                  <p className="mt-2 text-center font-['Chakra_Petch'] text-[0.62rem] tracking-[0.2em] text-white/35">
                    F บิน · SPACE ขึ้น · SHIFT ลง · M จุดสำรวจ · ESC หยุดเกม
                  </p>
                </div>
              )}
              {panel === "settings" && <SettingsContent onEditLayout={() => setEditing(true)} />}
              {panel === "controls" && <ControlsHelp />}
              {panel === "poi" && <PoiPanel />}
            </div>

            {panel && phase === "paused" && (
              <div className="border-t border-white/10 p-3 sm:px-6">
                <Btn variant="primary" onClick={launch} className="w-full">
                  ▶ เล่นต่อ
                </Btn>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
