import math
import sys
import time
import cv2
import mediapipe as mp
from supabase_logger import SupabaseLedLogger

try:
    import serial
    from serial.tools import list_ports
except ImportError:
    serial = None
    list_ports = None

# --- ส่วนตั้งค่า (Configuration) ---

# ตั้งค่าการเชื่อมต่อ Serial กับ Arduino / ESP32
SERIAL_PORT = "COM4"   # พอร์ตของบอร์ด (เช่น COM4 หรือตั้งเป็น None เพื่อค้นหาอัตโนมัติ)
BAUD_RATE = 9600       # ความเร็วการสื่อสาร (ต้องตรงกับโค้ดบนบอร์ด)
SEND_INTERVAL = 0.05   # ส่งค่าทุกๆ 0.05 วินาที เพื่อไม่ให้ข้อมูลล้น Serial Buffer

# ช่วงระยะห่างระหว่างปลายนิ้วโป้งและนิ้วชี้ (หน่วย: พิกเซล)
MIN_DIST = 30          # ชิดกัน (ค่าน้อยกว่าหรือเท่ากับนี้ = สว่างน้อยสุด)
MAX_DIST = 220         # ห่างกัน (ค่ามากกว่าหรือเท่ากับนี้ = สว่างมากสุด)

# ช่วงค่า PWM สำหรับความสว่าง LED (0 = ดับ/สว่างน้อยสุด, 255 = สว่างมากสุด)
MIN_PWM = 0
MAX_PWM = 255

# เชื่อมต่อ Serial (ถ้ายังไม่ต่อบอร์ด โปรแกรมยังรันทดสอบบนหน้าจอได้)
ser = None
if serial is None:
    print("คำเตือน: ยังไม่ได้ติดตั้ง pyserial (ติดตั้งด้วย: pip install pyserial)")
    print("โปรแกรมจะทำงานในโหมดจำลองบนหน้าจอเท่านั้น")
else:
    try:
        ser = serial.Serial(SERIAL_PORT, BAUD_RATE, timeout=1)
        time.sleep(2)  # รอบอร์ดรีเซ็ตหลังเปิดพอร์ต Serial
        print(f"เชื่อมต่อบอร์ดสำเร็จที่ {SERIAL_PORT}")
    except serial.SerialException as e:
        print(f"คำเตือน: ไม่สามารถเชื่อมต่อ {SERIAL_PORT} ได้ ({e})")
        print("โปรแกรมจะทำงานในโหมดจำลองบนหน้าจอเท่านั้น")

# เชื่อมต่อตัวบันทึกข้อมูล Supabase (ไม่หน่วงเฟรมเรตกล้อง)
db_logger = SupabaseLedLogger()

# เรียกใช้ฟังก์ชันตรวจจับมือ
mp_hands = mp.solutions.hands
mp_drawing = mp.solutions.drawing_utils
mp_drawing_styles = mp.solutions.drawing_styles

# กำหนดค่าโมเดล AI (ใช้ 1 มือเพื่อควบคุม LED ได้แม่นยำ)
hands = mp_hands.Hands(
    static_image_mode=False,
    max_num_hands=1,
    min_detection_confidence=0.7,
    min_tracking_confidence=0.7
)


def map_range(value, in_min, in_max, out_min, out_max):
    """แปลงค่าจากช่วงหนึ่งไปยังอีกช่วงหนึ่ง พร้อมจำกัดขอบเขตไม่ให้เกินช่วง"""
    clamped = max(in_min, min(value, in_max))
    ratio = (clamped - in_min) / (in_max - in_min)
    return int(out_min + ratio * (out_max - out_min))


# --- เริ่มการทำงานกับกล้อง ---
# ใช้ CAP_DSHOW บน Windows เพื่อเปิดกล้องได้รวดเร็วขึ้น
if sys.platform == "win32":
    cap = cv2.VideoCapture(0, cv2.CAP_DSHOW)
    if not cap.isOpened():
        cap = cv2.VideoCapture(0)
else:
    cap = cv2.VideoCapture(0)
print("ระบบกำลังทำงาน... กดปุ่ม 'q' เพื่อออกจากโปรแกรม")

last_sent_time = 0.0
last_pwm = -1
current_pwm = 0

