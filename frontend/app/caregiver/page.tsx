"use client";

import { useEffect, useState } from "react";
import RoleGuard from "../../components/RoleGuard";
import Topbar from "../../components/Topbar";
import { SessionUser, apiGet } from "../../lib/api";

// Caregiver view: deliberately redacted. Backend's /summary endpoint
// detects role=caregiver and returns:
//   - patient { id, display_name }
//   - last_seen
//   - status (stable | needs_attention)
//   - alerts_24h { high?: n, medium?: n, info?: n }
//   - recent_high_alerts [{ ts, message }]
// No raw vitals, no chat content, no AI insight model details.

type Patient = { id: string; display_name: string };
type RedactedSummary = {
  patient: Patient | null;
  last_seen: string | null;
  status: "stable" | "needs_attention";
  alerts_24h: Record<string, number>;
  recent_high_alerts: { ts: string; message: string }[];
};

export default function CaregiverPage() {
  return (
    <RoleGuard allow={["caregiver"]}>
      {({ user, token, signOut }) => (
        <CaregiverDashboard user={user} token={token} signOut={signOut} />
      )}
    </RoleGuard>
  );
}

function CaregiverDashboard({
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
  const [summary, setSummary] = useState<RedactedSummary | null>(null);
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
      setSummary(r as RedactedSummary);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const statusColor = summary?.status === "needs_attention" ? "var(--danger)" : "var(--accent)";
  const statusLabel = summary?.status === "needs_attention" ? "Needs Attention" : "Stable";

  return (
    <main>
      <Topbar
        title="Caregiver Overview"
        subtitle={`${patients.length} assigned`}
        user={user}
        onSignOut={signOut}
      />
      {error && <p className="error">{error}</p>}

      <p className="badge" style={{ marginBottom: 16 }}>
        Caregiver view: high-level status only. For privacy, raw vitals,
        chat content, and detailed medical history are not shown.
      </p>

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="card">
          <h3>Loved Ones</h3>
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
          <h3>Status</h3>
          {summary ? (
            <div className="list">
              <div>
                <strong>{summary.patient?.display_name ?? "—"}</strong>
              </div>
              <div style={{ fontSize: 22, fontWeight: 700, color: statusColor }}>
                {statusLabel}
              </div>
              {summary.last_seen && (
                <div style={{ fontSize: 12, color: "#666" }}>
                  Last reading: {new Date(summary.last_seen).toLocaleString()}
                </div>
              )}
            </div>
          ) : (
            <p>Select a person to see their status.</p>
          )}
        </div>

        <div className="card">
          <h3>Alerts (last 24 h)</h3>
          {summary ? (
            <div className="list">
              {(["high", "medium", "info"] as const).map((sev) => (
                <div key={sev}>
                  <strong style={{
                    color: sev === "high" ? "var(--danger)" :
                           sev === "medium" ? "var(--accent-2)" : "var(--ink-soft)",
                  }}>
                    {sev.toUpperCase()}
                  </strong>: {summary.alerts_24h[sev] ?? 0}
                </div>
              ))}
            </div>
          ) : (
            <p>—</p>
          )}
        </div>
      </div>

      {summary && summary.recent_high_alerts.length > 0 && (
        <div className="card">
          <h3>Recent critical alerts</h3>
          <div className="list">
            {summary.recent_high_alerts.map((a, i) => (
              <div key={i}>
                <strong style={{ color: "var(--danger)" }}>HIGH</strong> — {a.message}
                <span style={{ fontSize: 11, color: "#666", marginLeft: 8 }}>
                  ({new Date(a.ts).toLocaleString()})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
