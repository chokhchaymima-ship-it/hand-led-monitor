# Hand Tracking LED Control & Realtime Supabase Dashboard

ระบบควบคุมความสว่างหลอด LED บน Arduino Uno (ขา 2–6) ด้วยการวัดระยะห่างระหว่าง **นิ้วโป้งและนิ้วชี้** ผ่านกล้องเว็บแคม + MediaPipe พร้อมบันทึกข้อมูลสถานะเปิด/ปิด ความสว่าง (%) วันเดือนปี และเวลา ลงใน **Supabase** เพื่อแสดงเป็นกราฟเรียลไทม์บน **GitHub Pages**

## โครงสร้างไฟล์
- `hand_tracking.py` — โค้ดตรวจจับมือต้นฉบับ
- `hand_led_pwm.py` — โค้ดควบคุม LED (กางนิ้ว = สว่างมาก, หุบนิ้ว = สว่างน้อย) + ส่งค่าไป Arduino Uno (`COM4`) + บันทึกข้อมูลขึ้น Supabase
- `supabase_logger.py` — ตัวส่งข้อมูลสถานะ (`ON`/`OFF`), ความสว่าง (`%`), `PWM`, วันเดือนปี และเวลา ไปยัง Supabase แบบ Background Thread (ไม่หน่วงกล้อง)
- `led_pwm_serial/led_pwm_serial.ino` — โค้ด Arduino Uno ควบคุม LED ขา `2–6` ด้วย Software PWM
- `supabase_setup.sql` — คำสั่ง SQL สำหรับสร้างตาราง `led_logs`, ตั้งค่า RLS และเปิด Realtime
- `supabase_config.example.json` — ตัวอย่างไฟล์ตั้งค่า Supabase สำหรับฝั่ง Python (`คัดลอกเป็น supabase_config.json` แล้วใส่ค่าจริง)
- `docs/` — เว็บไซต์ Dashboard กราฟเรียลไทม์สำหรับ GitHub Pages (`index.html`, `style.css`, `app.js`, `config.js`)

## ขั้นตอนการใช้งานกับ Supabase และเว็บไซต์
1. **สร้างโปรเจกต์ใน Supabase** แล้วเปิด **SQL Editor** นำโค้ดจากไฟล์ `supabase_setup.sql` ไปวางและกด Run
2. ไปที่ **Project Settings → API** แล้วคัดลอก **Project URL** และ **Anon / Publishable Key**
3. **ฝั่ง Python (บันทึกข้อมูล):** เปิดไฟล์ `supabase_config.json` แล้วใส่ `supabase_url` และ `supabase_key` ให้เรียบร้อย
4. **ฝั่งเว็บไซต์ (ดูกราฟเรียลไทม์):** เปิดลิงก์ GitHub Pages แล้วกดปุ่ม **"ตั้งค่า Supabase"** เพื่อกรอก Project URL และ Anon Key (หรือกรอกใน `docs/config.js` แล้ว push ขึ้น GitHub)
5. รันโปรแกรม Python เพื่อเริ่มใช้งาน:
   ```powershell
   C:\Users\Administrator\Desktop\SSS\.venv\Scripts\python.exe c:\Users\Administrator\Desktop\KON\hand_led_pwm.py
   ```

