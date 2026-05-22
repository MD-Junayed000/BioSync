"use client";

import { useState } from "react";
import Link from "next/link";
import { apiGet, login } from "../../lib/api";

const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000";

type Patient = {
  id: string;
  display_name: string;
};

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
};

export default function CaregiverPage() {
  const [email, setEmail] = useState("caregiver@demo.local");
  const [password, setPassword] = useState("care123");
  const [token, setToken] = useState("");
  const [signedIn, setSignedIn] = useState(false);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [selectedPatient, setSelectedPatient] = useState("");
  const [vitals, setVitals] = useState<Vital | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);

  const handleLogin = async () => {
    const result = await login(apiBase, email, password);
    setToken(result.token);
    setSignedIn(true);
  };

  const handleLogout = () => {
    setToken("");
    setSignedIn(false);
    setPatients([]);
    setSelectedPatient("");
    setVitals(null);
    setAlerts([]);
  };

  const loadPatients = async () => {
    if (!token) {
      alert("Login first.");
      return;
    }
    const result = await apiGet(apiBase, "/clinicians/patients", token);
    setPatients(result.items || []);
  };

  const loadSummary = async (patientId: string) => {
    if (!token || !patientId) {
      return;
    }
    const result = await apiGet(
      apiBase,
      `/patients/${patientId}/summary`,
      token,
    );
    setVitals(result.vitals || null);
    setAlerts(result.alerts || []);
  };

  return (
    <main>
      <header>
        <div>
          <h1>Caregiver Overview</h1>
          <p className="badge">Assigned patient overview</p>
        </div>
        <Link className="button" href="/">
          Back to Dashboard
        </Link>
      </header>

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="card">
          <h3>Caregiver Login</h3>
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
          {signedIn && (
            <button
              className="button"
              onClick={handleLogout}
              style={{ marginTop: 10 }}
            >
              Sign Out
            </button>
          )}
          <button
            className="button"
            onClick={loadPatients}
            style={{ marginTop: 10 }}
          >
            Load Patients
          </button>
        </div>

        <div className="card">
          <h3>Assigned Patients</h3>
          <div className="list">
            {patients.map((patient) => (
              <button
                key={patient.id}
                className="button"
                onClick={() => {
                  setSelectedPatient(patient.id);
                  loadSummary(patient.id);
                }}
              >
                {patient.display_name}
              </button>
            ))}
            {patients.length === 0 && <p>No assigned patients yet.</p>}
          </div>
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
            <p>Select a patient to view vitals.</p>
          )}
        </div>

        <div className="card">
          <h3>Recent Alerts</h3>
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
      </div>

      {selectedPatient && (
        <p className="badge">Selected patient ID: {selectedPatient}</p>
      )}
    </main>
  );
}
