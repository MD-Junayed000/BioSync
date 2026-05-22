"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { apiGet, apiPost, getMe, login, registerUser } from "../lib/api";

const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000";
const wsBase = process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:4000";
const demoPatient = process.env.NEXT_PUBLIC_DEMO_PATIENT_ID || "";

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

type ChatItem = {
  role: string;
  content: string;
};

export default function Page() {
  const [patientId, setPatientId] = useState(demoPatient);
  const [token, setToken] = useState("");
  const [user, setUser] = useState<{
    email?: string;
    role?: string;
    patientId?: string;
  } | null>(null);
  const [status, setStatus] = useState("disconnected");
  const [vitals, setVitals] = useState<Vital | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [insights, setInsights] = useState<InsightItem[]>([]);
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("patient1@demo.local");
  const [password, setPassword] = useState("patient123");
  const [registerEmail, setRegisterEmail] = useState("");
  const [registerPassword, setRegisterPassword] = useState("");
  const [registerName, setRegisterName] = useState("");
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const stored = window.localStorage.getItem("demo-token");
    if (stored) {
      setToken(stored);
    }
  }, []);

  useEffect(() => {
    if (token) {
      window.localStorage.setItem("demo-token", token);
      getMe(apiBase, token)
        .then((result) => {
          setUser(result.user || null);
          if (result.user?.patientId) {
            setPatientId(result.user.patientId);
          }
        })
        .catch(() => {
          setUser(null);
          setToken("");
          window.localStorage.removeItem("demo-token");
        });
    } else {
      window.localStorage.removeItem("demo-token");
    }
  }, [token]);

  const connect = async () => {
    if (!token || !patientId) {
      alert("Sign in and select a patient first.");
      return;
    }

    const summary = await apiGet(
      apiBase,
      `/patients/${patientId}/summary`,
      token,
    );
    setVitals(summary.vitals);
    setAlerts(summary.alerts || []);
    setInsights(summary.insights || []);
    setChat(summary.chat || []);

    wsRef.current?.close();
    const ws = new WebSocket(wsBase);
    ws.onopen = () => {
      setStatus("connected");
      ws.send(JSON.stringify({ type: "subscribe", patientId }));
    };
    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === "vitals") {
          setVitals(payload.data);
        }
        if (payload.type === "alert") {
          setAlerts((prev) => [payload.data, ...prev].slice(0, 10));
        }
        if (payload.type === "chat") {
          // Chat updates are handled after the POST response to avoid duplicates.
        }
      } catch (err) {
        // Ignore malformed messages.
      }
    };
    ws.onclose = () => setStatus("disconnected");
    wsRef.current = ws;
  };

  const handleLogin = async () => {
    const result = await login(apiBase, email, password);
    setToken(result.token);
  };

  const handleRegister = async () => {
    const result = await registerUser(apiBase, {
      email: registerEmail,
      password: registerPassword,
      displayName: registerName,
    });
    setToken(result.token);
    setRegisterEmail("");
    setRegisterPassword("");
    setRegisterName("");
  };

  const handleLogout = () => {
    setToken("");
    setUser(null);
    setPatientId("");
    setVitals(null);
    setAlerts([]);
    setInsights([]);
    setChat([]);
  };

  const sendChat = async () => {
    if (!message.trim()) {
      return;
    }
    setChat((prev) => [...prev, { role: "user", content: message }]);
    setMessage("");

    const result = await apiPost(
      apiBase,
      `/patients/${patientId}/chat`,
      { message },
      token,
    );

    if (result.reply) {
      setChat((prev) => [
        ...prev,
        { role: "assistant", content: result.reply },
      ]);
    }
  };

  if (!token) {
    return (
      <main>
        <header>
          <div>
            <h1>Realtime Health Dashboard</h1>
            <p className="badge">Login or register to continue</p>
          </div>
          <div style={{ display: "flex", gap: 12 }}>
            <Link className="button secondary" href="/clinician">
              Clinician View
            </Link>
            <Link className="button" href="/caregiver">
              Caregiver View
            </Link>
          </div>
        </header>

        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card">
            <h3>Login</h3>
            <label>Email</label>
            <input
              className="input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <label>Password</label>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              className="button secondary"
              onClick={handleLogin}
              style={{ marginTop: 10 }}
            >
              Sign In
            </button>
          </div>

          <div className="card">
            <h3>Register (Patient)</h3>
            <label>Display Name</label>
            <input
              className="input"
              value={registerName}
              onChange={(e) => setRegisterName(e.target.value)}
              placeholder="Patient name"
            />
            <label>Email</label>
            <input
              className="input"
              value={registerEmail}
              onChange={(e) => setRegisterEmail(e.target.value)}
              placeholder="you@example.com"
            />
            <label>Password</label>
            <input
              className="input"
              type="password"
              value={registerPassword}
              onChange={(e) => setRegisterPassword(e.target.value)}
            />
            <button
              className="button"
              onClick={handleRegister}
              style={{ marginTop: 10 }}
            >
              Create Account
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main>
      <header>
        <div>
          <h1>Realtime Health Dashboard</h1>
          <p className="badge">Status: {status}</p>
        </div>
        <div style={{ display: "flex", gap: 12 }}>
          <button className="button" onClick={connect}>
            Connect
          </button>
          <button className="button secondary" onClick={handleLogout}>
            Sign Out
          </button>
        </div>
      </header>

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="card">
          <h3>Session</h3>
          <div className="list">
            <div>Signed in as: {user?.email || "unknown"}</div>
            <div>Role: {user?.role || "unknown"}</div>
          </div>
          <label>Patient ID</label>
          <input
            className="input"
            value={patientId}
            onChange={(e) => setPatientId(e.target.value)}
            readOnly={user?.role === "patient"}
          />
          <p className="badge">Clinician view: /clinician</p>
          <p className="badge">Caregiver view: /caregiver</p>
        </div>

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
          <h3>Patient Chat</h3>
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
