# Hardware Firmware Integration Guide — Smart Health Monitor Wrist Module

> **Audience:** Hardware/firmware developer building the ESP32-based wrist device  
> **Goal:** Everything needed to send sensor data from the wrist module to the backend

---

## Context

The Smart Health Monitor backend already has a fully functional **POST /ingest** endpoint designed for device data. The backend handles storage, real-time WebSocket broadcast, AI analysis, and alerting — the firmware's only job is to **read sensors, format JSON, and HTTP POST it**. This guide covers the exact protocol, payload format, timing, error handling, and security the firmware must implement.

---

## 1. Hardware Reference

| Component | Role | Interface |
|-----------|------|-----------|
| **ESP32-S3** | MCU + WiFi/BLE + optional LTE modem | — |
| **MAX30102** | Heart rate + SpO2 (PPG sensor) | I2C |
| **DS18B20** | Skin temperature | 1-Wire |
| **MPU6050** | Accelerometer/gyroscope (motion + step counting) | I2C |
| **LiPo battery** | Power (target 24h+ runtime) | ADC for voltage monitoring |

---

## 2. Backend Endpoint Specification

### 2.1 URL & Method

```
POST /ingest
Content-Type: application/json
```

| Environment | Base URL |
|-------------|----------|
| Dev (device on same LAN) | `http://<host-IP>:4000/ingest` |
| Production (behind nginx) | `https://your-domain.com/api/ingest` |

### 2.2 Authentication

**Header-based device key** — no JWT, no username/password.

```
x-device-key: <api_key from devices table>
```

- The backend looks up: `SELECT id, patient_id FROM devices WHERE api_key = $1`
- If missing or invalid → **401 Unauthorized**
- Each physical device gets a unique `api_key` registered in the `devices` table, linked to a `patient_id`
- For development/testing, use the demo key: `demo-device-key` (env var `DEMO_DEVICE_KEY`)

### 2.3 Request Body Schema

```json
{
  "ts": "2026-05-25T14:30:00.000Z",
  "raw": {
    "red": [12345, 12400, 12380],
    "ir": [54000, 54100, 53900],
    "accel": [[0.1, -0.02, 9.81], [0.12, -0.01, 9.80]],
    "temp_raw": 36.72
  },
  "derived": {
    "heart_rate": 72,
    "spo2": 98,
    "temperature_c": 36.7,
    "motion": 0.15,
    "steps": 5
  }
}
```

#### Field Details

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `ts` | ISO 8601 string | No | Timestamp of reading. Backend uses `NOW()` if omitted |
| `raw` | object | No | Raw sensor samples (stored but not processed by backend) |
| `derived` | object | No | Processed values — **this is what triggers the full pipeline** |
| `derived.heart_rate` | integer | No | Beats per minute |
| `derived.spo2` | integer | No | Blood oxygen percentage (0-100) |
| `derived.temperature_c` | numeric | No | Body temperature in Celsius |
| `derived.motion` | numeric | No | Motion magnitude (g-force or custom unit) |
| `derived.steps` | integer | No | Step count since last reading |

#### Critical: `derived` Controls What Happens

| Payload contains | Backend behavior |
|-----------------|-----------------|
| Only `raw` (no `derived`) | Stores raw data only. **No WebSocket broadcast, no AI analysis, no alerts** |
| Has `derived` (with or without `raw`) | Stores both → broadcasts via WebSocket → triggers AI analysis → may generate alerts |

**Recommendation:** Always include `derived` in every transmission. Send `raw` alongside it for debugging/research. Only send `raw`-only if you want to store samples without triggering the pipeline (e.g., bulk upload of historical raw data).

### 2.4 Response Codes

| Code | Meaning | Firmware Action |
|------|---------|-----------------|
| **200** | Success | Continue normal operation |
| **401** | Invalid/missing device key | Stop transmitting, alert user (bad provisioning) |
| **400** | Malformed JSON or validation error | Log locally, fix payload format |
| **413** | Body too large | Reduce payload size |
| **429** | Rate limited (>600 req/min) | Back off, increase interval |
| **500** | Server error | Retry with exponential backoff |

---

## 3. Firmware Architecture

### 3.1 Recommended Sampling & Transmission Intervals

| Sensor | Sampling Rate | Reasoning |
|--------|--------------|-----------|
| MAX30102 (HR/SpO2) | Every 1 second (raw), derive every 5 seconds | PPG needs continuous sampling for accurate BPM; derive after accumulating ~5s of samples |
| DS18B20 (temp) | Every 30 seconds | Temperature changes slowly; more frequent is battery waste |
| MPU6050 (motion/steps) | 50 Hz sampling, derive every 5 seconds | Need high-rate sampling for step detection; aggregate into motion magnitude + step count |

**Transmission to backend: every 5 seconds** (derived values from all sensors in one POST).

This gives:
- 12 requests/minute — well under the 600/min rate limit
- Near-real-time dashboard updates (5s latency)
- Reasonable battery consumption

