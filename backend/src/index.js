const http = require("http");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const config = require("./config");
const { attachWebSocket } = require("./ws");

const authRoutes = require("./routes/auth");
const ingestRoutes = require("./routes/ingest");
const patientsRoutes = require("./routes/patients");
const adminRoutes = require("./routes/admin");
const clinicianRoutes = require("./routes/clinicians");

const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(helmet());
app.use(morgan("dev"));

app.get("/health", (req, res) => {
  res.json({ ok: true, service: "backend" });
});

app.use("/auth", authRoutes);
app.use("/ingest", ingestRoutes);
app.use("/patients", patientsRoutes);
app.use("/admin", adminRoutes);
app.use("/clinicians", clinicianRoutes);

const server = http.createServer(app);
const { broadcastPatient } = attachWebSocket(server);
app.locals.broadcastPatient = broadcastPatient;

server.listen(config.port, () => {
  console.log(`Backend listening on ${config.port}`);
});
