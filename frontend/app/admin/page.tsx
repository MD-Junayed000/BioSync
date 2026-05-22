"use client";

import { FormEvent, useEffect, useState } from "react";
import RoleGuard from "../../components/RoleGuard";
import Topbar from "../../components/Topbar";
import { SessionUser, apiGet, apiPost } from "../../lib/api";

type Metrics = {
  patients: number;
  devices: number;
  alerts: number;
  users: number;
};
type UserRow = {
  id: string;
  email: string;
  role: string;
  patient_id: string | null;
  created_at: string;
};
type PatientRow = {
  id: string;
  display_name: string;
  device_count: number;
  created_at: string;
};
type AuditRow = {
  id: string;
  user_id: string | null;
  patient_id: string | null;
  action: string;
  created_at: string;
};

export default function AdminPage() {
  return (
    <RoleGuard allow={["admin"]}>
      {({ user, token, signOut }) => (
        <AdminDashboard user={user} token={token} signOut={signOut} />
      )}
    </RoleGuard>
  );
}

function AdminDashboard({
  user,
  token,
  signOut,
}: {
  user: SessionUser;
  token: string;
  signOut: () => void;
}) {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Create-user form
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState("doctor");
  const [newPassword, setNewPassword] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");

  const refresh = async () => {
    try {
      const [m, u, p, a] = await Promise.all([
        apiGet("/admin/metrics", token),
        apiGet("/admin/users", token),
        apiGet("/admin/patients", token),
        apiGet("/admin/audit-logs?limit=25", token),
      ]);
      setMetrics(m);
      setUsers(u.items || []);
      setPatients(p.items || []);
      setAudit(a.items || []);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    refresh();
  }, [token]);

  const createUser = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiPost(
        "/admin/users",
        {
          email: newEmail.trim(),
          password: newPassword,
          role: newRole,
          displayName: newDisplayName.trim() || undefined,
        },
        token,
      );
      setNewEmail("");
      setNewPassword("");
      setNewDisplayName("");
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <main>
      <Topbar
        title="Admin / Owner Console"
        subtitle="full system access"
        user={user}
        onSignOut={signOut}
      />
      {error && <p className="error">{error}</p>}

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="card">
          <h3>System Metrics</h3>
          {metrics ? (
            <div className="list">
              <div>Users: {metrics.users}</div>
              <div>Patients: {metrics.patients}</div>
              <div>Devices: {metrics.devices}</div>
              <div>Alerts: {metrics.alerts}</div>
            </div>
          ) : (
            <p>Loading...</p>
          )}
        </div>

        <div className="card">
          <h3>Create Privileged User</h3>
          <form onSubmit={createUser}>
            <label>Email</label>
            <input
              className="input"
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
            />
            <label>Role</label>
            <select
              className="input"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value)}
            >
              <option value="admin">admin</option>
              <option value="doctor">doctor</option>
              <option value="caregiver">caregiver</option>
              <option value="patient">patient</option>
            </select>
            <label>Display name (patients)</label>
            <input
              className="input"
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
            />
            <label>Initial password</label>
            <input
              className="input"
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="12+ chars, 3 of 4 classes"
            />
            <button
              className="button"
              type="submit"
              style={{ marginTop: 10 }}
            >
              Create
            </button>
          </form>
        </div>
      </div>

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="card">
          <h3>Users ({users.length})</h3>
          <div className="list" style={{ maxHeight: 320 }}>
            {users.map((u) => (
              <div key={u.id}>
                <strong>{u.role}</strong> - {u.email}
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <h3>Patients ({patients.length})</h3>
          <div className="list" style={{ maxHeight: 320 }}>
            {patients.map((p) => (
              <div key={p.id}>
                {p.display_name} - devices: {p.device_count}
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <h3>Audit Log (recent)</h3>
          <div className="list" style={{ maxHeight: 320 }}>
            {audit.map((row) => (
              <div key={row.id}>
                <code>{row.action}</code> -{" "}
                {new Date(row.created_at).toLocaleString()}
              </div>
            ))}
            {audit.length === 0 && <p>No events yet.</p>}
          </div>
        </div>
      </div>
    </main>
  );
}