For **battery-saving mode** (e.g., nighttime): transmit every 30-60 seconds.

### 3.2 Firmware Loop Pseudocode

```
SETUP:
  1. Init WiFi/LTE connection
  2. Init I2C bus (MAX30102, MPU6050)
  3. Init 1-Wire bus (DS18B20)
  4. Load device API key from NVS (non-volatile storage)
  5. Sync time via NTP (for accurate timestamps)

LOOP (every 5 seconds):
  1. Read MAX30102 → compute heart_rate, spo2 from last 5s of PPG samples
  2. Read DS18B20 → temperature_c (skip if <30s since last read)
  3. Read MPU6050 accumulated data → compute motion magnitude, step count
  4. Build JSON payload with ts, raw, derived
  5. HTTP POST to /ingest with x-device-key header
  6. Handle response:
     - 200: success, clear retry counter
     - 401: enter error state, blink red LED
     - 429/500/timeout: store payload in local buffer, retry with backoff
     - No connectivity: store in local flash buffer
  7. If buffered payloads exist and connection is good: drain buffer (oldest first)
  8. Enter light sleep until next cycle
```

### 3.3 On-Device Signal Processing

The backend expects **derived values, not raw ADC readings**. The firmware must compute:

| Derived Field | Algorithm | Input |
|--------------|-----------|-------|
| `heart_rate` | Peak detection on PPG IR signal, count peaks in window, multiply to BPM | MAX30102 IR samples (1s intervals over 5s window) |
| `spo2` | Ratio of ratios: R = (AC_red/DC_red) / (AC_ir/DC_ir), lookup SpO2 from calibration curve | MAX30102 red + IR samples |
| `temperature_c` | Direct read (DS18B20 outputs calibrated Celsius) | DS18B20 1-Wire read |
| `motion` | RMS of accelerometer vector magnitude minus gravity: sqrt(mean(ax² + ay² + az²)) - 1g | MPU6050 accel samples |
| `steps` | Pedometer algorithm: threshold crossing on filtered accel magnitude | MPU6050 accel samples at 50Hz |

Libraries available for ESP32:
- **SparkFun MAX30105** library (Arduino) or raw I2C register reads
- **DallasTemperature** library for DS18B20
- **MPU6050_light** or **Adafruit MPU6050** library

### 3.4 Example Minimal Payload (Arduino/ESP32 C++)

```cpp
// Build JSON (use ArduinoJson library)
StaticJsonDocument<512> doc;
doc["ts"] = getISO8601Timestamp();  // from NTP-synced RTC

JsonObject derived = doc.createNestedObject("derived");
derived["heart_rate"] = computedHR;       // integer, e.g., 72
derived["spo2"] = computedSpO2;           // integer, e.g., 98
derived["temperature_c"] = tempReading;   // float, e.g., 36.7
derived["motion"] = motionRMS;            // float, e.g., 0.15
derived["steps"] = stepCount;             // integer, e.g., 5

// Optional: include raw samples for debugging
JsonObject raw = doc.createNestedObject("raw");
// ... add raw arrays if desired

char payload[512];
serializeJson(doc, payload);

// HTTP POST
HTTPClient http;
http.begin("http://192.168.1.100:4000/ingest");  // dev URL
http.addHeader("Content-Type", "application/json");
http.addHeader("x-device-key", DEVICE_API_KEY);
int code = http.POST(payload);
http.end();
```

---

## 4. AI Alert Thresholds (What Triggers Alerts)

The backend AI worker evaluates derived values against these thresholds. The firmware doesn't need to implement alerting, but knowing these helps validate sensor accuracy:

| Metric | Condition | Severity |
|--------|-----------|----------|
| Heart Rate | > 120 BPM | **High** (critical) |
| Heart Rate | < 45 BPM | **High** (critical) |
| SpO2 | < 92% | **High** (critical) |
| Temperature | > 38.0°C | **Medium** |

When a critical alert fires, the backend sends email notifications and (once mobile app is deployed) FCM push notifications.

---

## 5. Device Provisioning

Each physical device must be registered in the `devices` table before it can send data.

### 5.1 Database Entry

```sql
INSERT INTO devices (patient_id, device_type, api_key)
VALUES (
  '<patient-uuid>',           -- the patient this device belongs to
  'esp32_wrist_v1',           -- device type identifier
  '<unique-api-key-string>'   -- unique key, e.g., UUID or random hex
);
```

### 5.2 Firmware Key Storage

- Store the `api_key` in ESP32 **NVS (Non-Volatile Storage)** — not hardcoded in source
- Provision via:
  - **BLE provisioning flow**: phone app writes WiFi credentials + API key to NVS over BLE
  - **USB serial**: flash tool writes key during manufacturing
  - **QR code**: device scans QR containing key (if camera module present)

### 5.3 For Development

Use the demo key without registering a device:

```
x-device-key: demo-device-key
```

This maps to the `DEMO_DEVICE_KEY` env var in the backend. The demo path skips device DB lookup and uses a hardcoded patient association.

---

