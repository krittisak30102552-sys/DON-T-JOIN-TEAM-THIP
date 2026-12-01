# Gorge Reborn — BSP Web Game
https://krittisak30102552-sys.github.io/DON-T-JOIN-TEAM-THIP/
เว็บเกม 3D มุมมองบุคคลที่หนึ่งสำหรับสำรวจแมพ Source Engine `cp_gorge_reborn_rc3c.bsp` บนเบราว์เซอร์

## ฟีเจอร์

- แปลง Valve BSP v20 เป็น geometry ที่เบราว์เซอร์โหลดได้
- geometry จาก brush และ displacement ของแมพจริง
- แสงจาก lightmap ใน BSP พร้อม texture จริงจาก TF2 จำนวน 212 ภาพ
- โมเดลตกแต่ง 219 แบบ วางแบบ instancing รวม 2,237 ชิ้นตามตำแหน่งใน BSP
- ระบบเดิน วิ่ง กระโดด บิน ปรับความเร็ว และ collision ด้วย BVH
- RTX-style GTAO แบบ depth-aware, bloom เฉพาะส่วนสว่าง และเงาดวงอาทิตย์ติดตามผู้เล่น
- UI ตั้งค่า, HUD, pause, respawn, touch controls ที่ย้ายตำแหน่งได้ และรองรับมือถือ
- วงจรกลางวัน–กลางคืน, เสียงบรรยากาศ/เสียงเดิน, จุดสำรวจ และพื้นที่ Sky Deck ใหม่
- ประตู TF2 อัตโนมัติพร้อม dynamic collision และแสงพร็อพจาก ambient cubes ของ BSP

> Team Fortress 2 และ assets ที่เกี่ยวข้องเป็นทรัพย์สินของ Valve Corporation โปรเจกต์แฟนเมดนี้ไม่ได้เกี่ยวข้องหรือได้รับการรับรองจาก Valve ผู้พัฒนาที่สร้าง assets ใหม่ต้องมี Team Fortress 2 ในบัญชีของตนเอง

## เริ่มเล่น

ต้องใช้ Node.js 20.19+ หรือ 22.12+

```bash
npm install
npm run dev
```

เปิด URL ที่ Vite แสดง จากนั้นกด **เข้าแมพ**

| ปุ่ม | การควบคุม |
| --- | --- |
| `W A S D` | เดิน |
| เมาส์ | มอง |
| `Shift` | วิ่ง / บินลง |
| `Space` | กระโดด / บินขึ้น |
| `F` | เปิด–ปิดโหมดบิน |
| `Q / E` หรือวงล้อเมาส์ | ลด–เพิ่มความเร็วบิน |
| `V` | เร่งบิน (กดค้าง) |
| `M` | เปิดจุดสำรวจ / เทเลพอร์ต |
| `G` | เปิด–ปิด RTX FX |
| `R` | กลับจุดเกิด |
| `Esc` | ปลดเมาส์/พัก |

## Build

```bash
npm run build
npm run preview
```

## แปลง BSP ใหม่

ตัวแปลงอยู่ที่ `tools/export_bsp.py` และใช้ [`bsp_tool`](https://pypi.org/project/bsp-tool/)

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm run export:map
```

ผลลัพธ์ที่เว็บใช้จะอยู่ใน `public/maps/` ไฟล์ `.bin` เก็บ triangle stream ส่วน `.json` เก็บ metadata, material groups, bounds และ spawn point

## ดึงเฉพาะ TF2 assets ที่แมพใช้ (Windows)

ไม่ควรอัปโหลด VPK ทั้งก้อน เพราะไฟล์ใหญ่มากและเป็น asset ของ Valve ตัว extractor จะอ่าน BSP, static props และ material dependencies แล้วคัดเฉพาะไฟล์ที่แมพนี้อ้างถึง

1. ติดตั้ง Python 3 และเลือก **Add Python to PATH**
2. ดับเบิลคลิก `extract_tf2_assets.bat`
3. ถ้าหาเกมอัตโนมัติไม่เจอ ให้วาง path โฟลเดอร์ `Team Fortress 2\tf`
4. รอจนได้ `tf2_assets_for_gorge.zip`
5. ส่ง ZIP ผ่านแชตโดยตรง ไม่ต้อง commit ลง public GitHub

สามารถระบุ path ตั้งแต่เปิดได้ด้วย:

```bat
extract_tf2_assets.bat "D:\SteamLibrary\steamapps\common\Team Fortress 2\tf"
```

ตัว extractor ไม่แก้ไขไฟล์เกม โดยจะอ่าน `tf2_textures_dir.vpk`, `tf2_misc_dir.vpk` และ numbered chunks ที่เกี่ยวข้องเท่านั้น

หลังแตก ZIP ไว้เป็นโฟลเดอร์ `tf2_assets_for_gorge/` สามารถสร้าง web assets ใหม่ได้ด้วย:

```bash
npm run export:map
npm run build:assets
```

คำสั่งนี้แปลง VTF เป็น WebP ขนาดเหมาะกับเว็บ แปลง MDL/VVD/VTX เป็น geometry stream และสร้าง material manifests ใน `public/tf2/` โดย raw assets จะถูก `.gitignore` ไว้
