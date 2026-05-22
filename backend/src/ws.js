const { WebSocketServer } = require("ws");
const jwt = require("jsonwebtoken");
const config = require("./config");
const { query } = require("./db");
const { ADMIN_ROLES } = require("./auth");

const verifyToken = (token) => {
  try {
    const decoded = jwt.verify(token, config.jwtSecret, {
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
    });
    return {
      id: decoded.sub,
      role: decoded.role,
      orgId: decoded.orgId || null,
      patientId: decoded.patientId || null,
    };
  } catch (err) {
    return null;
  }
};

const canAccessPatient = async (user, patientId) => {
  if (!user || !patientId) return false;
  if (ADMIN_ROLES.has(user.role)) return true;
  if (user.role === "patient") return user.patientId === patientId;
  const access = await query(
    "SELECT 1 FROM patient_access WHERE user_id = $1 AND patient_id = $2",
    [user.id, patientId],
  );
  return access.rowCount > 0;
};

const attachWebSocket = (server) => {
  const wss = new WebSocketServer({ server });
  const subscriptions = new Map(); // socket -> { user, patientId }

  wss.on("connection", (socket, req) => {
    // Token can be supplied via Sec-WebSocket-Protocol or ?token=
    let token = null;
    const url = new URL(req.url, "http://localhost");
    token = url.searchParams.get("token");
    if (!token && req.headers["sec-websocket-protocol"]) {
      token = req.headers["sec-websocket-protocol"].split(",")[0].trim();
    }

    const user = token ? verifyToken(token) : null;
    if (!user) {
      socket.close(4401, "unauthorized");
      return;
    }

    subscriptions.set(socket, { user, patientId: null });

    socket.on("message", async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch (err) {
        return;
      }
      if (msg.type === "subscribe" && msg.patientId) {
        const ok = await canAccessPatient(user, msg.patientId);
        if (!ok) {
          socket.send(
            JSON.stringify({ type: "error", error: "forbidden" }),
          );
          return;
        }
        subscriptions.set(socket, { user, patientId: msg.patientId });
      }
    });

    socket.on("close", () => {
      subscriptions.delete(socket);
    });
  });

  const broadcastPatient = (patientId, payload) => {
    const data = JSON.stringify(payload);
    for (const [socket, sub] of subscriptions.entries()) {
      if (
        sub.patientId === patientId &&
        socket.readyState === socket.OPEN
      ) {
        socket.send(data);
      }
    }
  };

  return { broadcastPatient };
};

module.exports = { attachWebSocket };