try:
    while cap.isOpened():
        success, image = cap.read()
        if not success:
            print("ไม่สามารถรับภาพจากกล้องได้")
            continue

        # กลับภาพซ้าย-ขวา (Mirror) ก่อนวาดข้อความ เพื่อให้ตัวหนังสืออ่านได้ปกติ
        image = cv2.flip(image, 1)
        h, w, _ = image.shape

        # เตรียมภาพและส่งให้ AI ประมวลผล
        image.flags.writeable = False
        image_rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        results = hands.process(image_rgb)
        image.flags.writeable = True

        if results.multi_hand_landmarks:
            hand_landmarks = results.multi_hand_landmarks[0]

            # วาดโครงกระดูกมือ
            mp_drawing.draw_landmarks(
                image,
                hand_landmarks,
                mp_hands.HAND_CONNECTIONS,
                mp_drawing_styles.get_default_hand_landmarks_style(),
                mp_drawing_styles.get_default_hand_connections_style()
            )

            # ดึงพิกัดปลายนิ้วโป้ง (จุดที่ 4) และปลายนิ้วชี้ (จุดที่ 8)
            thumb_tip = hand_landmarks.landmark[4]
            index_tip = hand_landmarks.landmark[8]

            x1, y1 = int(thumb_tip.x * w), int(thumb_tip.y * h)
            x2, y2 = int(index_tip.x * w), int(index_tip.y * h)
            cx, cy = (x1 + x2) // 2, (y1 + y2) // 2

            # คำนวณระยะห่างระหว่างปลายนิ้วโป้งและนิ้วชี้
            distance = math.hypot(x2 - x1, y2 - y1)

            # แปลงระยะห่างเป็นค่า PWM (ชิดกัน = สว่างน้อย, ห่างกัน = สว่างมาก)
            current_pwm = map_range(distance, MIN_DIST, MAX_DIST, MIN_PWM, MAX_PWM)

            # วาดจุดและเส้นเชื่อมระหว่างนิ้วโป้งกับนิ้วชี้
            cv2.circle(image, (x1, y1), 10, (255, 0, 255), cv2.FILLED)
            cv2.circle(image, (x2, y2), 10, (255, 0, 255), cv2.FILLED)
            cv2.line(image, (x1, y1), (x2, y2), (255, 0, 255), 3)
            cv2.circle(image, (cx, cy), 8, (0, 255, 255), cv2.FILLED)

            # ส่งค่า PWM ไปยังบอร์ดเมื่อค่าเปลี่ยนและครบช่วงเวลาที่กำหนด
            now = time.time()
            if ser is not None and current_pwm != last_pwm and (now - last_sent_time) >= SEND_INTERVAL:
                ser.write(f"{current_pwm}\n".encode("utf-8"))
                last_pwm = current_pwm
                last_sent_time = now

            cv2.putText(
                image,
                f"Distance: {int(distance)} px",
                (20, 45),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.8,
                (255, 255, 0),
                2
            )

        # แสดงแถบความสว่าง LED และสถานะจำลองบนหน้าจอ
        brightness_pct = 0 if current_pwm <= 0 else max(1, round((current_pwm / MAX_PWM) * 100))
        db_logger.log_if_needed(brightness_pct, current_pwm)

        bar_top, bar_bottom = 120, 370
        bar_fill = int(bar_bottom - (current_pwm / MAX_PWM) * (bar_bottom - bar_top))

        cv2.rectangle(image, (30, bar_top), (65, bar_bottom), (0, 255, 0), 2)
        cv2.rectangle(image, (30, bar_fill), (65, bar_bottom), (0, 255, 0), cv2.FILLED)
        cv2.putText(
            image,
            f"LED: {brightness_pct}% (PWM: {current_pwm})",
            (20, 85),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.8,
            (0, 255, 0),
            2
        )
        serial_status = f"Serial: {SERIAL_PORT} OK" if ser is not None else "Serial: Simulation Only"
        serial_color = (0, 255, 0) if ser is not None else (0, 165, 255)
        cv2.putText(
            image,
            serial_status,
            (20, h - 45),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.6,
            serial_color,
            2
        )
        sb_color = (0, 255, 0) if db_logger.enabled and not db_logger.last_error else (0, 165, 255)
        cv2.putText(
            image,
            db_logger.status_text,
            (20, h - 18),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.6,
            sb_color,
            2
        )

        # วาดหลอด LED จำลองมุมขวาบน เพื่อดูระดับความสว่างบนหน้าจอได้ทันที
        led_color = (0, current_pwm, current_pwm)  # สีเหลืองสว่างขึ้นตามค่า PWM
        cv2.circle(image, (w - 60, 60), 28, led_color, cv2.FILLED)
        cv2.circle(image, (w - 60, 60), 28, (255, 255, 255), 2)

        cv2.imshow("Hand Tracking - LED Brightness Control (Press q to quit)", image)

        if cv2.waitKey(5) & 0xFF == ord("q"):
            break

finally:
    # ปิด LED, บันทึกสถานะปิดไปยัง Supabase และคืนทรัพยากรอย่างปลอดภัย
    db_logger.close()
    if ser is not None:
        try:
            ser.write(b"0\n")
        except serial.SerialException:
            pass
        ser.close()
    hands.close()
    cap.release()
    cv2.destroyAllWindows()
    print("จบการทำงาน")

