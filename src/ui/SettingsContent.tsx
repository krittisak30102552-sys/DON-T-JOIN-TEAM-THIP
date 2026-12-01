import { useEffect, useState } from "react";
import { Btn, Section, Segmented, Slider, Toggle } from "./primitives";
import { DEFAULTS, resetLayout, resetSettings, setSettings, useSettings } from "../systems/store";
import { formatHour, getDayInfo } from "../systems/daycycle";

function useLiveHour(active: boolean) {
  const [h, setH] = useState(getDayInfo().hour);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setH(getDayInfo().hour), 250);
    return () => clearInterval(id);
  }, [active]);
  return h;
}

export function SettingsContent({ onEditLayout }: { onEditLayout: () => void }) {
  const s = useSettings();
  const hour = useLiveHour(true);
  const fmt1 = (v: number) => v.toFixed(1);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div className="space-y-4">
      <Section title="เสียง / Audio" icon="🔊">
        <Slider label="ระดับเสียงรวม" value={s.master} min={0} max={1} step={0.01} onChange={(v) => setSettings({ master: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label="เสียงเดิน / เอฟเฟกต์" value={s.sfx} min={0} max={1} step={0.01} onChange={(v) => setSettings({ sfx: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label="เสียงบรรยากาศรอบแมพ" value={s.ambient} min={0} max={1} step={0.01} onChange={(v) => setSettings({ ambient: v })} format={(v) => `${Math.round(v * 100)}%`} />
      </Section>

      <Section title="ภาพ / Graphics" icon="✨">
        <Segmented
          label="คุณภาพการเรนเดอร์"
          value={s.quality}
          options={[
            { value: "auto", label: "อัตโนมัติ" },
            { value: "beauty", label: "ภาพสวย" },
            { value: "smooth", label: "ลื่น" },
          ]}
          onChange={(v) => setSettings({ quality: v })}
        />
        <p className="text-[0.68rem] leading-relaxed text-white/45">
          อัตโนมัติจะรักษาภาพเต็มคุณภาพไว้ก่อน แล้วลดเฉพาะความละเอียดเรนเดอร์เมื่อเฟรมตก โดยไม่ปิดเงา, GTAO หรือ Bloom
        </p>
      </Section>

      <Section title="กล้อง / Camera" icon="🎥">
        <Slider label="ความไวกล้อง" hint="เมาส์ / นิ้ว" value={s.sens} min={0.2} max={3} step={0.05} onChange={(v) => setSettings({ sens: v })} format={(v) => `${v.toFixed(2)}x`} />
        <Slider label="มุมมอง (FOV)" value={s.fov} min={55} max={110} step={1} onChange={(v) => setSettings({ fov: v })} format={(v) => `${v}°`} />
      </Section>

      <Section title="ความเร็ว / Movement" icon="🏃">
        <Slider label="ความเร็วเดิน" value={s.walk} min={2} max={14} step={0.2} onChange={(v) => setSettings({ walk: v })} format={(v) => `${fmt1(v)} m/s`} />
        <Slider label="ความเร็ววิ่ง (Shift)" value={s.run} min={3} max={22} step={0.2} onChange={(v) => setSettings({ run: v })} format={(v) => `${fmt1(v)} m/s`} />
        <Slider label="ความเร็วบิน" hint="ในเกมใช้ Q / E หรือล้อเมาส์" value={s.fly} min={3} max={60} step={0.5} onChange={(v) => setSettings({ fly: v })} format={(v) => `${fmt1(v)} m/s`} />
        <div className="text-[0.7rem] text-white/45">เร่งบิน (ค้าง V) = ×1.9 ของความเร็วบิน</div>
        <Btn
          onClick={() => setSettings({ walk: DEFAULTS.walk, run: DEFAULTS.run, fly: DEFAULTS.fly })}
          className="w-full"
        >
          รีเซ็ตความเร็วเป็นค่าเริ่มต้น
        </Btn>
      </Section>

      <Section title="กลางวัน–กลางคืน / Time" icon="🌗">
        <div className="flex items-center justify-between border border-white/10 bg-black/30 px-3 py-2 text-sm">
          <span className="text-white/60">เวลาในเกม</span>
          <strong className="font-['Chakra_Petch'] text-lg tracking-widest text-white">
            {getDayInfo().icon} {formatHour(hour)} · {getDayInfo().label}
          </strong>
        </div>
        <Slider label="เลื่อนเวลา" value={Math.round(hour * 100) / 100} min={0} max={23.99} step={0.05} onChange={(v) => setSettings({ hour: v })} format={(v) => formatHour(v)} />
        <div className="grid grid-cols-4 gap-1">
          {[
            ["รุ่งสาง", 5.6],
            ["เที่ยง", 12],
            ["เย็น", 18],
            ["ดึก", 23],
          ].map(([l, h]) => (
            <button
              key={l as string}
              type="button"
              onClick={() => setSettings({ hour: h as number })}
              className="border border-white/15 bg-white/5 px-2 py-2 font-['Chakra_Petch'] text-[0.7rem] font-semibold tracking-normal text-white/75 hover:border-[#f0743e]"
            >
              {l}
            </button>
          ))}
        </div>
        <Slider label="ความยาว 1 วัน" value={s.dayMinutes} min={1} max={30} step={1} onChange={(v) => setSettings({ dayMinutes: v })} format={(v) => `${v} นาที`} />
        <Toggle label="หยุดเวลา" checked={s.timeFrozen} onChange={(v) => setSettings({ timeFrozen: v })} />
      </Section>

      <Section title="ปุ่มควบคุม / Controls" icon="🎮">
        <Segmented
          label="ปุ่มบนหน้าจอ (มือถือ)"
          value={s.touch}
          options={[
            { value: "auto", label: "อัตโนมัติ" },
            { value: "on", label: "เปิดเสมอ" },
            { value: "off", label: "ปิด (เมาส์+คีย์)" },
          ]}
          onChange={(v) => setSettings({ touch: v })}
        />
        <Slider label="ขนาดปุ่มบนหน้าจอ" value={s.btnScale} min={0.7} max={1.6} step={0.05} onChange={(v) => setSettings({ btnScale: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Btn variant="primary" onClick={onEditLayout}>
            ✥ ย้ายตำแหน่งปุ่มบนมือถือ
          </Btn>
          <Btn onClick={resetLayout}>↺ รีเซ็ตตำแหน่งปุ่ม</Btn>
        </div>
        <Toggle label="แสดงคำแนะนำปุ่มบนจอ (โหมดบิน)" checked={s.hints} onChange={(v) => setSettings({ hints: v })} />
      </Section>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Btn onClick={toggleFullscreen}>⛶ เต็มจอ / ออกจากเต็มจอ</Btn>
        <Btn variant="danger" onClick={resetSettings}>
          ⟲ รีเซ็ตการตั้งค่าทั้งหมด
        </Btn>
      </div>
    </div>
  );
}
