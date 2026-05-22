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
type AlertItem = { ts: string; severity: string; message: string; source: string };
type InsightItem = { ts: string; summary: string; model: string };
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
  const [chatOpen, setChatOpen] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!patientId) return;
    let cancelled = false;

    (async () => {
      try {
        const summary = await apiGet(`/patients/${patientId}/summary`, token);
        if (cancelled) return;
        setVitals(summary.vitals || null);
        setAlerts(summary.alerts || []);
        setInsights(summary.insights || []);
        setChat(summary.chat || []);
      } catch (err) {
        setError((err as Error).message);
      }
    })();

    const ws = new WebSocket(`${WS_BASE}/?token=${encodeURIComponent(token)}`);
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
      } catch (_err) { /* ignore */ }
    };
    ws.onclose = () => setStatus("disconnected");

    return () => { cancelled = true; ws.close(); };
  }, [patientId, token]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat, chatOpen]);

  const sendChat = async () => {
    if (!message.trim()) return;
    const text = message;
    setMessage("");
    setChat((prev) => [...prev, { role: "user", content: text }]);
    try {
      const result = await apiPost(`/patients/${patientId}/chat`, { message: text }, token);
      if (result.reply) {
        setChat((prev) => [...prev, { role: "assistant", content: result.reply }]);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <main>
      <Topbar
        title="My Health Dashboard"
        subtitle={`live: ${status}`}
        user={user}
        onSignOut={signOut}
      />
      {error && <p className="error">{error}</p>}

      {/* Health Status Section */}
      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="card vitals-card">
          <h3>Current Health Status</h3>
          {vitals ? (
            <div className="vitals-grid">
              <div className="vital-item">
                <span className="vital-icon">&#10084;</span>
                <span className="vital-value">{vitals.heart_rate ?? "-"}</span>
                <span className="vital-label">Heart Rate (bpm)</span>
              </div>
              <div className="vital-item">
                <span className="vital-icon">&#128168;</span>
                <span className="vital-value">{vitals.spo2 ?? "-"}</span>
                <span className="vital-label">SpO2 (%)</span>
              </div>
              <div className="vital-item">
                <span className="vital-icon">&#127777;</span>
                <span className="vital-value">{vitals.temperature_c ? Number(vitals.temperature_c).toFixed(1) : "-"}</span>
                <span className="vital-label">Temp (°C)</span>
              </div>
              <div className="vital-item">
                <span className="vital-icon">&#128694;</span>
                <span className="vital-value">{vitals.steps ?? "-"}</span>
                <span className="vital-label">Steps</span>
              </div>
            </div>
          ) : (
            <p>Waiting for data from your device...</p>
          )}
          {vitals?.ts && (
            <p style={{ fontSize: 11, color: "#888", marginTop: 8 }}>
              Last updated: {new Date(vitals.ts).toLocaleString()}
            </p>
          )}
        </div>

        <div className="card">
          <h3>Alerts</h3>
          <div className="list">
            {alerts.map((alert, index) => (
              <div key={`${alert.ts}-${index}`}>
                <strong style={{ color: alert.severity === "high" ? "var(--danger)" : "var(--accent-2)" }}>
                  {alert.severity.toUpperCase()}
                </strong>{" "}
                - {alert.message}
              </div>
            ))}
            {alerts.length === 0 && <p>No alerts. All looks good!</p>}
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

      {/* Floating Chatbot Icon */}
      <button
        className="chatbot-fab"
        onClick={() => setChatOpen(!chatOpen)}
        title="Health Assistant"
      >
        {chatOpen ? "\u2715" : "\uD83D\uDCAC"}
      </button>

      {/* Chatbot Panel */}
      {chatOpen && (
        <div className="chatbot-panel">
          <div className="chatbot-header">
            <h4>Health Assistant</h4>
            <button className="chatbot-close" onClick={() => setChatOpen(false)}>&times;</button>
          </div>
          <div className="chatbot-messages">
            {chat.map((item, index) => (
              <div key={`${item.role}-${index}`} className={`chat-bubble ${item.role}`}>
                <strong>{item.role === "user" ? "You" : "AI"}:</strong> {item.content}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>
          <div className="chatbot-input">
            <input
              className="input"
              placeholder="Ask about your health..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") sendChat(); }}
            />
            <button className="button" onClick={sendChat}>Send</button>
          </div>
        </div>
      )}
    </main>
  );
}
