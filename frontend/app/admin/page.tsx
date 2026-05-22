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
  const [tab, setTab] = useState<"overview" | "users" | "db" | "usage" | "ai-config">("overview");
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [dbStatus, setDbStatus] = useState<DbStatus | null>(null);
  const [aiConfig, setAiConfig] = useState<Record<string, string>>({});
  const [aiEmbeddingModel, setAiEmbeddingModel] = useState("");
  const [aiChatModel, setAiChatModel] = useState("");
  const [aiHfToken, setAiHfToken] = useState("");
  const [aiProvider, setAiProvider] = useState("huggingface");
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

  useEffect(() => { refresh(); }, [token]);
  useEffect(() => { if (tab === "usage") loadUsage(); }, [tab]);
  useEffect(() => { if (tab === "db") loadDb(); }, [tab]);
  useEffect(() => { if (tab === "ai-config") loadAiConfig(); }, [tab]);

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
        {(["overview", "usage", "db", "users", "ai-config"] as const).map((t) => (
          <button key={t} className={`button ${tab === t ? "" : "secondary"}`} onClick={() => setTab(t)}>
            {t === "overview" ? "Overview" : t === "usage" ? "Usage Analytics" : t === "db" ? "Database" : t === "ai-config" ? "AI Config" : "User Mgmt"}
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
                <option value="caregiver">caregiver</option>
                <option value="patient">patient</option>
              </select>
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
            <h3>How It Works</h3>
            <div className="list" style={{ fontSize: 13 }}>
              <div><strong>1. PDF Upload:</strong> Patient uploads a PDF in a chat session. It gets split into ~500-char chunks.</div>
              <div><strong>2. Embedding:</strong> Each chunk is sent to the embedding model API and stored as a vector in PostgreSQL (pgvector).</div>
              <div><strong>3. Chat Query:</strong> When the user asks a question, it is embedded and matched against ONLY that chat&apos;s documents.</div>
              <div><strong>4. Isolation:</strong> Each &quot;New Chat&quot; is completely isolated — no access to previous chat histories or documents.</div>
              <div><strong>5. Memory:</strong> The last 10 messages from the current chat are sent as context for continuity.</div>
              <div><strong>6. Response:</strong> The chat model receives the relevant PDF context + conversation history and generates a reply.</div>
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
    </main>
  );
}
