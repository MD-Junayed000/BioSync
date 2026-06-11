"use client";

import { FormEvent, useEffect, useState } from "react";
import RoleGuard from "../../components/RoleGuard";
import Topbar from "../../components/Topbar";
import { SessionUser, apiGet, apiPost } from "../../lib/api";

type Metrics = { patients: number; devices: number; alerts: number; users: number };
type UserRow = { id: string; email: string; role: string; created_at: string };
type PatientRow = { id: string; display_name: string; device_count: number; created_at: string };
type AuditRow = { id: string; user_id: string | null; action: string; created_at: string };
type UsageData = {
  loginsByDay: { day: string; count: number }[];
  registrationsByDay: { day: string; count: number }[];
  activeUsersLast24h: number;
  totalLogins: number;
  failedLogins: number;
  roleBreakdown: { role: string; count: number }[];
};
type DbStatus = {
  database: { name: string; size: string };
  tables: { table_name: string; row_count: number; total_size: string }[];
  extensions: { extname: string; extversion: string }[];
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

function AdminDashboard({ user, token, signOut }: { user: SessionUser; token: string; signOut: () => void }) {
  const [tab, setTab] = useState<"overview" | "users" | "db" | "usage" | "ai-config" | "caregivers" | "assign-doctor" | "support">("overview");
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [dbStatus, setDbStatus] = useState<DbStatus | null>(null);
  const [aiConfig, setAiConfig] = useState<Record<string, string>>({});
  const [aiStatus, setAiStatus] = useState<Record<string, unknown> | null>(null);
  const [aiTest, setAiTest] = useState<Record<string, unknown> | null>(null);
  const [aiEmbeddingModel, setAiEmbeddingModel] = useState("");
  const [aiChatModel, setAiChatModel] = useState("");
  const [aiHfToken, setAiHfToken] = useState("");
  const [aiProvider, setAiProvider] = useState("huggingface");
  const [caregiverMappings, setCaregiverMappings] = useState<{ patient_id: string; display_name: string; caregiver_email: string; linked_at: string }[]>([]);
  const [doctorAssignments, setDoctorAssignments] = useState<{ patient_id: string; patient_name: string; doctor_id: string; doctor_email: string; assigned_at: string }[]>([]);
  const [assignDoctorEmail, setAssignDoctorEmail] = useState("");
  const [assignPatientId, setAssignPatientId] = useState("");
  const [supportTickets, setSupportTickets] = useState<{ id: string; patient_id: string; patient_name: string; patient_email: string; subject: string; message: string; status: string; admin_reply: string | null; replied_at: string | null; created_at: string }[]>([]);
  const [supportFilter, setSupportFilter] = useState<string>("");
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyStatus, setReplyStatus] = useState("resolved");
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
        apiGet("/admin/audit-logs?limit=50", token),
      ]);
      setMetrics(m);
      setUsers(u.items || []);
      setPatients(p.items || []);
      setAudit(a.items || []);
    } catch (err) { setError((err as Error).message); }
  };

  const loadUsage = async () => {
    try {
      const u = await apiGet("/admin/usage", token);
      setUsage(u);
    } catch (err) { setError((err as Error).message); }
  };

  const loadDb = async () => {
    try {
      const d = await apiGet("/admin/db-status", token);
      setDbStatus(d);
    } catch (err) { setError((err as Error).message); }
  };

  const loadAiConfig = async () => {
    try {
      const c = await apiGet("/admin/ai-config", token);
      setAiConfig(c);
      setAiEmbeddingModel(c.embedding_model || "BAAI/bge-large-en-v1.5");
      setAiChatModel(c.chat_model || "meta-llama/Llama-3.1-8B-Instruct");
      setAiProvider(c.provider || "huggingface");
    } catch (err) { setError((err as Error).message); }
    try {
      const s = await apiGet("/admin/ai-status", token);
      setAiStatus(s);
    } catch (_err) { /* worker may be down — non-fatal */ }
  };

  const testAi = async () => {
    setAiTest({ pending: true });
    try {
      const r = await apiPost("/admin/ai-test", {}, token);
      setAiTest(r);
    } catch (err) {
      setAiTest({ ok: false, stage: "request", error: (err as Error).message });
    }
  };

  const loadCaregiverMappings = async () => {
    try {
      const r = await apiGet("/caregivers/admin/mappings", token);
      setCaregiverMappings(r.items || []);
    } catch (err) { setError((err as Error).message); }
  };

  const loadDoctorAssignments = async () => {
    try {
      const r = await apiGet("/admin/doctor-assignments", token);
      setDoctorAssignments(r.items || []);
    } catch (err) { setError((err as Error).message); }
  };

  const assignDoctor = async () => {
    if (!assignDoctorEmail || !assignPatientId) return;
    setError(null);
    try {
      await apiPost("/admin/assign-doctor", {
        doctorEmail: assignDoctorEmail.trim(),
        patientId: assignPatientId,
      }, token);
      setAssignDoctorEmail("");
      setAssignPatientId("");
      await loadDoctorAssignments();
    } catch (err) { setError((err as Error).message); }
  };

  const removeAssignment = async (doctorId: string, patientId: string) => {
    try {
      await apiPost("/admin/remove-doctor-assignment", { doctorId, patientId }, token);
      await loadDoctorAssignments();
    } catch (err) { setError((err as Error).message); }
  };

  const loadSupportTickets = async () => {
    try {
      const query = supportFilter ? `?status=${supportFilter}` : "";
      const r = await apiGet(`/admin/support-messages${query}`, token);
      setSupportTickets(r.items || []);
    } catch (err) { setError((err as Error).message); }
  };

  const replyToTicket = async (messageId: string) => {
    if (!replyText.trim() && !replyStatus) return;
    setError(null);
    try {
      await apiPost(`/admin/support-messages/${messageId}/reply`, {
        adminReply: replyText.trim() || undefined,
        status: replyStatus,
      }, token);
      setReplyingTo(null);
      setReplyText("");
      setReplyStatus("resolved");
      await loadSupportTickets();
    } catch (err) { setError((err as Error).message); }
  };

  const saveAiConfig = async () => {
    setError(null);
    try {
      await apiPost("/admin/ai-config", {
        embedding_model: aiEmbeddingModel,
        chat_model: aiChatModel,
        hf_token: aiHfToken || undefined,
        provider: aiProvider,
      }, token);
      await loadAiConfig();
      setAiHfToken("");
    } catch (err) { setError((err as Error).message); }
  };

  useEffect(() => { refresh(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === "usage") loadUsage(); }, [tab, token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === "db") loadDb(); }, [tab, token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === "ai-config") loadAiConfig(); }, [tab, token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === "caregivers") loadCaregiverMappings(); }, [tab, token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === "assign-doctor") loadDoctorAssignments(); }, [tab, token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === "support") loadSupportTickets(); }, [tab, token, supportFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  const createUser = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiPost("/admin/users", {
        email: newEmail.trim(), password: newPassword, role: newRole,
        displayName: newDisplayName.trim() || undefined,
      }, token);
      setNewEmail(""); setNewPassword(""); setNewDisplayName("");
      await refresh();
    } catch (err) { setError((err as Error).message); }
  };

  return (
    <main>
      <Topbar title="Admin / Owner Console" subtitle="full system access" user={user} onSignOut={signOut} />
      {error && <p className="error">{error}</p>}

      {/* Tab bar */}
      <div style={{ display: "flex", gap: 8, marginBottom: 18, flexWrap: "wrap" }}>
        {(["overview", "usage", "db", "users", "ai-config", "caregivers", "assign-doctor", "support"] as const).map((t) => (
          <button key={t} className={`button ${tab === t ? "" : "secondary"}`} onClick={() => setTab(t)}>
            {t === "overview" ? "Overview"
              : t === "usage" ? "Usage Analytics"
              : t === "db" ? "Database"
              : t === "ai-config" ? "AI Config"
              : t === "caregivers" ? "Caregivers"
              : t === "assign-doctor" ? "Assign Doctor"
              : t === "support" ? "Customer Support"
              : "User Mgmt"}
          </button>
        ))}
      </div>

      {/* OVERVIEW TAB */}
      {tab === "overview" && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card">
            <h3>System Metrics</h3>
            {metrics ? (
              <div className="list">
                <div>Total Users: <strong>{metrics.users}</strong></div>
                <div>Patients: <strong>{metrics.patients}</strong></div>
                <div>Devices: <strong>{metrics.devices}</strong></div>
                <div>Alerts: <strong>{metrics.alerts}</strong></div>
              </div>
            ) : <p>Loading...</p>}
          </div>

          <div className="card">
            <h3>Patients ({patients.length})</h3>
            <div className="list" style={{ maxHeight: 300 }}>
              {patients.map((p) => (
                <div key={p.id}>{p.display_name} - devices: {p.device_count}</div>
              ))}
            </div>
          </div>

          <div className="card">
            <h3>Recent Audit Log</h3>
            <div className="list" style={{ maxHeight: 300 }}>
              {audit.slice(0, 20).map((row) => (
                <div key={row.id} style={{ fontSize: 12 }}>
                  <code>{row.action}</code> - {new Date(row.created_at).toLocaleString()}
                </div>
              ))}
              {audit.length === 0 && <p>No events yet.</p>}
            </div>
          </div>
        </div>
      )}

      {/* USAGE ANALYTICS TAB */}
      {tab === "usage" && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card">
            <h3>Login Summary</h3>
            {usage ? (
              <div className="list">
                <div>Total Logins (all time): <strong>{usage.totalLogins}</strong></div>
                <div>Failed Logins (all time): <strong style={{ color: "var(--danger)" }}>{usage.failedLogins}</strong></div>
                <div>Active Users (last 24h): <strong style={{ color: "var(--accent)" }}>{usage.activeUsersLast24h}</strong></div>
              </div>
            ) : <p>Loading...</p>}
          </div>

          <div className="card">
            <h3>Users by Role</h3>
            {usage ? (
              <div className="list">
                {usage.roleBreakdown.map((r) => (
                  <div key={r.role}><strong>{r.role}:</strong> {r.count}</div>
                ))}
              </div>
            ) : <p>Loading...</p>}
          </div>

          <div className="card">
            <h3>Logins by Day (last 30 days)</h3>
            {usage && usage.loginsByDay.length > 0 ? (
              <div className="list" style={{ maxHeight: 300 }}>
                {usage.loginsByDay.map((d) => (
                  <div key={d.day} style={{ fontSize: 12 }}>
                    {d.day}: <strong>{d.count}</strong> logins
                  </div>
                ))}
              </div>
            ) : <p>No login data yet.</p>}
          </div>

          <div className="card">
            <h3>Registrations by Day</h3>
            {usage && usage.registrationsByDay.length > 0 ? (
              <div className="list" style={{ maxHeight: 300 }}>
                {usage.registrationsByDay.map((d) => (
                  <div key={d.day} style={{ fontSize: 12 }}>
                    {d.day}: <strong>{d.count}</strong> new users
                  </div>
                ))}
              </div>
            ) : <p>No registration data yet.</p>}
          </div>
        </div>
      )}

      {/* DATABASE TAB */}
      {tab === "db" && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card">
            <h3>Database Info</h3>
            {dbStatus ? (
              <div className="list">
                <div><strong>Name:</strong> {dbStatus.database.name}</div>
                <div><strong>Total Size:</strong> {dbStatus.database.size}</div>
                <div><strong>Extensions:</strong> {dbStatus.extensions.map(e => `${e.extname} v${e.extversion}`).join(", ")}</div>
              </div>
            ) : <p>Loading...</p>}
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid #eee" }}>
              <h4>Database Management</h4>
              <a
                href="http://localhost:5050"
                target="_blank"
                rel="noopener noreferrer"
                className="button"
                style={{ display: "inline-block", marginTop: 8 }}
              >
                Open pgAdmin (GUI)
              </a>
              <p style={{ fontSize: 11, color: "#888", marginTop: 6 }}>
                Login: admin@admin.com / admin<br />
                Server: host=db, port=5432, db=health, user=app, pass=app
              </p>
            </div>
          </div>

          <div className="card" style={{ gridColumn: "span 2" }}>
            <h3>Tables</h3>
            {dbStatus ? (
              <table className="db-table">
                <thead>
                  <tr>
                    <th>Table</th>
                    <th>Rows</th>
                    <th>Size</th>
                  </tr>
                </thead>
                <tbody>
                  {dbStatus.tables.map((t) => (
                    <tr key={t.table_name}>
                      <td><code>{t.table_name}</code></td>
                      <td>{t.row_count}</td>
                      <td>{t.total_size}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p>Loading...</p>}
          </div>
        </div>
      )}

      {/* USER MANAGEMENT TAB */}
      {tab === "users" && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card">
            <h3>Create Privileged User</h3>
            <form onSubmit={createUser}>
              <label>Email</label>
              <input className="input" type="email" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
              <label>Role</label>
              <select className="input" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                <option value="admin">admin</option>
                <option value="doctor">doctor</option>
                <option value="patient">patient</option>
              </select>
              <p style={{ fontSize: 11, color: "#888", marginTop: 4 }}>
                Caregivers can no longer be created here — patients invite their
                own caregivers from the patient dashboard.
              </p>
              <label>Display name</label>
              <input className="input" value={newDisplayName} onChange={(e) => setNewDisplayName(e.target.value)} />
              <label>Password</label>
              <input className="input" type="password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="12+ chars" />
              <button className="button" type="submit" style={{ marginTop: 10 }}>Create</button>
            </form>
          </div>

          <div className="card" style={{ gridColumn: "span 2" }}>
            <h3>All Users ({users.length})</h3>
            <div className="list" style={{ maxHeight: 400 }}>
              <table className="db-table">
                <thead>
                  <tr><th>Email</th><th>Role</th><th>Created</th></tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>{u.email}</td>
                      <td><strong>{u.role}</strong></td>
                      <td>{new Date(u.created_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* AI CONFIG TAB */}
      {tab === "ai-config" && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card">
            <h3>AI Model Configuration</h3>
            <p style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 12 }}>
              Configure Hugging Face models for the RAG chat system.
              The embedding model converts PDF text to vectors; the chat model generates responses.
            </p>
            <label>Provider</label>
            <select className="input" value={aiProvider} onChange={(e) => setAiProvider(e.target.value)}>
              <option value="huggingface">Hugging Face</option>
              <option value="openai">OpenAI</option>
            </select>

            <label>Embedding Model</label>
            <input className="input" value={aiEmbeddingModel} onChange={(e) => setAiEmbeddingModel(e.target.value)}
              placeholder="BAAI/bge-large-en-v1.5" />
            <p style={{ fontSize: 11, color: "#888" }}>Recommended: BAAI/bge-large-en-v1.5 (1024 dims)</p>

            <label>Chat Model (LLM)</label>
            <input className="input" value={aiChatModel} onChange={(e) => setAiChatModel(e.target.value)}
              placeholder="meta-llama/Llama-3.1-8B-Instruct" />
            <p style={{ fontSize: 11, color: "#888" }}>Recommended: meta-llama/Llama-3.1-8B-Instruct</p>

            <label>Hugging Face Token</label>
            <input className="input" type="password" value={aiHfToken} onChange={(e) => setAiHfToken(e.target.value)}
              placeholder={aiConfig.hf_token_masked || "hf_..."} />
            <p style={{ fontSize: 11, color: "#888" }}>
              Current: {aiConfig.hf_token_masked || "not set"}.
              Leave blank to keep existing token.
            </p>

            <button className="button" onClick={saveAiConfig} style={{ marginTop: 14 }}>
              Save Configuration
            </button>
          </div>

          <div className="card">
            <h3>Live AI Status</h3>
            {aiStatus ? (
              <div className="list" style={{ fontSize: 13 }}>
                <div>
                  <strong>Active provider:</strong>{" "}
                  <code style={{
                    color: aiStatus.active_provider === "huggingface" ? "var(--accent)" :
                           aiStatus.active_provider === "openai"      ? "var(--accent)" :
                           "var(--danger)",
                  }}>
                    {String(aiStatus.active_provider)}
                  </code>
                </div>
                <div><strong>Configured:</strong> {String(aiStatus.configured_provider)}</div>
                <div><strong>HF token saved:</strong> {String(aiStatus.hf_token_present)} {aiStatus.hf_token_masked ? `(${aiStatus.hf_token_masked})` : ""}</div>
                <div><strong>Embedding:</strong> <code>{String(aiStatus.embedding_model)}</code></div>
                <div><strong>Chat model:</strong> <code>{String(aiStatus.chat_model)}</code></div>
                <div style={{ fontSize: 11, color: "#666" }}>{String(aiStatus.reason)}</div>
              </div>
            ) : <p style={{ fontSize: 12 }}>No status yet — open the tab once after the worker boots.</p>}

            <button className="button secondary" onClick={testAi} style={{ marginTop: 10 }}>
              Test Connection
            </button>
            {aiTest && (
              <div style={{ marginTop: 10, fontSize: 12 }}>
                {aiTest.pending ? <span>Testing…</span> :
                 aiTest.ok ? (
                  <span style={{ color: "var(--accent)" }}>
                    OK — model <code>{String(aiTest.model)}</code> replied:
                    <br />“{String(aiTest.sample_reply)}”
                  </span>
                 ) : (
                  <span style={{ color: "var(--danger)" }}>
                    FAILED at <code>{String(aiTest.stage || "?")}</code>:{" "}
                    {String(aiTest.error || "unknown error")}
                  </span>
                 )
                }
              </div>
            )}
          </div>

          <div className="card">
            <h3>How It Works</h3>
            <div className="list" style={{ fontSize: 13 }}>
              <div><strong>1. Embedding:</strong> Text is sent to the embedding model API and stored as a vector in PostgreSQL (pgvector).</div>
              <div><strong>2. Chat Query:</strong> When the user asks a question, it is embedded and matched against ONLY that chat&apos;s documents.</div>
              <div><strong>3. Isolation:</strong> Each &quot;New Chat&quot; is completely isolated — no access to previous chat histories or documents.</div>
              <div><strong>4. Patient Context:</strong> The AI always has access to the patient&apos;s current vitals (HR, SpO2, temperature).</div>
              <div><strong>5. Memory:</strong> The last 10 messages from the current chat are sent as context for continuity.</div>
              <div><strong>6. Response:</strong> The chat model receives patient data + conversation history and generates a reply.</div>
            </div>
          </div>

          <div className="card">
            <h3>Database Tables (RAG)</h3>
            <div className="list" style={{ fontSize: 12 }}>
              <div><code>ai_config</code> — Stores model settings (this page)</div>
              <div><code>rag_chats</code> — Individual chat sessions (isolated)</div>
              <div><code>rag_chat_messages</code> — Messages per chat (memory)</div>
              <div><code>rag_documents</code> — PDF chunks + vector embeddings per chat</div>
            </div>
          </div>
        </div>
      )}
      {/* CAREGIVER MAPPINGS TAB */}
      {tab === "caregivers" && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card" style={{ gridColumn: "span 3" }}>
            <h3>Patient ↔ Caregiver Mappings</h3>
            <p style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 8 }}>
              Caregivers can only be added through a <em>patient invite</em>. Admins
              can audit existing links here but cannot mint caregiver accounts directly.
            </p>
            {caregiverMappings.length === 0 ? (
              <p>No caregivers linked yet.</p>
            ) : (
              <table className="db-table">
                <thead>
                  <tr><th>Patient</th><th>Caregiver email</th><th>Linked at</th></tr>
                </thead>
                <tbody>
                  {caregiverMappings.map((m) => (
                    <tr key={`${m.patient_id}-${m.caregiver_email}`}>
                      <td>{m.display_name}</td>
                      <td><code>{m.caregiver_email}</code></td>
                      <td>{new Date(m.linked_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ASSIGN DOCTOR TAB */}
      {tab === "assign-doctor" && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card">
            <h3>Assign Doctor to Patient</h3>
            <p style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 12 }}>
              Assign a doctor (must be created in User Mgmt first with role &quot;doctor&quot;)
              to a patient. The doctor will only see assigned patients in their dashboard.
              A single doctor can be assigned to multiple patients.
            </p>
            <label>Doctor Email</label>
            <input
              className="input"
              type="email"
              placeholder="doctor@example.com"
              value={assignDoctorEmail}
              onChange={(e) => setAssignDoctorEmail(e.target.value)}
            />
            <label>Patient</label>
            <select className="input" value={assignPatientId} onChange={(e) => setAssignPatientId(e.target.value)}>
              <option value="">-- Select Patient --</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>{p.display_name} ({p.id.slice(0, 8)}...)</option>
              ))}
            </select>
            <button
              className="button"
              style={{ marginTop: 10 }}
              disabled={!assignDoctorEmail || !assignPatientId}
              onClick={assignDoctor}
            >
              Assign Doctor
            </button>
          </div>

          <div className="card" style={{ gridColumn: "span 2" }}>
            <h3>Current Doctor ↔ Patient Assignments</h3>
            {doctorAssignments.length === 0 ? (
              <p>No doctor assignments yet. Use the form to assign a doctor to a patient.</p>
            ) : (
              <table className="db-table">
                <thead>
                  <tr><th>Doctor Email</th><th>Patient</th><th>Assigned</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {doctorAssignments.map((a) => (
                    <tr key={`${a.doctor_id}-${a.patient_id}`}>
                      <td><code>{a.doctor_email}</code></td>
                      <td>{a.patient_name}</td>
                      <td>{new Date(a.assigned_at).toLocaleDateString()}</td>
                      <td>
                        <button
                          className="button secondary"
                          style={{ padding: "2px 8px", fontSize: 11 }}
                          onClick={() => removeAssignment(a.doctor_id, a.patient_id)}
                        >Remove</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* CUSTOMER SUPPORT TAB */}
      {tab === "support" && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="card" style={{ gridColumn: "span 3" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Customer Support Messages</h3>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <label style={{ fontSize: 12, margin: 0 }}>Filter:</label>
                <select
                  className="input"
                  style={{ width: "auto", minWidth: 120 }}
                  value={supportFilter}
                  onChange={(e) => setSupportFilter(e.target.value)}
                >
                  <option value="">All</option>
                  <option value="open">Open</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
            </div>
            <p style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 12 }}>
              Support requests from patients. You can reply and update the status of each ticket.
            </p>

            {supportTickets.length === 0 ? (
              <p>No support messages{supportFilter ? ` with status "${supportFilter}"` : ""}.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {supportTickets.map((t) => (
                  <div key={t.id} style={{ border: "1px solid #eee", borderRadius: 8, padding: 14 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}>
                          <strong style={{ fontSize: 14 }}>{t.subject}</strong>
                          <span style={{
                            fontSize: 10,
                            fontWeight: 700,
                            color: t.status === "open" ? "#e67e22" :
                                   t.status === "in_progress" ? "var(--accent-2)" :
                                   t.status === "resolved" ? "var(--accent)" : "#888",
                            textTransform: "uppercase",
                            padding: "2px 6px",
                            borderRadius: 4,
                            background: t.status === "open" ? "#e67e2215" :
                                        t.status === "in_progress" ? "#3498db15" :
                                        t.status === "resolved" ? "#27ae6015" : "#88888815",
                          }}>
                            {t.status.replace("_", " ")}
                          </span>
                        </div>
                        <p style={{ fontSize: 12, color: "#555", margin: "2px 0" }}>
                          <strong>From:</strong> {t.patient_name} ({t.patient_email})
                        </p>
                        <p style={{ fontSize: 13, color: "#333", margin: "8px 0" }}>{t.message}</p>
                        <p style={{ fontSize: 11, color: "#888" }}>
                          Submitted: {new Date(t.created_at).toLocaleString()}
                        </p>

                        {t.admin_reply && (
                          <div style={{ marginTop: 8, padding: 8, background: "#f0f9ff", borderRadius: 6, borderLeft: "3px solid var(--accent)" }}>
                            <strong style={{ fontSize: 11, color: "var(--accent)" }}>Your Reply:</strong>
                            <p style={{ fontSize: 12, margin: "4px 0 0" }}>{t.admin_reply}</p>
                            {t.replied_at && (
                              <p style={{ fontSize: 10, color: "#888", marginTop: 2 }}>
                                {new Date(t.replied_at).toLocaleString()}
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      <button
                        className="button secondary"
                        style={{ fontSize: 11, padding: "4px 10px", whiteSpace: "nowrap" }}
                        onClick={() => {
                          setReplyingTo(replyingTo === t.id ? null : t.id);
                          setReplyText(t.admin_reply || "");
                          setReplyStatus(t.status === "open" ? "in_progress" : "resolved");
                        }}
                      >
                        {replyingTo === t.id ? "Cancel" : "Reply"}
                      </button>
                    </div>

                    {replyingTo === t.id && (
                      <div style={{ marginTop: 12, padding: 12, background: "#fafafa", borderRadius: 6 }}>
                        <label style={{ fontSize: 12 }}>Update Status</label>
                        <select
                          className="input"
                          value={replyStatus}
                          onChange={(e) => setReplyStatus(e.target.value)}
                          style={{ marginBottom: 8 }}
                        >
                          <option value="open">Open</option>
                          <option value="in_progress">In Progress</option>
                          <option value="resolved">Resolved</option>
                          <option value="closed">Closed</option>
                        </select>
                        <label style={{ fontSize: 12 }}>Reply Message</label>
                        <textarea
                          className="input"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder="Type your reply to the patient..."
                          rows={3}
                          style={{ resize: "vertical" }}
                        />
                        <button
                          className="button"
                          style={{ marginTop: 8 }}
                          onClick={() => replyToTicket(t.id)}
                          disabled={!replyText.trim() && replyStatus === t.status}
                        >
                          Send Reply
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
