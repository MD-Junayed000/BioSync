"use client";

import { useEffect, useState } from "react";
import RoleGuard from "../../components/RoleGuard";
import Topbar from "../../components/Topbar";
import { SessionUser, apiGet } from "../../lib/api";

type Patient = { id: string; display_name: string };
type Vital = {
  heart_rate?: number;
  spo2?: number;
  temperature_c?: number;
  motion?: number;
  steps?: number;
};
type AlertItem = { ts: string; severity: string; message: string };

export default function ClinicianPage() {
  return (
    <RoleGuard allow={["doctor"]}>
      {({ user, token, signOut }) => (
        <ClinicianDashboard
          user={user}
          token={token}
          signOut={signOut}
        />
      )}
    </RoleGuard>
  );
}

function ClinicianDashboard({
  user,
  token,
  signOut,
}: {
  user: SessionUser;
  token: string;
  signOut: () => void;
}) {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [vitals, setVitals] = useState<Vital | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet("/clinicians/patients", token)
      .then((r) => setPatients(r.items || []))
      .catch((err) => setError((err as Error).message));
  }, [token]);

  const loadSummary = async (patientId: string) => {
    setSelected(patientId);
    try {
      const r = await apiGet(`/patients/${patientId}/summary`, token);
      setVitals(r.vitals || null);
      setAlerts(r.alerts || []);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <main>
      <Topbar
        title="Clinician Analytics"
        subtitle={`${patients.length} assigned`}
        user={user}
        onSignOut={signOut}
      />
      {error && <p className="error">{error}</p>}

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="card">
          <h3>Assigned Patients</h3>
          <div className="list">
            {patients.map((p) => (
              <button
                key={p.id}
                className={`button ${selected === p.id ? "" : "secondary"}`}
                onClick={() => loadSummary(p.id)}
              >
                {p.display_name}
              </button>
            ))}
            {patients.length === 0 && <p>No assigned patients.</p>}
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
            {alerts.map((a, i) => (
              <div key={`${a.ts}-${i}`}>
                <strong>{a.severity.toUpperCase()}</strong> - {a.message}
              </div>
            ))}
            {alerts.length === 0 && <p>No alerts.</p>}
          </div>
        </div>
      </div>

      {selected && (
        <p className="badge">Selected patient ID: {selected}</p>
      )}
    </main>
  );
}
