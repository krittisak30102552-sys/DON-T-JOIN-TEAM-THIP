import { Kbd, Section } from "./primitives";

const PC: [string[], string][] = [
  [["W", "A", "S", "D"], "เดิน"],
  [["เมาส์"], "มองรอบตัว"],
  [["Space"], "กระโดด · ในโหมดบิน = บินขึ้น"],
  [["Shift"], "วิ่ง · ในโหมดบิน = บินลง"],
  [["F"], "เปิด / ปิดโหมดบิน"],
  [["Q", "E"], "ลด / เพิ่มความเร็วบิน (หรือเลื่อนล้อเมาส์)"],
  [["V"], "เร่งบิน (กดค้าง)"],
  [["M"], "เปิดรายการจุดสำรวจ / เทเลพอร์ต"],
  [["G"], "เปิด / ปิด RTX FX"],
  [["R"], "เกิดใหม่ที่จุดเริ่มต้น"],
  [["Esc"], "หยุดเกม / เปิดเมนู"],
];

const MOBILE: [string, string][] = [
  ["จอยสติ๊กซ้าย", "เดิน / บินไปข้างหน้า-ข้าง (ดันไกล = เร็วขึ้น)"],
  ["ลากนิ้วบนจอ", "หมุนกล้อง"],
  ["▲", "กระโดด · ในโหมดบิน = บินขึ้น"],
  ["▼", "บินลง (ขึ้นเฉพาะตอนบิน)"],
  ["✈", "เปิด / ปิดโหมดบิน"],
  ["⚡", "วิ่ง (แตะค้างสถานะ) · ในโหมดบิน = ปุ่มเร่งบิน"],
  ["🧭", "จุดสำรวจ / เทเลพอร์ต"],
  ["II", "หยุดเกม / เมนู"],
];

export function ControlsHelp() {
  return (
    <div className="space-y-4">
      <Section title="คอมพิวเตอร์ / Keyboard + Mouse" icon="⌨">
        <ul className="space-y-2">
          {PC.map(([keys, d]) => (
            <li key={d} className="flex items-center justify-between gap-4 border-b border-white/5 pb-2 text-[0.8rem] text-white/80">
              <span className="flex flex-wrap gap-1">
                {keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </span>
              <span className="text-right">{d}</span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="มือถือ / Touch" icon="📱">
        <ul className="space-y-2">
          {MOBILE.map(([k, d]) => (
            <li key={k} className="flex items-center justify-between gap-4 border-b border-white/5 pb-2 text-[0.8rem] text-white/80">
              <Kbd>{k}</Kbd>
              <span className="text-right">{d}</span>
            </li>
          ))}
        </ul>
        <p className="text-[0.72rem] leading-relaxed text-white/50">
          เข้าที่ ตั้งค่า → ปุ่มควบคุม เพื่อย้ายตำแหน่งและปรับขนาดปุ่มได้ตามถนัด
        </p>
      </Section>
      <Section title="เคล็ดลับ" icon="💡">
        <ul className="list-disc space-y-1.5 pl-5 text-[0.78rem] leading-relaxed text-white/70">
          <li>
            ยืนบนแท่นเรืองแสงสีฟ้า <b className="text-white">Sky Lift</b> ใกล้จุดยึดกลางแมพ (ถัดไปทางเหนือประมาณ 10 ม.) เพื่อลอยขึ้นไปยัง Sky Deck
          </li>
          <li>เดินตามลำแสงสีส้ม/ฟ้าบนท้องฟ้าเพื่อหาจุดสำรวจ ลำแสงสีเขียวคือจุดที่สำรวจแล้ว</li>
          <li>กลางคืนจะมองเห็นดาว พระจันทร์ และลำแสงชัดขึ้น ลองปรับเวลาในเมนูตั้งค่า</li>
        </ul>
      </Section>
    </div>
  );
}
