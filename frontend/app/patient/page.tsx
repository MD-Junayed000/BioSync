"use client";

import { useEffect, useRef, useState } from "react";
import RoleGuard from "../../components/RoleGuard";
import Topbar from "../../components/Topbar";
import { SessionUser, WS_BASE, apiGet, apiPost } from "../../lib/api";

type Vital = {
  ts?: string;
  heart_rate?: number;
  spo2?: number;
  temperature_c?: number;
  motion?: number;
  steps?: number;
};

type AlertItem = {
  ts: string;
  severity: string;
  message: string;
  source: string;
};

type InsightItem = {
  ts: string;
  summary: string;
  model: string;
};

type ChatItem = { role: string; content: string };

export default function PatientPage() {
  return (
    <RoleGuard allow={["patient"]}>
      {({ user, token, signOut }) => (
        <PatientDashboard user={user} token={token} signOut={signOut} />
      )}
    </RoleGuard>
  );
}

function PatientDashboard({
  user,
  token,
  signOut,
}: {
  user: SessionUser;
  token: string;
  signOut: () => void;
}) {
  const patientId = user.patientId || "";
  const [status, setStatus] = useState("disconnected");
  const [vitals, setVitals] = useState<Vital | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [insights, setInsights] = useState<InsightItem[]>([]);
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!patientId) return;
    let cancelled = false;

    (async () => {
      try {
        const summary = await apiGet(
          `/patients/${patientId}/summary`,
          token,
        );
        if (cancelled) return;
        setVitals(summary.vitals || null);
        setAlerts(summary.alerts || []);
        setInsights(summary.insights || []);
        setChat(summary.chat || []);
      } catch (err) {
        setError((err as Error).message);
      }
    })();

    const ws = new WebSocket(
      `${WS_BASE}/?token=${encodeURIComponent(token)}`,
    );
    wsRef.current = ws;
    ws.onopen = () => {
      setStatus("connected");
      ws.send(JSON.stringify({ type: "subscribe", patientId }));
    };
    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === "vitals") setVitals(payload.data);
        if (payload.type === "alert")
          setAlerts((prev) => [payload.data, ...prev].slice(0, 10));
      } catch (_err) {
        /* ignore */
      }
    };
    ws.onclose = () => setStatus("disconnected");

    return () => {
      cancelled = true;
      ws.close();
    };
  }, [patientId, token]);

  const sendChat = async () => {
    if (!message.trim()) return;
    const text = message;
    setMessage("");
    setChat((prev) => [...prev, { role: "user", content: text }]);
    try {
      const result = await apiPost(
        `/patients/${patientId}/chat`,
        { message: text },
        token,
      );
      if (result.reply) {
        setChat((prev) => [
          ...prev,
          { role: "assistant", content: result.reply },
        ]);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <main>
      <Topbar
        title="My Health Dashboard"
        subtitle={`status: ${status}`}
        user={user}
        onSignOut={signOut}
      />
      {error && <p className="error">{error}</p>}

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="card">
          <h3>Latest Vitals</h3>
          {vitals ? (
            <div className="list">
              <div>HR: {vitals.heart_rate ?? "-"} bpm</div>
              <div>SpO2: {vitals.spo2 ?? "-"}%</div>
              <div>Temp: {vitals.temperature_c ?? "-"} C</div>
              <div>Motion: {vitals.motion ?? "-"}</div>
              <div>Steps: {vitals.steps ?? "-"}</div>
            </div>
          ) : (
            <p>No data yet.</p>
          )}
        </div>

        <div className="card">
          <h3>Alerts</h3>
          <div className="list">
            {alerts.map((alert, index) => (
              <div key={`${alert.ts}-${index}`}>
                <strong>{alert.severity.toUpperCase()}</strong> -{" "}
                {alert.message}
              </div>
            ))}
            {alerts.length === 0 && <p>No alerts.</p>}
          </div>
        </div>

        <div className="card">
          <h3>AI Insights</h3>
          <div className="list">
            {insights.map((insight, index) => (
              <div key={`${insight.ts}-${index}`}>{insight.summary}</div>
            ))}
            {insights.length === 0 && <p>No insights yet.</p>}
          </div>
        </div>
      </div>

      <div className="grid">
        <div className="card" style={{ gridColumn: "span 2" }}>
          <h3>Health Assistant</h3>
          <div className="chat-window">
            {chat.map((item, index) => (
              <div
                key={`${item.role}-${index}`}
                className={`chat-bubble ${item.role}`}
              >
                <strong>{item.role}:</strong> {item.content}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
            <input
              className="input"
              placeholder="Ask about your health"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") sendChat();
              }}
            />
            <button className="button" onClick={sendChat}>
              Send
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
