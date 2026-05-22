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
