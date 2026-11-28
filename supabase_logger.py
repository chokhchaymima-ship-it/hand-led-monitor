from datetime import datetime
import json
import os
import queue
import threading
import time
import urllib.error
import urllib.request


class SupabaseLedLogger:
    """ส่งบันทึกสถานะเปิด/ปิดและความสว่าง LED (%) ไปยัง Supabase แบบไม่หน่วงกล้อง"""

    def __init__(self, config_path=None):
        base_dir = os.path.dirname(os.path.abspath(__file__))
        self.config_path = config_path or os.path.join(base_dir, "supabase_config.json")

        cfg = self._load_config()
        self.supabase_url = os.environ.get("SUPABASE_URL", cfg.get("supabase_url", "")).strip().rstrip("/")
        self.supabase_key = os.environ.get("SUPABASE_KEY", cfg.get("supabase_key", "")).strip()
        self.table = cfg.get("table", "led_logs").strip() or "led_logs"
        self.min_log_interval_sec = float(cfg.get("min_log_interval_sec", 1.0))
        self.min_pct_change = int(cfg.get("min_pct_change", 5))

        self.enabled = (
            self.supabase_url.startswith("http")
            and "YOUR_PROJECT_ID" not in self.supabase_url
            and bool(self.supabase_key)
            and "YOUR_SUPABASE" not in self.supabase_key
        )

        self._queue = queue.Queue(maxsize=200)
        self._stop_event = threading.Event()
        self._worker = None
        self._last_logged_status = None
        self._last_logged_pct = None
        self._last_log_mono = 0.0
        self.status_text = "Supabase: Ready" if self.enabled else "Supabase: Not Configured"
        self.last_error = None

        if self.enabled:
            self._worker = threading.Thread(target=self._run_worker, daemon=True)
            self._worker.start()
            print(f"เปิดใช้งานบันทึกข้อมูลไปยัง Supabase ({self.table})")
        else:
            print("คำเตือน: ยังไม่ได้ตั้งค่า supabase_config.json (ข้ามการบันทึกขึ้น Supabase)")

    def _load_config(self):
        if not os.path.exists(self.config_path):
            return {}
        try:
            with open(self.config_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError) as exc:
            print(f"คำเตือน: อ่านไฟล์ {self.config_path} ไม่สำเร็จ ({exc})")
            return {}

    def _build_payload(self, brightness_pct, pwm_value):
        now_dt = datetime.now().astimezone()
        clamped_pct = max(0, min(100, int(brightness_pct)))
        clamped_pwm = max(0, min(255, int(pwm_value)))
        return {
            "status": "ON" if clamped_pct > 0 else "OFF",
            "brightness_pct": clamped_pct,
            "pwm_value": clamped_pwm,
            "log_date": now_dt.strftime("%Y-%m-%d"),
            "log_time": now_dt.strftime("%H:%M:%S"),
            "created_at": now_dt.isoformat(),
        }

    def log_if_needed(self, brightness_pct, pwm_value):
        """บันทึกทันทีเมื่อไฟเปิด/ปิด หรือเมื่อความสว่างเปลี่ยนเกินเกณฑ์และครบช่วงเวลา"""
        if not self.enabled:
            return

        clamped_pct = max(0, min(100, int(brightness_pct)))
        status = "ON" if clamped_pct > 0 else "OFF"
        now_mono = time.monotonic()

        is_state_transition = self._last_logged_status != status
        is_significant_change = (
            self._last_logged_pct is None
            or (
                abs(clamped_pct - self._last_logged_pct) >= self.min_pct_change
                and (now_mono - self._last_log_mono) >= self.min_log_interval_sec
            )
        )

        if not (is_state_transition or is_significant_change):
            return

        payload = self._build_payload(clamped_pct, pwm_value)
        self._enqueue(payload)
        self._last_logged_status = status
        self._last_logged_pct = clamped_pct
        self._last_log_mono = now_mono

    def _enqueue(self, payload):
        try:
            self._queue.put_nowait(payload)
        except queue.Full:
            try:
                self._queue.get_nowait()
                self._queue.put_nowait(payload)
            except queue.Empty:
                pass

    def _send_record(self, payload):
        endpoint = f"{self.supabase_url}/rest/v1/{self.table}"
        body = json.dumps(payload).encode("utf-8")
        headers = {
            "apikey": self.supabase_key,
            "Authorization": f"Bearer {self.supabase_key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        }
        req = urllib.request.Request(endpoint, data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                if 200 <= resp.status < 300:
                    self.status_text = f"Supabase: Sent {payload['status']} {payload['brightness_pct']}%"
                    self.last_error = None
                else:
                    self.status_text = f"Supabase: HTTP {resp.status}"
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="ignore")[:120]
            self.last_error = f"HTTP {exc.code}: {err_body}"
            self.status_text = f"Supabase: Error {exc.code}"
            print(f"Supabase error: {self.last_error}")
        except urllib.error.URLError as exc:
            self.last_error = str(exc.reason)
            self.status_text = "Supabase: Offline"
            print(f"Supabase connection error: {self.last_error}")

    def _run_worker(self):
        while not (self._stop_event.is_set() and self._queue.empty()):
            try:
                item = self._queue.get(timeout=0.2)
            except queue.Empty:
                continue
            if item is None:
                self._queue.task_done()
                break
            self._send_record(item)
            self._queue.task_done()

    def close(self):
        """ส่งสถานะ OFF สุดท้าย (ถ้าไฟเปิดค้างอยู่) และรอส่งข้อมูลที่ค้างในคิว"""
        if not self.enabled:
            return
        if self._last_logged_status == "ON":
            self._enqueue(self._build_payload(0, 0))
            self._last_logged_status = "OFF"
            self._last_logged_pct = 0
        self._stop_event.set()
        self._enqueue(None)
        if self._worker is not None:
            self._worker.join(timeout=2.5)

