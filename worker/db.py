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


# --- Original vitals/chat functions ---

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
    """
    Saves the embedding only if its length matches the column dimension.

    The legacy chat_embeddings.embedding column is vector(1536) (OpenAI sized).
    HuggingFace BGE produces 1024-dim vectors. We skip silently rather than
    crashing the chat path when the admin switches providers.
    """
    if embedding is None:
        return
    expected_dims = 1536
    if hasattr(embedding, "__len__") and len(embedding) != expected_dims:
        # Dimension mismatch: provider was switched after the schema was
        # created. Skip persistence rather than break the chat flow.
        return
    try:
        with db_cursor() as cur:
            cur.execute(
                "INSERT INTO chat_embeddings (message_id, patient_id, embedding) VALUES (%s, %s, %s)",
                (message_id, patient_id, embedding),
            )
    except Exception as e:
        print(f"save_embedding skipped: {e}")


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


# --- RAG Chat Architecture Functions ---

def create_rag_chat(patient_id: str, user_id: str, title: str = "New Chat"):
    with db_cursor() as cur:
        cur.execute(
            "INSERT INTO rag_chats (patient_id, user_id, title) VALUES (%s, %s, %s) RETURNING id, title, created_at",
            (patient_id, user_id, title),
        )
        return cur.fetchone()


def get_rag_chats(user_id: str):
    with db_cursor() as cur:
        cur.execute(
            "SELECT id, patient_id, title, created_at FROM rag_chats WHERE user_id = %s ORDER BY created_at DESC LIMIT 50",
            (user_id,),
        )
        return cur.fetchall()


def insert_rag_message(chat_id: str, role: str, content: str):
    with db_cursor() as cur:
        cur.execute(
            "INSERT INTO rag_chat_messages (chat_id, role, content) VALUES (%s, %s, %s) RETURNING id",
            (chat_id, role, content),
        )
        return cur.fetchone()["id"]


def get_rag_messages(chat_id: str, limit: int = 20):
    """Get messages for a specific chat (isolated - no cross-chat access)."""
    with db_cursor() as cur:
        cur.execute(
            "SELECT role, content, created_at FROM rag_chat_messages WHERE chat_id = %s ORDER BY created_at ASC LIMIT %s",
            (chat_id, limit),
        )
        return cur.fetchall()


def insert_rag_document_chunk(chat_id: str, patient_id: str, filename: str, chunk_index: int, content: str, embedding):
    """
    Insert a PDF chunk only if its embedding matches the rag_documents
    column dimension (1024 for BGE). If a different model is configured we
    return None so the caller can record a partial failure.
    """
    if embedding is None:
        return None
    expected_dims = 1024
    if hasattr(embedding, "__len__") and len(embedding) != expected_dims:
        print(
            f"rag_documents skip: embedding has {len(embedding)} dims, "
            f"expected {expected_dims}. Reconfigure the embedding model."
        )
        return None
    with db_cursor() as cur:
        cur.execute(
            """INSERT INTO rag_documents (chat_id, patient_id, filename, chunk_index, content, embedding)
               VALUES (%s, %s, %s, %s, %s, %s) RETURNING id""",
            (chat_id, patient_id, filename, chunk_index, content, embedding),
        )
        return cur.fetchone()["id"]


def find_relevant_chunks(chat_id: str, embedding, limit: int = 5):
    """Find relevant document chunks ONLY from this chat's documents (strict isolation)."""
    if embedding is None:
        return []
    try:
        with db_cursor() as cur:
            cur.execute(
                """SELECT content, filename, chunk_index
                   FROM rag_documents
                   WHERE chat_id = %s
                   ORDER BY embedding <=> %s
                   LIMIT %s""",
                (chat_id, embedding, limit),
            )
            return cur.fetchall()
    except Exception as e:
        print(f"RAG search error: {e}")
        return []


def get_rag_chat_owner(chat_id: str):
    """Verify chat ownership."""
    with db_cursor() as cur:
        cur.execute(
            "SELECT user_id, patient_id FROM rag_chats WHERE id = %s",
            (chat_id,),
        )
        return cur.fetchone()
