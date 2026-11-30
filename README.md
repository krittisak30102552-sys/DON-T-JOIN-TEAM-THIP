# Gorge Reborn — BSP Web Game

เว็บเกม 3D มุมมองบุคคลที่หนึ่งสำหรับสำรวจแมพ Source Engine `cp_gorge_reborn_rc3c.bsp` บนเบราว์เซอร์

## ฟีเจอร์

- แปลง Valve BSP v20 เป็น geometry ที่เบราว์เซอร์โหลดได้
- geometry จาก brush และ displacement ของแมพจริง
- แสงจาก lightmap ใน BSP และ procedural materials สำหรับ texture ที่ไม่มีในไฟล์แมพ
- ระบบเดิน วิ่ง กระโดด มองด้วยเมาส์ และ collision ด้วย BVH
- HUD, loading screen, pause และ respawn

> ไฟล์ BSP มี geometry และไฟล์ custom บางส่วน แต่ไม่ได้รวม stock assets ของ Team Fortress 2 ทั้งหมด จึงใช้ procedural materials แทน texture/prop ของเกมต้นฉบับที่ไม่ได้ถูก pack มาในแมพ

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
| `Shift` | วิ่ง |
| `Space` | กระโดด |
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
