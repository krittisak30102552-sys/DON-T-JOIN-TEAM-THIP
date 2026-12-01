import { useEffect, useState } from "react";
import { POIS } from "../systems/poi";
import { resetDiscovered, useDiscovered } from "../systems/store";
import { GX } from "../systems/gx";
import { teleportTo } from "./actions";
import { Btn } from "./primitives";

export function PoiPanel() {
  const done = useDiscovered();
  const [pos, setPos] = useState(() => GX().state());
  useEffect(() => {
    const id = setInterval(() => setPos(GX().state()), 500);
    return () => clearInterval(id);
  }, []);

  const pct = Math.round((done.length / POIS.length) * 100);
  const list = [...POIS].sort((a, b) => {
    const da = Math.hypot(a.x - pos.x, a.z - pos.z);
    const db = Math.hypot(b.x - pos.x, b.z - pos.z);
    return da - db;
  });

  return (
    <div className="space-y-4">
      <div className="border border-white/10 bg-white/[0.03] p-4">
        <div className="mb-2 flex items-baseline justify-between font-['Chakra_Petch']">
          <span className="text-[0.7rem] uppercase tracking-[0.2em] text-white/55">สำรวจแล้ว</span>
          <strong className="text-xl tracking-wider text-white">
            {done.length}
            <span className="text-white/40"> / {POIS.length}</span>
          </strong>
        </div>
        <div className="h-1.5 w-full bg-white/10">
          <div className="h-full bg-gradient-to-r from-[#f0743e] to-[#62d6ff] transition-all" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-3 text-[0.72rem] leading-relaxed text-white/50">
          เดินเข้าใกล้ลำแสงเพื่อปลดล็อกจุดสำรวจ สีส้ม = พื้นที่เดิมของแมพ · สีฟ้า = พื้นที่ขยายใหม่ · สีเขียว = สำรวจแล้ว
        </p>
      </div>

      <ul className="space-y-2">
        {list.map((p) => {
          const ok = done.includes(p.id);
          const d = Math.round(Math.hypot(p.x - pos.x, p.z - pos.z, (p.y - pos.y) * 0.5));
          return (
            <li
              key={p.id}
              className={`flex items-center gap-3 border p-3 transition-colors ${
                ok ? "border-emerald-400/30 bg-emerald-400/[0.05]" : "border-white/10 bg-white/[0.03]"
              }`}
            >
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center border text-xl ${
                  ok ? "border-emerald-400/50 text-emerald-300" : p.kind === "new" ? "border-cyan-300/50 text-cyan-200" : "border-[#f0743e]/50 text-[#f0743e]"
                }`}
              >
                {p.icon}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-[0.88rem] text-white">{p.name}</strong>
                  {p.kind === "new" && (
                    <span className="border border-cyan-300/40 px-1.5 py-px font-['Chakra_Petch'] text-[0.58rem] tracking-widest text-cyan-200">
                      NEW
                    </span>
                  )}
                  {ok && <span className="text-[0.7rem] text-emerald-300">✓ สำรวจแล้ว</span>}
                </div>
                <p className="mt-0.5 text-[0.72rem] leading-snug text-white/50">{p.desc}</p>
                {pos.ready && <span className="font-['Chakra_Petch'] text-[0.62rem] tracking-widest text-white/35">ห่าง ~{d} ม.</span>}
              </div>
              <button
                type="button"
                onClick={() => teleportTo(p)}
                className="shrink-0 border border-white/25 bg-white/[0.06] px-3 py-2 font-['Chakra_Petch'] text-[0.68rem] font-semibold tracking-wider text-white transition-colors hover:border-[#f0743e] hover:bg-[#f0743e]/20"
              >
                ไปที่นี่
              </button>
            </li>
          );
        })}
      </ul>
      <Btn variant="danger" onClick={resetDiscovered}>
        ⟲ รีเซ็ตความคืบหน้าการสำรวจ
      </Btn>
    </div>
  );
}