## 6. Connectivity & Reliability

### 6.1 WiFi Connection Management

```
1. On boot: connect to saved WiFi SSID from NVS
2. If connection fails after 30s: enter AP mode for reconfiguration
3. On WiFi disconnect during operation: auto-reconnect with backoff
4. Monitor RSSI: if signal weak, increase transmission interval to reduce retries
```

### 6.2 Offline Buffer (Critical)

When the network is down, the device must **not lose data**:

- Buffer payloads in ESP32 flash (SPIFFS/LittleFS) or external SPI flash
- Capacity: target 24h of buffered data at 5s intervals = ~17,280 payloads ≈ 8-9 MB
- Use circular buffer: overwrite oldest if full
- On reconnect: drain buffer oldest-first, throttle to avoid 429 (send at 2x normal rate = every 2.5s)

### 6.3 Retry Strategy

```
On HTTP failure (timeout, 5xx, network error):
  retry_delay = min(base_delay * 2^attempt, 30 seconds)
  base_delay = 1 second
  max_attempts before buffering = 3
  After 3 failures: buffer to flash, continue sampling
```

### 6.4 NTP Time Sync

- Sync on boot and every 6 hours
- Use `configTime()` on ESP32 (built-in SNTP)
- If NTP unavailable: omit `ts` field — backend uses `NOW()` as fallback
- Store UTC, never local time

---

## 7. Security Requirements

### 7.1 Transport

| Environment | Protocol | Notes |
|-------------|----------|-------|
| Development | HTTP (plain) | OK for local LAN testing |
| Production | **HTTPS (TLS 1.2+)** | Mandatory — nginx terminates TLS |

For ESP32 HTTPS:
- Use `WiFiClientSecure` with the server's root CA certificate embedded in firmware
- Or use `setInsecure()` for dev only (skip cert validation)

### 7.2 API Key Protection

- Never hardcode in source code — use NVS
- Never transmit over unencrypted channels (except local dev)
- Never log the full key (log last 4 chars only for debugging)

### 7.3 Firmware Updates (OTA)

- Implement ESP32 OTA updates for field firmware upgrades
- Verify OTA image signature before applying
- Use HTTPS for OTA download URL

---

## 8. Power Management

### 8.1 ESP32 Sleep Modes

| Mode | Current Draw | Use When |
|------|-------------|----------|
| Active (WiFi TX) | ~160 mA | During HTTP POST |
| Active (sensors) | ~40 mA | During sampling |
| Light sleep | ~2 mA | Between 5s cycles |
| Deep sleep | ~10 µA | Not recommended (loses WiFi state, slow reconnect) |

### 8.2 Battery-Optimized Schedule

```
Normal mode (user awake):   sample every 5s, transmit every 5s
Sleep mode (nighttime):     sample every 30s, transmit every 60s
Low battery (<20%):         sample every 60s, transmit every 60s
Critical battery (<5%):     stop transmitting, store locally, blink warning LED
```

Detect "nighttime" via: user config, low motion for >30 min, or scheduled time range.

---

## 9. Testing & Validation Checklist

### 9.1 Bench Testing (No Real Sensors)

```bash
# Simulate a device POST from any machine:
curl -X POST http://localhost:4000/ingest \
  -H "Content-Type: application/json" \
  -H "x-device-key: demo-device-key" \
  -d '{
    "derived": {
      "heart_rate": 75,
      "spo2": 97,
      "temperature_c": 36.6,
      "motion": 0.1,
      "steps": 3
    }
  }'
# Expected: 200 OK
```

### 9.2 Integration Verification

1. Send POST /ingest with derived data
2. Check web dashboard (`http://localhost:3000`) — vitals should appear in real-time
3. Send critical values (e.g., `heart_rate: 130`) → verify alert appears on dashboard
4. Send with invalid key → verify 401 response
5. Send without `derived` → verify no WebSocket broadcast (raw stored only)

### 9.3 Stress Testing

- Send at 1 req/sec for 10 minutes → verify no 429 errors (600/min limit = 10/sec headroom)
- Disconnect WiFi mid-transmission → verify buffered payloads sent on reconnect
- Send 1000 buffered payloads in rapid succession → verify rate limiting kicks in gracefully

---

## 10. Quick Reference Card (Print for Hardware Team)

```
ENDPOINT:    POST /ingest
AUTH HEADER: x-device-key: <your-api-key>
CONTENT:     application/json
INTERVAL:    Every 5 seconds
DEV KEY:     demo-device-key
DEV URL:     http://<host-ip>:4000/ingest
PROD URL:    https://<domain>/api/ingest

PAYLOAD:
{
  "ts": "<ISO8601>",          // optional, UTC
  "derived": {
    "heart_rate": <int>,      // BPM
    "spo2": <int>,            // 0-100 %
    "temperature_c": <float>, // °C
    "motion": <float>,        // g-force
    "steps": <int>            // since last reading
  }
}

RESPONSES: 200=OK, 401=bad key, 429=slow down, 500=retry
```