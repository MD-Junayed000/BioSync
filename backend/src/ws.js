const { WebSocketServer } = require("ws");

const attachWebSocket = (server) => {
  const wss = new WebSocketServer({ server });
  const subscriptions = new Map();

  wss.on("connection", (socket) => {
    subscriptions.set(socket, null);

    socket.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "subscribe" && msg.patientId) {
          subscriptions.set(socket, msg.patientId);
        }
      } catch (err) {
        // Ignore malformed messages.
      }
    });

    socket.on("close", () => {
      subscriptions.delete(socket);
    });
  });

  const broadcastPatient = (patientId, payload) => {
    const data = JSON.stringify(payload);
    for (const [socket, subPatientId] of subscriptions.entries()) {
      if (subPatientId === patientId && socket.readyState === socket.OPEN) {
        socket.send(data);
      }
    }
  };

  return { broadcastPatient };
};

module.exports = { attachWebSocket };
