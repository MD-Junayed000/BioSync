"use client";

import { useEffect, useState } from "react";
import RoleGuard from "../../components/RoleGuard";
import Topbar from "../../components/Topbar";
import { SessionUser, apiGet } from "../../lib/api";

type Patient = { id: string; display_name: string };
type VitalRow = {
  ts: string;
  heart_rate?: number;
  spo2?: number;
  temperature_c?: number;
  motion?: number;
  steps?: number;
};
type AlertItem = { ts: string; severity: string; message: string; source: string };
type InsightItem = { ts: string; summary: string; model: string };
type DeviceItem = { id: string; device_type: string; created_at: string };
type PatientDetail = {
  patient: { id: string; display_name: string; created_at: string } | null;
  vitals: VitalRow | null;
  vitalsHistory: VitalRow[];
  alerts: AlertItem[];
  insights: InsightItem[];
  devices: DeviceItem[];
};

export default function ClinicianPage() {
  return (
    <RoleGuard allow={["doctor"]}>
      {({ user, token, signOut }) => (
        <ClinicianDashboard user={user} token={token} signOut={signOut} />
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
  const [detail, setDetail] = useState<PatientDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiGet("/clinicians/patients", token)
      .then((r) => setPatients(r.items || []))
      .catch((err) => setError((err as Error).message));
  }, [token]);

  const loadDetail = async (patientId: string) => {
    setSelected(patientId);
    setLoading(true);
    setError(null);
    try {
      const r = await apiGet(`/patients/${patientId}/detail`, token);
      setDetail(r);
    } catch (err) {
      setError((err as Error).message);
      setDetail(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main>
      <Topbar
        title="Clinician Dashboard"
        subtitle={`${patients.length} assigned patients`}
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
                onClick={() => loadDetail(p.id)}
              >
                {p.display_name}
              </button>
            ))}
            {patients.length === 0 && <p>No assigned patients.</p>}
          </div>
        </div>

        {loading && (
          <div className="card">
            <p>Loading patient data...</p>
          </div>
        )}

        {detail && !loading && (
          <>
            <div className="card">
              <h3>Patient Info</h3>
              <div className="list">
                <div><strong>Name:</strong> {detail.patient?.display_name}</div>
                <div><strong>ID:</strong> <code>{detail.patient?.id}</code></div>
                <div><strong>Registered:</strong> {detail.patient?.created_at ? new Date(detail.patient.created_at).toLocaleDateString() : "-"}</div>
                <div><strong>Devices:</strong> {detail.devices.length}</div>
                {detail.devices.map((d) => (
                  <div key={d.id} style={{ fontSize: 12 }}>
                    {d.device_type} (since {new Date(d.created_at).toLocaleDateString()})
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <h3>Current Vitals</h3>
              {detail.vitals ? (
                <div className="list">
                  <div><strong>HR:</strong> {detail.vitals.heart_rate ?? "-"} bpm</div>
                  <div><strong>SpO2:</strong> {detail.vitals.spo2 ?? "-"}%</div>
                  <div><strong>Temp:</strong> {detail.vitals.temperature_c ?? "-"} °C</div>
                  <div><strong>Motion:</strong> {detail.vitals.motion ?? "-"}</div>
                  <div><strong>Steps:</strong> {detail.vitals.steps ?? "-"}</div>
                  <div style={{ fontSize: 11, color: "#888" }}>
                    Last updated: {new Date(detail.vitals.ts).toLocaleString()}
                  </div>
                </div>
              ) : (
                <p>No vitals data.</p>
              )}
            </div>
          </>
        )}
      </div>

      {detail && !loading && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card">
            <h3>Vitals History ({detail.vitalsHistory.length} readings)</h3>
            <div className="list" style={{ maxHeight: 280 }}>
              <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid #ddd" }}>
                    <th style={{ textAlign: "left", padding: 4 }}>Time</th>
                    <th>HR</th>
                    <th>SpO2</th>
                    <th>Temp</th>
                    <th>Steps</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.vitalsHistory.map((v, i) => (
                    <tr key={i} style={{ borderBottom: "1px solid #f0f0f0" }}>
                      <td style={{ padding: 4 }}>{new Date(v.ts).toLocaleTimeString()}</td>
                      <td style={{ textAlign: "center" }}>{v.heart_rate ?? "-"}</td>
                      <td style={{ textAlign: "center" }}>{v.spo2 ?? "-"}</td>
                      <td style={{ textAlign: "center" }}>{v.temperature_c ? Number(v.temperature_c).toFixed(1) : "-"}</td>
                      <td style={{ textAlign: "center" }}>{v.steps ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {detail.vitalsHistory.length === 0 && <p>No history.</p>}
            </div>
          </div>

          <div className="card">
            <h3>Alerts ({detail.alerts.length})</h3>
            <div className="list" style={{ maxHeight: 280 }}>
              {detail.alerts.map((a, i) => (
                <div key={i} style={{ fontSize: 13 }}>
                  <strong style={{ color: a.severity === "high" ? "var(--danger)" : "var(--accent-2)" }}>
                    {a.severity.toUpperCase()}
                  </strong>{" "}
                  - {a.message}
                  <span style={{ fontSize: 11, color: "#999", marginLeft: 8 }}>
                    {new Date(a.ts).toLocaleString()}
                  </span>
                </div>
              ))}
              {detail.alerts.length === 0 && <p>No alerts.</p>}
            </div>
          </div>

          <div className="card">
            <h3>AI Insights ({detail.insights.length})</h3>
            <div className="list" style={{ maxHeight: 280 }}>
              {detail.insights.map((ins, i) => (
                <div key={i} style={{ fontSize: 13 }}>
                  {ins.summary}
                  <span style={{ fontSize: 11, color: "#999", marginLeft: 8 }}>
                    ({ins.model}, {new Date(ins.ts).toLocaleString()})
                  </span>
                </div>
              ))}
              {detail.insights.length === 0 && <p>No insights.</p>}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
