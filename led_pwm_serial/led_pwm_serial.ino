// โค้ดสำหรับ Arduino Uno รับค่า PWM (0-255) ผ่าน Serial เพื่อปรับความสว่าง LED ขา 2-6
// ใช้ Software PWM เพื่อปรับความสว่างได้ทุกขา (รวมถึงขา 2 และ 4 ที่ไม่มี Hardware PWM)

const int LED_PINS[] = {2, 3, 4, 5, 6};
const int NUM_LEDS = sizeof(LED_PINS) / sizeof(LED_PINS[0]);
const unsigned long PWM_PERIOD_US = 10000UL;  // ความถี่ 100 Hz (ไม่กระพริบ)

int pwmValue = 0;
int lastLedState = LOW;
unsigned long cycleStart = 0;
String inputBuffer = "";

void setAllLeds(int state) {
  if (state == lastLedState) {
    return;
  }
  for (int i = 0; i < NUM_LEDS; i++) {
    digitalWrite(LED_PINS[i], state);
  }
  lastLedState = state;
}

void setup() {
  Serial.begin(9600);
  for (int i = 0; i < NUM_LEDS; i++) {
    pinMode(LED_PINS[i], OUTPUT);
    digitalWrite(LED_PINS[i], LOW);
  }
  cycleStart = micros();
}

void loop() {
  // 1. อ่านค่า PWM (0-255) ที่ส่งมาจาก Python ผ่าน Serial
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '\n') {
      inputBuffer.trim();
      if (inputBuffer.length() > 0) {
        pwmValue = constrain(inputBuffer.toInt(), 0, 255);
      }
      inputBuffer = "";
    } else if (isDigit(c)) {
      inputBuffer += c;
    }
  }

  // 2. ควบคุมความสว่างแบบ Software PWM ให้ขา 2, 3, 4, 5, 6 พร้อมกัน
  unsigned long now = micros();
  if (now - cycleStart >= PWM_PERIOD_US) {
    cycleStart += PWM_PERIOD_US;
    if (now - cycleStart >= PWM_PERIOD_US) {
      cycleStart = now;
    }
  }

  if (pwmValue <= 0) {
    setAllLeds(LOW);
  } else if (pwmValue >= 255) {
    setAllLeds(HIGH);
  } else {
    unsigned long onTime = ((unsigned long)pwmValue * PWM_PERIOD_US) / 255UL;
    setAllLeds(((now - cycleStart) < onTime) ? HIGH : LOW);
  }
}
