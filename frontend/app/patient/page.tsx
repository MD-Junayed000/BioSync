"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";
import RoleGuard from "../../components/RoleGuard";
import Topbar from "../../components/Topbar";
import { API_BASE, SessionUser, apiGet, apiPost, session, wsUrl } from "../../lib/api";

// ----------------------- Types ----------------------------------------------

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

type RagChat = { id: string; title: string; created_at: string };
type RagMessage = { role: "user" | "assistant" | "system"; content: string };

type CaregiverRow = { user_id: string; email: string; linked_at: string };
type InviteRow = {
  id: string;
  email: string;
  status: "pending" | "accepted" | "revoked" | "expired";
  created_at: string;
  expires_at: string;
};
type HealthVerdict = {
  status: string;
  summary: string;
  recommendations: string[];
  severity: string;
  timestamp: string;
  vitals_snapshot?: Record<string, unknown>;
};

type SupportTicket = {
  id: string;
  subject: string;
  message: string;
  status: "open" | "in_progress" | "resolved" | "closed";
  admin_reply: string | null;
  replied_at: string | null;
  created_at: string;
};

// ----------------------- Page wrapper ---------------------------------------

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
  const [healthVerdict, setHealthVerdict] = useState<HealthVerdict | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // ---- Load AI health verdict -----------------------------------------------
  useEffect(() => {
    if (!patientId) return;
    apiGet(`/patients/${patientId}/health-verdict`, token)
      .then((r) => setHealthVerdict(r))
      .catch(() => { /* non-fatal */ });
  }, [patientId, token]);

  // ---- Live vitals via WebSocket -------------------------------------------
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
      } catch (err) {
        setError((err as Error).message);
      }
    })();

    const ws = new WebSocket(wsUrl(token));
    wsRef.current = ws;
    ws.onopen = () => {
      setStatus("connected");
      ws.send(JSON.stringify({ type: "subscribe", patientId }));
    };
    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === "vitals") setVitals(payload.data);
        if (payload.type === "alert") setAlerts((p) => [payload.data, ...p].slice(0, 10));
      } catch (_err) { /* ignore */ }
    };
    ws.onclose = () => setStatus("disconnected");

    return () => { cancelled = true; ws.close(); };
  }, [patientId, token]);

  return (
    <main>
      <Topbar
        title="My Health Dashboard"
        subtitle={`live: ${status}`}
        user={user}
        onSignOut={signOut}
      />
      {error && <p className="error">{error}</p>}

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
          ) : <p>Waiting for data from your device...</p>}
          {vitals?.ts && (
            <p style={{ fontSize: 11, color: "#888", marginTop: 8 }}>
              Last updated: {new Date(vitals.ts).toLocaleString()}
            </p>
          )}
        </div>

        <div className="card">
          <h3>Alerts</h3>
          <div className="list">
            {alerts.map((a, i) => (
              <div key={`${a.ts}-${i}`}>
                <strong style={{ color: a.severity === "high" ? "var(--danger)" : "var(--accent-2)" }}>
                  {a.severity.toUpperCase()}
                </strong>{" "}
                - {a.message}
              </div>
            ))}
            {alerts.length === 0 && <p>No alerts. All looks good!</p>}
          </div>
        </div>

        <div className="card">
          <h3>AI Insights</h3>
          <div className="list">
            {insights.map((ins, i) => (
              <div key={`${ins.ts}-${i}`}>{ins.summary}</div>
            ))}
            {insights.length === 0 && <p>No insights yet.</p>}
          </div>
        </div>
      </div>

      {/* AI Health Verdict */}
      {healthVerdict && (
        <div className="card" style={{ marginBottom: 18 }}>
          <h3>AI Health Verdict</h3>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
            <span style={{
              fontSize: 18,
              fontWeight: 700,
              color: healthVerdict.severity === "high" ? "var(--danger)" :
                     healthVerdict.severity === "medium" ? "var(--accent-2)" : "var(--accent)",
            }}>
              {healthVerdict.status?.toUpperCase()}
            </span>
            <span style={{ fontSize: 12, color: "#666" }}>
              Updated: {new Date(healthVerdict.timestamp).toLocaleString()}
            </span>
          </div>
          <p style={{ fontSize: 14, marginBottom: 12 }}>{healthVerdict.summary}</p>
          {healthVerdict.recommendations && healthVerdict.recommendations.length > 0 && (
            <div>
              <strong style={{ fontSize: 13 }}>Recommendations:</strong>
              <ul style={{ margin: "4px 0 0 16px", fontSize: 13 }}>
                {healthVerdict.recommendations.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <CaregiverInvitePanel patientId={patientId} token={token} />

      <CustomerSupportPanel patientId={patientId} token={token} />

      <RagChatbot patientId={patientId} token={token} />
    </main>
  );
}

// ============================================================================
// Caregiver invite panel
// ============================================================================

function CaregiverInvitePanel({ patientId, token }: { patientId: string; token: string }) {
  const [inviteEmail, setInviteEmail] = useState("");
  const [caregivers, setCaregivers] = useState<CaregiverRow[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const r = await apiGet("/caregivers/mine", token);
      setCaregivers(r.caregivers || []);
      setInvites(r.invites || []);
    } catch (e) { setErr((e as Error).message); }
  };

  useEffect(() => { refresh(); }, [patientId, token]);

  const sendInvite = async () => {
    setBusy(true); setMsg(null); setErr(null); setShareUrl(null);
    try {
      const r = await apiPost("/caregivers/invite", { email: inviteEmail.trim() }, token);
      setMsg(`Invite sent to ${inviteEmail}.`);
      if (r.acceptUrl) setShareUrl(r.acceptUrl); // stub-mode dev: no email actually sent
      setInviteEmail("");
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally { setBusy(false); }
  };

  const revoke = async (userId: string) => {
    try {
      await fetch(`${API_BASE}/caregivers/${userId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      await refresh();
    } catch (e) { setErr((e as Error).message); }
  };

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <h3>My Caregivers</h3>
      <p style={{ fontSize: 12, color: "var(--ink-soft)" }}>
        Caregivers receive a high-level health summary and critical alerts —
        they cannot see raw vitals or your medical chat. You can revoke access
        at any time.
      </p>

      <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 220px" }}>
          <label>Invite by email</label>
          <input
            className="input"
            type="email"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="caregiver@example.com"
          />
        </div>
        <button
          className="button"
          disabled={busy || !inviteEmail.includes("@")}
          onClick={sendInvite}
        >
          {busy ? "Sending..." : "Send invite"}
        </button>
      </div>
      {msg && <p style={{ fontSize: 12, color: "var(--accent)", marginTop: 6 }}>{msg}</p>}
      {shareUrl && (
        <p style={{ fontSize: 11, color: "#666", marginTop: 6 }}>
          Email is in stub mode (SMTP not configured). Share this link manually:
          <br /><code style={{ wordBreak: "break-all" }}>{shareUrl}</code>
        </p>
      )}
      {err && <p className="error">{err}</p>}

      <h4 style={{ marginTop: 14 }}>Active caregivers ({caregivers.length})</h4>
      {caregivers.length === 0 ? (
        <p style={{ fontSize: 12 }}>No caregivers yet.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {caregivers.map((c) => (
            <li key={c.user_id} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", fontSize: 13 }}>
              <span><code>{c.email}</code></span>
              <button
                className="button secondary"
                style={{ padding: "2px 8px", fontSize: 12 }}
                onClick={() => revoke(c.user_id)}
              >Revoke</button>
            </li>
          ))}
        </ul>
      )}

      {invites.filter((i) => i.status === "pending").length > 0 && (
        <>
          <h4 style={{ marginTop: 14 }}>Pending invites</h4>
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {invites.filter((i) => i.status === "pending").map((i) => (
              <li key={i.id} style={{ fontSize: 12 }}>
                <code>{i.email}</code> — expires {new Date(i.expires_at).toLocaleDateString()}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ============================================================================
// Customer Support Panel
// ============================================================================

function CustomerSupportPanel({ patientId, token }: { patientId: string; token: string }) {
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const loadTickets = async () => {
    try {
      const r = await apiGet(`/patients/${patientId}/support`, token);
      setTickets(r.items || []);
    } catch (e) { setErr((e as Error).message); }
  };

  useEffect(() => { loadTickets(); }, [patientId, token]);

  const submitTicket = async () => {
    if (!subject.trim() || !message.trim()) return;
    setBusy(true); setMsg(null); setErr(null);
    try {
      await apiPost(`/patients/${patientId}/support`, {
        subject: subject.trim(),
        message: message.trim(),
      }, token);
      setMsg("Your support request has been submitted. Our team will respond shortly.");
      setSubject("");
      setMessage("");
      await loadTickets();
    } catch (e) {
      setErr((e as Error).message);
    } finally { setBusy(false); }
  };

  const statusColor = (status: string) => {
    switch (status) {
      case "open": return "#e67e22";
      case "in_progress": return "var(--accent-2)";
      case "resolved": return "var(--accent)";
      case "closed": return "#888";
      default: return "#666";
    }
  };

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <h3>Customer Support</h3>
      <p style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 12 }}>
        Need help? Submit a support request and our admin team will get back to you.
      </p>

      {/* Submit form */}
      <div style={{ marginBottom: 16 }}>
        <label>Subject</label>
        <input
          className="input"
          type="text"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Brief description of your issue"
          maxLength={200}
        />
        <label style={{ marginTop: 8 }}>Message</label>
        <textarea
          className="input"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Describe your issue in detail..."
          rows={4}
          maxLength={5000}
          style={{ resize: "vertical", minHeight: 80 }}
        />
        <button
          className="button"
          disabled={busy || !subject.trim() || !message.trim()}
          onClick={submitTicket}
          style={{ marginTop: 10 }}
        >
          {busy ? "Submitting..." : "Submit Support Request"}
        </button>
      </div>

      {msg && <p style={{ fontSize: 12, color: "var(--accent)", marginTop: 6 }}>{msg}</p>}
      {err && <p className="error">{err}</p>}

      {/* Previous tickets */}
      <div style={{ borderTop: "1px solid #eee", paddingTop: 12, marginTop: 12 }}>
        <button
          className="button secondary"
          style={{ fontSize: 12, padding: "4px 12px" }}
          onClick={() => setShowHistory((p) => !p)}
        >
          {showHistory ? "Hide" : "Show"} My Tickets ({tickets.length})
        </button>

        {showHistory && (
          <div style={{ marginTop: 12 }}>
            {tickets.length === 0 ? (
              <p style={{ fontSize: 12, color: "#888" }}>No support tickets yet.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {tickets.map((t) => (
                  <div key={t.id} style={{ border: "1px solid #eee", borderRadius: 8, padding: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                      <strong style={{ fontSize: 14 }}>{t.subject}</strong>
                      <span style={{
                        fontSize: 11,
                        fontWeight: 600,
                        color: statusColor(t.status),
                        textTransform: "uppercase",
                        padding: "2px 8px",
                        borderRadius: 4,
                        background: `${statusColor(t.status)}15`,
                      }}>
                        {t.status.replace("_", " ")}
                      </span>
                    </div>
                    <p style={{ fontSize: 13, color: "#444", margin: "4px 0" }}>{t.message}</p>
                    <p style={{ fontSize: 11, color: "#888" }}>
                      Submitted: {new Date(t.created_at).toLocaleString()}
                    </p>
                    {t.admin_reply && (
                      <div style={{ marginTop: 8, padding: 8, background: "#f0f9ff", borderRadius: 6, borderLeft: "3px solid var(--accent)" }}>
                        <strong style={{ fontSize: 12, color: "var(--accent)" }}>Admin Reply:</strong>
                        <p style={{ fontSize: 13, margin: "4px 0 0" }}>{t.admin_reply}</p>
                        {t.replied_at && (
                          <p style={{ fontSize: 11, color: "#888", marginTop: 4 }}>
                            Replied: {new Date(t.replied_at).toLocaleString()}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// RAG chatbot panel (sessions + PDF upload + isolated chat)
// ============================================================================

function RagChatbot({ patientId, token }: { patientId: string; token: string }) {
  const [open, setOpen] = useState(false);
  const [chats, setChats] = useState<RagChat[]>([]);
  const [activeChat, setActiveChat] = useState<RagChat | null>(null);
  const [messages, setMessages] = useState<RagMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const refreshChats = async () => {
    try {
      const r = await apiGet(`/patients/${patientId}/rag/chats`, token);
      setChats(r.items || []);
    } catch (_e) { /* worker may be cold */ }
  };

  const loadMessages = async (chatId: string) => {
    try {
      const r = await apiGet(`/patients/${patientId}/rag/messages/${chatId}`, token);
      setMessages(r.items || []);
    } catch (_e) { setMessages([]); }
  };

  useEffect(() => { if (open) refreshChats(); }, [open, patientId, token]);
  useEffect(() => { if (activeChat) loadMessages(activeChat.id); }, [activeChat]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, open]);

  const newChat = async () => {
    setBusy(true); setStatusMsg(null);
    try {
      const r = await apiPost(
        `/patients/${patientId}/rag/new-chat`,
        { title: `Chat ${new Date().toLocaleString()}` },
        token,
      );
      const fresh: RagChat = { id: r.chat_id, title: r.title, created_at: r.created_at };
      setChats((p) => [fresh, ...p]);
      setActiveChat(fresh);
      setMessages([]);
    } catch (e) { setStatusMsg((e as Error).message); }
    finally { setBusy(false); }
  };

  const send = async () => {
    if (!activeChat || !draft.trim()) return;
    const text = draft.trim();
    setDraft("");
    setMessages((p) => [...p, { role: "user", content: text }]);
    setBusy(true);
    try {
      const r = await apiPost(
        `/patients/${patientId}/rag/chat`,
        { chat_id: activeChat.id, message: text },
        token,
      );
      if (r.reply) setMessages((p) => [...p, { role: "assistant", content: r.reply }]);
    } catch (e) {
      setMessages((p) => [...p, { role: "assistant", content: `(error: ${(e as Error).message})` }]);
    } finally { setBusy(false); }
  };

  const onUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeChat) return;
    if (file.type !== "application/pdf") {
      setStatusMsg("Only PDF files are accepted.");
      return;
    }
    setUploading(true); setStatusMsg(null);
    try {
      const fd = new FormData();
      fd.append("chat_id", activeChat.id);
      fd.append("file", file);
      const res = await fetch(
        `${API_BASE}/patients/${patientId}/rag/upload-pdf`,
        { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatusMsg(
        `Uploaded "${file.name}" — ${data.chunks ?? 0} chunks indexed${
          data.skipped ? ` (${data.skipped} skipped)` : ""
        }.`,
      );
    } catch (err) {
      setStatusMsg((err as Error).message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <>
      <button className="chatbot-fab" onClick={() => setOpen((p) => !p)} title="Health Assistant">
        {open ? "\u2715" : "\uD83D\uDCAC"}
      </button>

      {open && (
        <div className="chatbot-panel" style={{ width: 460, height: 560 }}>
          <div className="chatbot-header">
            <h4>Health Assistant</h4>
            <button className="chatbot-close" onClick={() => setOpen(false)}>&times;</button>
          </div>

          {/* Session list + actions */}
          <div style={{ display: "flex", borderBottom: "1px solid #eee", height: "100%", flex: 1 }}>
            <aside style={{ width: 150, borderRight: "1px solid #eee", padding: 8, overflowY: "auto", fontSize: 12 }}>
              <button
                className="button"
                onClick={newChat}
                disabled={busy}
                style={{ width: "100%", marginBottom: 8 }}
              >
                + New Chat
              </button>
              {chats.length === 0 && <p style={{ color: "#888" }}>No chats yet.</p>}
              {chats.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setActiveChat(c)}
                  className={`button ${activeChat?.id === c.id ? "" : "secondary"}`}
                  style={{ width: "100%", marginBottom: 6, padding: "6px 8px", fontSize: 11, textAlign: "left" }}
                >
                  {c.title.slice(0, 22)}
                </button>
              ))}
            </aside>

            <section style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <div className="chatbot-messages" style={{ flex: 1 }}>
                {!activeChat && <p style={{ fontSize: 12, color: "#888" }}>Select or create a chat to begin. Each chat is fully isolated — uploaded PDFs only affect the chat they were uploaded to.</p>}
                {messages.map((m, i) => (
                  <div key={i} className={`chat-bubble ${m.role}`}>
                    <strong>{m.role === "user" ? "You" : "AI"}:</strong> {m.content}
                  </div>
                ))}
                <div ref={endRef} />
              </div>

              {statusMsg && (
                <p style={{ fontSize: 11, padding: "4px 12px", color: "#666", margin: 0 }}>{statusMsg}</p>
              )}

              <div className="chatbot-input" style={{ flexDirection: "column", gap: 6 }}>
                {/* PDF upload */}
                <label
                  className="button secondary"
                  style={{
                    width: "100%",
                    cursor: activeChat && !uploading ? "pointer" : "not-allowed",
                    opacity: !activeChat || uploading ? 0.5 : 1,
                    fontSize: 12,
                    padding: "6px 10px",
                  }}
                >
                  {uploading ? "Uploading..." : "📎 Upload PDF (this chat only)"}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/pdf"
                    style={{ display: "none" }}
                    disabled={!activeChat || uploading}
                    onChange={onUpload}
                  />
                </label>

                <div style={{ display: "flex", gap: 6, width: "100%" }}>
                  <input
                    className="input"
                    placeholder={activeChat ? "Ask about your health or the uploaded PDF..." : "Create a chat first"}
                    value={draft}
                    disabled={!activeChat || busy}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") send(); }}
                  />
                  <button className="button" onClick={send} disabled={!activeChat || busy || !draft.trim()}>
                    Send
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}
    </>
  );
}
