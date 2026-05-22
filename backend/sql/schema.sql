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
  role text NOT NULL,
  patient_id uuid REFERENCES patients(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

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

-- Row-level security (RLS) for patient-scoped data.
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
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'patients_scope'
  ) THEN
    CREATE POLICY patients_scope ON patients
      USING (
        id::text = current_setting('app.patient_id', true)
        OR EXISTS (
          SELECT 1
          FROM patient_access pa
          WHERE pa.patient_id = patients.id
            AND pa.user_id::text = current_setting('app.user_id', true)
        )
        OR current_setting('app.role', true) = 'service'
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'devices_scope'
  ) THEN
    CREATE POLICY devices_scope ON devices
      USING (
        patient_id::text = current_setting('app.patient_id', true)
        OR EXISTS (
          SELECT 1
          FROM patient_access pa
          WHERE pa.patient_id = devices.patient_id
            AND pa.user_id::text = current_setting('app.user_id', true)
        )
        OR current_setting('app.role', true) = 'service'
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'vitals_raw_scope'
  ) THEN
    CREATE POLICY vitals_raw_scope ON vitals_raw
      USING (
        patient_id::text = current_setting('app.patient_id', true)
        OR EXISTS (
          SELECT 1
          FROM patient_access pa
          WHERE pa.patient_id = vitals_raw.patient_id
            AND pa.user_id::text = current_setting('app.user_id', true)
        )
        OR current_setting('app.role', true) = 'service'
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'vitals_derived_scope'
  ) THEN
    CREATE POLICY vitals_derived_scope ON vitals_derived
      USING (
        patient_id::text = current_setting('app.patient_id', true)
        OR EXISTS (
          SELECT 1
          FROM patient_access pa
          WHERE pa.patient_id = vitals_derived.patient_id
            AND pa.user_id::text = current_setting('app.user_id', true)
        )
        OR current_setting('app.role', true) = 'service'
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'alerts_scope'
  ) THEN
    CREATE POLICY alerts_scope ON alerts
      USING (
        patient_id::text = current_setting('app.patient_id', true)
        OR EXISTS (
          SELECT 1
          FROM patient_access pa
          WHERE pa.patient_id = alerts.patient_id
            AND pa.user_id::text = current_setting('app.user_id', true)
        )
        OR current_setting('app.role', true) = 'service'
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'ai_insights_scope'
  ) THEN
    CREATE POLICY ai_insights_scope ON ai_insights
      USING (
        patient_id::text = current_setting('app.patient_id', true)
        OR EXISTS (
          SELECT 1
          FROM patient_access pa
          WHERE pa.patient_id = ai_insights.patient_id
            AND pa.user_id::text = current_setting('app.user_id', true)
        )
        OR current_setting('app.role', true) = 'service'
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'chat_sessions_scope'
  ) THEN
    CREATE POLICY chat_sessions_scope ON chat_sessions
      USING (
        patient_id::text = current_setting('app.patient_id', true)
        OR EXISTS (
          SELECT 1
          FROM patient_access pa
          WHERE pa.patient_id = chat_sessions.patient_id
            AND pa.user_id::text = current_setting('app.user_id', true)
        )
        OR current_setting('app.role', true) = 'service'
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'chat_messages_scope'
  ) THEN
    CREATE POLICY chat_messages_scope ON chat_messages
      USING (
        patient_id::text = current_setting('app.patient_id', true)
        OR EXISTS (
          SELECT 1
          FROM patient_access pa
          WHERE pa.patient_id = chat_messages.patient_id
            AND pa.user_id::text = current_setting('app.user_id', true)
        )
        OR current_setting('app.role', true) = 'service'
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'chat_embeddings_scope'
  ) THEN
    CREATE POLICY chat_embeddings_scope ON chat_embeddings
      USING (
        patient_id::text = current_setting('app.patient_id', true)
        OR EXISTS (
          SELECT 1
          FROM patient_access pa
          WHERE pa.patient_id = chat_embeddings.patient_id
            AND pa.user_id::text = current_setting('app.user_id', true)
        )
        OR current_setting('app.role', true) = 'service'
      );
  END IF;
END $$;
