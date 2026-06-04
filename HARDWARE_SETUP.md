# BioSync Hardware Setup — First Time

## Prerequisites

| Item | Requirement |
|---|---|
| Docker | Running — `docker compose up --build` |
| Flutter app | Installed on Android phone |
| ESP32-S3 | Flashed with latest `BioSyncWatch` firmware |
| Network | Phone, PC, and ESP32-S3 all on the same WiFi |

---

## Step 1 — Start the backend

```powershell
cd C:\Users\skjaw\smart_watch_bio_health_tech
docker compose up --build
```

Wait until you see:
```
backend_1  | Backend listening on 4000 (env=development)
backend_1  | [redis] connected
```

Verify it is reachable from the PC:
```powershell
curl http://localhost:4000/health
# Expected: {"ok":true,"service":"backend","env":"development","redis":"connected"}
```

---

## Step 2 — Register the device in the database

This one-time script links the device's API key to the patient account.
Run it **inside the Docker backend container** (so it can reach the DB):

```powershell
docker compose exec backend node scripts/register-device.js `
  --patient-email patient1@demo.local `
  --device-key    demo-device-key      `
  --device-id     WRIST_001
```

Expected output:
```
Found patient ID: 7c2f52e4-c4ec-4b83-88fb-1b182ce3f1a0
Device registered successfully!
  Device UUID:  <uuid>
  Device type:  WRIST_001
  API key:      demo-device-key
  Patient ID:   7c2f52e4-...
  Patient email:patient1@demo.local
```

> **Safe to re-run** — if the device key already exists it prints the existing
> row and exits without changes.

---

## Step 3 — Flash the firmware (if not already done)

Open **Arduino IDE** and follow the setup in the comment block at the top of
`Wrist Module/BioSyncWatch/BioSyncWatch.ino`:

| Setting | Value |
|---|---|
| Board | `ESP32S3 Dev Module` |
| Partition Scheme | **Huge APP (3MB No OTA/1MB SPIFFS)** |
| Upload Speed | 921600 |
| Flash Mode | QIO 80MHz |

Required libraries (Tools > Manage Libraries):
- ArduinoJson (Benoit Blanchon, v6.x)
- TinyGPS++
- Adafruit GFX Library
- Adafruit SSD1306
- Adafruit MPU6050
- Adafruit Unified Sensor

All other libraries (`WiFi`, `HTTPClient`, `Preferences`, `time.h`) are
built into the ESP32 Arduino core — no install needed.

---

## Step 4 — Provision WiFi to the ESP32

### 4a — Power on the ESP32-S3

Open Serial Monitor at **115200 baud**. You should see:

```
=== BioSync Watch booting ===
[NVS] No credentials found
[PROV] BLE provisioning started — connect BioSync-Setup
```

The OLED will display:
```
== BioSync Setup ==

