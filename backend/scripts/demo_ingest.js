/**
 * demo_ingest.js — fires 30 synthetic vitals readings at 2 s intervals.
 *
 * Usage:
 *   node backend/scripts/demo_ingest.js
 *
 * Env overrides:
 *   DEMO_INGEST_URL  — default http://localhost:4000/ingest
 *   DEMO_DEVICE_KEY  — default config.demoDeviceKey
 *
 * The payload mirrors what the real ESP32-S3 wrist module sends:
 *   raw     — raw sensor readings (PPG, IMU, GPS fix from MAX-M10S)
 *   derived — computed values that the Flutter app displays live
 *             including lat/lng so the home-screen map updates in real time.
 */

const config = require("../src/config");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// CUET campus, Chittagong — demo coordinates wander slightly each reading.
const BASE_LAT = 22.4684;
const BASE_LNG = 91.9699;

const run = async () => {
  const url = process.env.DEMO_INGEST_URL || "http://localhost:4000/ingest";
  const deviceKey = process.env.DEMO_DEVICE_KEY || config.demoDeviceKey;

  console.log(`Sending 30 readings to ${url} …`);

  for (let i = 0; i < 30; i += 1) {
    const lat = BASE_LAT + (Math.random() - 0.5) * 0.001;
    const lng = BASE_LNG + (Math.random() - 0.5) * 0.001;

    const payload = {
      ts: new Date().toISOString(),
      raw: {
        ppg:    Math.random(),
        ax:     (Math.random() - 0.5) * 2,   // m/s² (IMU x-axis)
        ay:     (Math.random() - 0.5) * 2,
        az:     9.8 + (Math.random() - 0.5) * 0.5,
        gps: {
          lat,
          lng,
          accuracy: Math.random() * 4 + 1,   // metres
          fix:      true,
        },
      },
      derived: {
        heart_rate:    60 + Math.floor(Math.random() * 30),
        spo2:          94 + Math.floor(Math.random() * 5),
        temperature_c: +(36.4 + Math.random() * 0.8).toFixed(2),
        motion:        +Math.random().toFixed(3),
        steps:         200 + i * 5,
        lat,          // broadcast via WebSocket → Flutter map updates live
        lng,
      },
    };

    const res = await fetch(url, {
      method:  "POST",
      headers: {
        "Content-Type": "application/json",
        "x-device-key":  deviceKey,
      },
      body: JSON.stringify(payload),
    });

    const status = res.ok ? "✓" : `✗ ${res.status}`;
    console.log(
      `[${i + 1}/30] HR=${payload.derived.heart_rate} ` +
      `SpO2=${payload.derived.spo2} ` +
      `Temp=${payload.derived.temperature_c} ` +
      `GPS=(${lat.toFixed(4)}, ${lng.toFixed(4)}) ${status}`,
    );

    await sleep(2000);
  }

  console.log("Demo ingest finished.");
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
