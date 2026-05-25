CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS orgs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
);

CREATE TABLE IF NOT EXISTS patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'doctor', 'caregiver', 'patient')),
  patient_id uuid REFERENCES patients(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));

CREATE TABLE IF NOT EXISTS patient_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  access_level text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, patient_id)
);

CREATE TABLE IF NOT EXISTS devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  device_type text NOT NULL,
  api_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vitals_raw (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  device_id uuid REFERENCES devices(id) ON DELETE SET NULL,
  ts timestamptz NOT NULL,
  payload jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS vitals_raw_patient_ts ON vitals_raw(patient_id, ts DESC);

CREATE TABLE IF NOT EXISTS vitals_derived (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  device_id uuid REFERENCES devices(id) ON DELETE SET NULL,
  ts timestamptz NOT NULL,
  heart_rate integer,
  spo2 integer,
  temperature_c numeric,
  motion numeric,
  steps integer
);

CREATE INDEX IF NOT EXISTS vitals_derived_patient_ts ON vitals_derived(patient_id, ts DESC);

CREATE TABLE IF NOT EXISTS alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  severity text NOT NULL,
  message text NOT NULL,
  source text NOT NULL
);

CREATE INDEX IF NOT EXISTS alerts_patient_ts ON alerts(patient_id, ts DESC);

CREATE TABLE IF NOT EXISTS ai_insights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  summary text NOT NULL,
  model text NOT NULL,
  tags jsonb DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS ai_insights_patient_ts ON ai_insights(patient_id, ts DESC);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid REFERENCES chat_sessions(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  role text NOT NULL,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_messages_patient_ts ON chat_messages(patient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS chat_embeddings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid REFERENCES chat_messages(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  embedding vector(1536),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_embeddings_patient_idx ON chat_embeddings(patient_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  patient_id uuid REFERENCES patients(id) ON DELETE SET NULL,
  action text NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);

-- ======================================================================
-- Customer Support Tickets: patients send help messages to admin.
-- Admin sees all tickets grouped by patient.
-- ======================================================================

CREATE TABLE IF NOT EXISTS support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE NOT NULL,
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  subject text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  admin_reply text,
  replied_at timestamptz,
  replied_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS support_tickets_user_idx ON support_tickets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS support_tickets_status_idx ON support_tickets(status, created_at DESC);

-- ======================================================================
-- Caregiver invites: a patient invites someone by email. The invitation
-- holds a one-time token; on accept, a 'caregiver' user is created (or
-- linked to an existing account) and a patient_access row is added.
-- ======================================================================

CREATE TABLE IF NOT EXISTS caregiver_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE NOT NULL,
  invited_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  email text NOT NULL,
  token_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_user_id uuid REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS caregiver_invites_patient_idx
  ON caregiver_invites(patient_id, status);
CREATE INDEX IF NOT EXISTS caregiver_invites_email_idx
  ON caregiver_invites(lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS caregiver_invites_token_idx
  ON caregiver_invites(token_hash);

-- Notification preferences (per-user opt-in for the kinds of emails we
-- can send). Stored separately so a patient can mute non-critical mail
-- without losing critical alert delivery.
CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  send_welcome boolean NOT NULL DEFAULT true,
  send_login_alert boolean NOT NULL DEFAULT true,
  send_critical_alert boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ======================================================================
-- RAG Chat Architecture (isolated per chat session, PDF knowledge)
-- ======================================================================

CREATE TABLE IF NOT EXISTS ai_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text UNIQUE NOT NULL,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Insert defaults if not present
INSERT INTO ai_config (key, value) VALUES
  ('embedding_model', 'BAAI/bge-large-en-v1.5'),
  ('chat_model', 'meta-llama/Llama-3.1-8B-Instruct'),
  ('hf_token', ''),
  ('provider', 'huggingface')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS rag_chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  title text NOT NULL DEFAULT 'New Chat',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rag_chats_patient_idx ON rag_chats(patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS rag_chats_user_idx ON rag_chats(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rag_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid REFERENCES rag_chats(id) ON DELETE CASCADE NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rag_chat_messages_chat_idx ON rag_chat_messages(chat_id, created_at ASC);

CREATE TABLE IF NOT EXISTS rag_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid REFERENCES rag_chats(id) ON DELETE CASCADE NOT NULL,
  patient_id uuid REFERENCES patients(id) ON DELETE CASCADE,
  filename text NOT NULL,
  chunk_index integer NOT NULL,
  content text NOT NULL,
  embedding vector(1024),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rag_documents_chat_idx ON rag_documents(chat_id);
CREATE INDEX IF NOT EXISTS rag_documents_embedding_idx ON rag_documents
  USING ivfflat (embedding vector_cosine_ops) WITH (lists = 10);

-- RLS for RAG tables
ALTER TABLE rag_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE rag_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE rag_documents ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
  pred text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rag_chats', 'rag_chat_messages', 'rag_documents'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_scope ON %I', t, t);

    IF t = 'rag_chats' THEN
      pred := 'user_id::text = current_setting(''app.user_id'', true)
               OR current_setting(''app.role'', true) IN (''service'', ''admin'')';
    ELSE
      pred := format(
        'chat_id IN (SELECT id FROM rag_chats WHERE user_id::text = current_setting(''app.user_id'', true))
         OR current_setting(''app.role'', true) IN (''service'', ''admin'')'
      );
    END IF;

    EXECUTE format('CREATE POLICY %I_scope ON %I USING (%s)', t, t, pred);
  END LOOP;
END $$;

-- Row-level security (RLS) for patient-scoped data.
-- Bypass roles: 'service' (workers/seed scripts) and 'admin' (system owner).
ALTER TABLE patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE vitals_raw ENABLE ROW LEVEL SECURITY;
ALTER TABLE vitals_derived ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_insights ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_embeddings ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
  scope_predicate text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'patients', 'devices', 'vitals_raw', 'vitals_derived',
    'alerts', 'ai_insights', 'chat_sessions', 'chat_messages',
    'chat_embeddings'
  ] LOOP
    -- Drop any pre-existing policy so this script is idempotent and the
    -- admin/service bypass takes effect on re-runs.
    EXECUTE format('DROP POLICY IF EXISTS %I_scope ON %I', t, t);

    IF t = 'patients' THEN
      scope_predicate := format(
        'id::text = current_setting(''app.patient_id'', true)
         OR EXISTS (
           SELECT 1 FROM patient_access pa
           WHERE pa.patient_id = patients.id
             AND pa.user_id::text = current_setting(''app.user_id'', true)
         )
         OR current_setting(''app.role'', true) IN (''service'', ''admin'')'
      );
    ELSE
      scope_predicate := format(
        'patient_id::text = current_setting(''app.patient_id'', true)
         OR EXISTS (
           SELECT 1 FROM patient_access pa
           WHERE pa.patient_id = %I.patient_id
             AND pa.user_id::text = current_setting(''app.user_id'', true)
         )
         OR current_setting(''app.role'', true) IN (''service'', ''admin'')',
        t
      );
    END IF;

    EXECUTE format(
      'CREATE POLICY %I_scope ON %I USING (%s)',
      t, t, scope_predicate
    );
  END LOOP;
END $$;