Open Flutter app
Profile > Setup Device
to configure WiFi
```

### 4b — Open the Flutter app

1. Log in as `patient1@demo.local`
2. Go to **Profile** tab → **Setup Device**
3. Tap **Scan for BioSync Device**
4. The app scans for BLE advertisements named `BioSync-Setup`
5. When `BioSync-Setup` appears, the form is shown automatically

### 4c — Fill in credentials

| Field | Value |
|---|---|
| WiFi Name | Your WiFi SSID |
| WiFi Password | Your WiFi password |
| Server IP | Your PC's local IP (e.g. `10.19.48.67`) — pre-filled from app config |

> **Finding your PC's IP:**
> Windows: `ipconfig` → IPv4 Address under the WiFi adapter
> The device key is pre-filled from `app_config.dart` (`demo-device-key`).

### 4d — Tap Send to Device

The app writes credentials to the ESP32 over BLE in this order:
1. SSID
2. Password
3. Server IP
4. Device Key

The device saves them to NVS flash and restarts.

### 4e — Watch Serial Monitor confirm success

```
[PROV] SSID received: YourWiFiName
[PROV] Password received (hidden)
[PROV] Server IP received: 10.19.48.67
[PROV] Device key received: demo-device-key
[PROV] Credentials received, saving to NVS
[PROV] Saved — restarting in 1 s
=== BioSync Watch booting ===
[WIFI] Connecting to: YourWiFiName
[WIFI] Connected, IP: 192.168.x.x
[NTP] Syncing time…
[NTP] Time synced: 2026-06-02T10:30:00Z
=== BioSync Watch ready ===
```

---

## Step 5 — Verify data is flowing

### Option A — Flutter dashboard
Open the app → **Dashboard** tab.
Live vitals (HR, SpO₂, temperature) should update every **5 seconds** once
the ring module is worn and the ESP32-S3 is connected to the ring via BLE.

### Option B — Demo ingest (no hardware required)
```powershell
cd C:\Users\skjaw\smart_watch_bio_health_tech
node backend/scripts/demo_ingest.js
```
This fires 30 synthetic readings at 2 s intervals including GPS coordinates.
The Flutter home-screen map will show a moving marker near CUET campus.

### Option C — Backend logs
```powershell
docker compose logs -f backend
```
Look for lines like:
```
POST /ingest 200 12ms
```

---

## Re-provisioning (changing WiFi network)

**Method 1 — BOOT button**
Hold the `BOOT` button (GPIO 0) on the ESP32-S3 for **5 seconds** while
powered on. The device clears NVS credentials and restarts into provisioning
mode. Repeat from Step 4.

**Method 2 — Serial command** *(developer only)*
Open Serial Monitor and send any character — then call `clearCredentials()`
manually if you add that hook, or re-flash.

---

## NVS key reference

Credentials are stored in the `biosync` Preferences namespace:

| NVS Key | Content |
|---|---|
| `ssid` | WiFi network name |
| `pass` | WiFi password |
| `server_ip` | Backend server IP (without scheme/port) |
| `device_key` | `x-device-key` header value |

To inspect or erase from the Arduino IDE, use the ESP32 Sketch Data Upload
tool or flash a minimal sketch that calls `prefs.begin("biosync"); prefs.clear();`.

---

## Data flow diagram

```
Ring (nRF52832)
  MAX30102 → BPM, SpO₂
  TMP117   → temperature
  BMA400   → motion
  BLE advertise "BioSync-Ring"
       │
       │ BLE notify (JSON)
       ▼
Wrist (ESP32-S3)
  receives ring data
  reads GPS (MAX-M10S)
  reads IMU (MPU6050/LSM6DS3)
  builds POST /ingest body
       │
       │ HTTP POST :4000/ingest
       │ x-device-key: demo-device-key
       ▼
nginx :80/:443
  forwards to backend:4000
       │
       ▼
backend (Express :4000)
  validates device key
  stores vitals_raw + vitals_derived
  caches vitals:latest:{patientId} in Redis (30 s TTL)
  broadcasts WebSocket push to all subscribed clients
       │
       ├──▶ FastAPI worker (async analyze, fire-and-forget)
       │
       ▼ WebSocket push
Flutter app (Android)
  subscribed to ws://{server}/ws?token={JWT}
  updates live dashboard every push
  map marker moves with each GPS fix
```

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `[PROV] BLE provisioning started` but app doesn't find device | Phone BLE off or no permission | Enable BLE; grant Bluetooth+Location in app settings |
| `[WIFI] Connection failed` → device restarts | Wrong SSID/password | Re-provision with correct credentials |
| `[INGEST] POST failed — HTTP 401` | Device key not in DB | Re-run `register-device.js` |
| `[INGEST] POST failed — HTTP 500` or no response | Backend not running | `docker compose up` |
| Dashboard shows `--` after WS connects | No ring worn, finger not on sensor | Wear ring; check ring BLE connection in Serial Monitor |
| "Device offline" indicator after 10 s | ESP32 not posting / ring not transmitting | Check Serial Monitor for `[INGEST]` lines |
