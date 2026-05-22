const config = require("../src/config");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const run = async () => {
  const url = process.env.DEMO_INGEST_URL || "http://localhost:4000/ingest";
  const deviceKey = process.env.DEMO_DEVICE_KEY || config.demoDeviceKey;

  for (let i = 0; i < 30; i += 1) {
    const payload = {
      ts: new Date().toISOString(),
      raw: { ppg: Math.random() },
      derived: {
        heart_rate: 60 + Math.floor(Math.random() * 30),
        spo2: 94 + Math.floor(Math.random() * 5),
        temperature_c: 36.4 + Math.random() * 0.8,
        motion: Math.random(),
        steps: 200 + i,
      },
    };

    await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-device-key": deviceKey,
      },
      body: JSON.stringify(payload),
    });

    await sleep(2000);
  }

  console.log("Demo ingest finished.");
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
