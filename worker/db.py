import os
import json
from contextlib import contextmanager

import psycopg2
from psycopg2.extras import RealDictCursor


def _db_config():
    return {
        "host": os.getenv("DB_HOST", "localhost"),
        "port": int(os.getenv("DB_PORT", "5432")),
        "user": os.getenv("DB_USER", "app"),
        "password": os.getenv("DB_PASSWORD", "app"),
        "dbname": os.getenv("DB_NAME", "health"),
    }


@contextmanager
def db_cursor():
    conn = psycopg2.connect(**_db_config())
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute("SELECT set_config('app.role', 'service', true)")
        cur.execute("SELECT set_config('app.user_id', '', true)")
        cur.execute("SELECT set_config('app.patient_id', '', true)")
        cur.execute("SELECT set_config('app.org_id', '', true)")
        yield cur
        conn.commit()
    finally:
        cur.close()
        conn.close()


def get_latest_vitals(patient_id: str):
    with db_cursor() as cur:
        cur.execute(
            "SELECT * FROM vitals_derived WHERE patient_id = %s ORDER BY ts DESC LIMIT 1",
            (patient_id,),
        )
        return cur.fetchone()


def insert_alert(patient_id: str, severity: str, message: str, source: str):
    with db_cursor() as cur:
        cur.execute(
            "INSERT INTO alerts (patient_id, ts, severity, message, source) VALUES (%s, now(), %s, %s, %s)",
            (patient_id, severity, message, source),
        )


def insert_ai_insight(patient_id: str, summary: str, model: str, tags=None):
    if tags is None:
        tags = []
    with db_cursor() as cur:
        cur.execute(
            "INSERT INTO ai_insights (patient_id, ts, summary, model, tags) VALUES (%s, now(), %s, %s, %s)",
            (patient_id, summary, model, json.dumps(tags)),
        )


def ensure_chat_session(patient_id: str, session_id: str | None):
    with db_cursor() as cur:
        if session_id:
            cur.execute(
                "SELECT id FROM chat_sessions WHERE id = %s AND patient_id = %s",
                (session_id, patient_id),
            )
            row = cur.fetchone()
            if row:
                return row["id"]

        cur.execute(
            "INSERT INTO chat_sessions (patient_id) VALUES (%s) RETURNING id",
            (patient_id,),
        )
        return cur.fetchone()["id"]


def insert_chat_message(session_id: str, patient_id: str, role: str, content: str):
    with db_cursor() as cur:
        cur.execute(
            "INSERT INTO chat_messages (session_id, patient_id, role, content) VALUES (%s, %s, %s, %s) RETURNING id",
            (session_id, patient_id, role, content),
        )
        return cur.fetchone()["id"]


def get_recent_messages(patient_id: str, limit: int = 8):
    with db_cursor() as cur:
        cur.execute(
            "SELECT role, content FROM chat_messages WHERE patient_id = %s ORDER BY created_at DESC LIMIT %s",
            (patient_id, limit),
        )
        rows = cur.fetchall()
        return list(reversed(rows))


def save_embedding(message_id: str, patient_id: str, embedding):
    if embedding is None:
        return
    with db_cursor() as cur:
        cur.execute(
            "INSERT INTO chat_embeddings (message_id, patient_id, embedding) VALUES (%s, %s, %s)",
            (message_id, patient_id, embedding),
        )


def find_similar_messages(patient_id: str, embedding, limit: int = 3):
    if embedding is None:
        return []
    try:
        with db_cursor() as cur:
            cur.execute(
                "SELECT m.role, m.content FROM chat_embeddings e JOIN chat_messages m ON m.id = e.message_id WHERE e.patient_id = %s ORDER BY e.embedding <-> %s LIMIT %s",
                (patient_id, embedding, limit),
            )
            return cur.fetchall()
    except Exception:
        return []
