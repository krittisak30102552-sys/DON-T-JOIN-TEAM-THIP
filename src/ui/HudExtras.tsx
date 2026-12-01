import { useEffect, useState } from "react";
import { GX, type PlayerState } from "../systems/gx";
import { formatHour, getDayInfo, type DayInfo } from "../systems/daycycle";
import { POIS, type Poi } from "../systems/poi";
import { useDiscovered, useSettings } from "../systems/store";

function DayIcon({ night }: { night: boolean }) {
  return night ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="#cfe0ff">
      <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffd27a" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="4.5" fill="#ffd27a" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
    </svg>
  );
}

export function HudExtras({ touch }: { touch: boolean }) {
  const s = useSettings();
  const done = useDiscovered();
  const [st, setSt] = useState<PlayerState>(() => GX().state());
  const [day, setDay] = useState<DayInfo>(getDayInfo());
  const [toast, setToast] = useState<{ poi: Poi; key: number } | null>(null);

  useEffect(() => {
    const id = setInterval(() => {
      setSt(GX().state());
      setDay({ ...getDayInfo() });
    }, 150);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    const on = (e: Event) => {
      const poi = (e as CustomEvent<Poi>).detail;
      setToast({ poi, key: Date.now() });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setToast(null), 4200);
    };
    window.addEventListener("gx-poi", on);
    return () => {
      window.removeEventListener("gx-poi", on);
      window.clearTimeout(timer);
    };
  }, []);

  // nearest undiscovered POI
  let target: Poi | null = null;
  let best = Infinity;
  for (const p of POIS) {
    if (done.includes(p.id)) continue;
    const d = Math.hypot(p.x - st.x, p.z - st.z, (p.y - st.y) * 0.4);
    if (d < best) {
      best = d;
      target = p;
    }
  }
  const heading = target ? Math.atan2(-(target.x - st.x), -(target.z - st.z)) : 0;
  const rel = target ? heading - st.yaw : 0;
  const vertical = target ? target.y - st.y : 0;

  const flyMax = 60;
  const flyPct = Math.min(100, (s.fly / flyMax) * 100);
  const spd = Math.hypot(st.vx, st.vy, st.vz);

  return (
    <div className="pointer-events-none fixed inset-0 z-[6] font-['Chakra_Petch']">
      {/* clock */}
      <div className="absolute left-1/2 top-[22px] -translate-x-1/2 border border-white/15 bg-[#080e0f]/60 px-3.5 py-2 text-center backdrop-blur-sm">
        <div className="flex items-center gap-2 text-white">
          <DayIcon night={day.night > 0.5} />
          <strong className="text-[0.85rem] tracking-[0.18em]">{formatHour(day.hour)}</strong>
        </div>
        <div className="mt-0.5 text-[0.62rem] text-white/60" style={{ fontFamily: "Inter, Noto Sans Thai, sans-serif" }}>{day.label}</div>
      </div>

      {/* exploration tracker */}
      <div className={`absolute left-[28px] ${touch ? "top-[64px]" : "top-[74px]"} w-[190px] border-l-2 border-[#f0743e] bg-[#080e0f]/55 px-3 py-2.5 backdrop-blur-sm max-sm:left-[15px] max-sm:w-[165px]`}>
        <div className="flex items-baseline justify-between text-[0.5rem] uppercase tracking-[0.18em] text-white/45">
          <span style={{ letterSpacing: 0, fontFamily: "Inter, Noto Sans Thai, sans-serif", fontSize: "0.68rem" }}>สำรวจแล้ว</span>
          <strong className="text-[0.8rem] tracking-widest text-white">
            {done.length}/{POIS.length}
          </strong>
        </div>
        {target ? (
          <div className="mt-2 flex items-center gap-2.5">
            <div className="relative h-9 w-9 shrink-0 rounded-full border border-white/25">
              <div
                className="absolute inset-0 flex items-center justify-center text-[#f0743e]"
                style={{ transform: `rotate(${(-rel * 180) / Math.PI}deg)` }}
              >
                <svg width="16" height="22" viewBox="0 0 16 22" fill="currentColor">
                  <path d="M8 0 L16 21 L8 16 L0 21 Z" />
                </svg>
              </div>
            </div>
            <div className="min-w-0 text-[0.62rem] leading-tight">
              <div className="truncate text-white/90" style={{ fontFamily: "Inter, Noto Sans Thai, sans-serif" }}>
                {target.name}
              </div>
              <div className="mt-0.5 tracking-widest text-white/45">
                {Math.round(best)} ม. {vertical > 4 ? "▲" : vertical < -4 ? "▼" : ""}
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-2 text-[0.7rem] text-emerald-300" style={{ fontFamily: "Inter, Noto Sans Thai, sans-serif" }}>
            ✓ สำรวจครบทุกจุดแล้ว!
          </div>
        )}
      </div>

      {/* flight panel */}
      {st.flying && (
        <div className={`absolute left-1/2 -translate-x-1/2 ${touch ? "bottom-[12px]" : "bottom-[78px]"} w-[260px] border border-[#f0743e]/40 bg-[#080e0f]/65 px-4 py-2.5 backdrop-blur-sm`}>
          <div className="flex items-baseline justify-between text-[0.52rem] uppercase tracking-[0.2em] text-[#ffd2b9]">
            <span style={{ letterSpacing: 0, fontFamily: "Inter, Noto Sans Thai, sans-serif", fontSize: "0.68rem" }}>โหมดบิน · ความเร็ว</span>
            <strong className="text-[0.85rem] tracking-widest text-white">{s.fly.toFixed(1)} m/s</strong>
          </div>
          <div className="mt-2 h-1 w-full bg-white/10">
            <div className="h-full bg-[#f0743e]" style={{ width: `${flyPct}%` }} />
          </div>
          <div className="mt-1.5 flex justify-between text-[0.5rem] tracking-widest text-white/40">
            <span>NOW {spd.toFixed(1)}</span>
            <span>ALT {st.y.toFixed(0)} m</span>
          </div>
          {s.hints && !touch && (
            <div className="mt-2 border-t border-white/10 pt-1.5 text-center text-[0.62rem] text-white/55" style={{ fontFamily: "Inter, Noto Sans Thai, sans-serif" }}>
              SPACE ขึ้น · SHIFT ลง · Q/E หรือ ล้อเมาส์ = ความเร็ว · V เร่ง
            </div>
          )}
        </div>
      )}

      {/* POI toast */}
      {toast && (
        <div
          key={toast.key}
          className="gx-pop absolute left-1/2 top-[84px] w-[min(380px,90vw)] border border-emerald-300/40 bg-[#07100e]/85 px-4 py-3 text-center backdrop-blur-md"
        >
          <div className="text-[0.7rem] text-emerald-300" style={{ fontFamily: "Inter, Noto Sans Thai, sans-serif" }}>
            ค้นพบจุดสำรวจ · {done.length}/{POIS.length}
          </div>
          <div className="mt-1 text-lg text-white" style={{ fontFamily: "Inter, Noto Sans Thai, sans-serif" }}>
            {toast.poi.icon} {toast.poi.name}
          </div>
          <div className="mt-0.5 text-[0.72rem] text-white/60" style={{ fontFamily: "Inter, Noto Sans Thai, sans-serif" }}>
            {toast.poi.desc}
          </div>
        </div>
      )}
    </div>
  );
}
