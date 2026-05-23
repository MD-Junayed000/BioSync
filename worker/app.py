import io
from fastapi import FastAPI, UploadFile, File, Form
from pydantic import BaseModel
from dotenv import load_dotenv

from db import (
    get_latest_vitals,
    insert_alert,
    insert_ai_insight,
    ensure_chat_session,
    insert_chat_message,
    get_recent_messages,
    save_embedding,
    find_similar_messages,
    create_rag_chat,
    get_rag_chats,
    insert_rag_message,
    get_rag_messages,
    insert_rag_document_chunk,
    find_relevant_chunks,
    get_rag_chat_owner,
)
from ai import embed_text, chat_reply, get_ai_config, ai_status, hf_test_chat

load_dotenv()

app = FastAPI()


class AnalyzeRequest(BaseModel):
    patient_id: str


class ChatRequest(BaseModel):
    patient_id: str
    message: str
    session_id: str | None = None


class RagChatRequest(BaseModel):
    chat_id: str
    message: str
    user_id: str


class RagNewChatRequest(BaseModel):
    patient_id: str
    user_id: str
    title: str = "New Chat"


class ConfigUpdateRequest(BaseModel):
    embedding_model: str | None = None
    chat_model: str | None = None
    hf_token: str | None = None
    provider: str | None = None


class HealthVerdictRequest(BaseModel):
    patient_id: str
    patient_name: str = "Patient"
    vitals: list = []
    alerts: list = []


@app.get("/health")
def health():
    # Include the AI status so admins can see WHY chat falls back to demo
    # mode without having to read worker logs.
    return {"ok": True, "service": "worker", "ai": ai_status()}


@app.post("/ai/test")
def ai_test():
    """Round-trip the configured HF chat model to validate token + network."""
    return hf_test_chat()


@app.post("/analyze")
def analyze(payload: AnalyzeRequest):
    vitals = get_latest_vitals(payload.patient_id)
    if not vitals:
        return {"ok": True, "alerts": []}

    alerts = []
    hr = vitals.get("heart_rate")
    spo2 = vitals.get("spo2")
    temp = vitals.get("temperature_c")

    if hr and (hr > 120 or hr < 45):
        alerts.append({"severity": "high", "message": "Heart rate out of range"})
        insert_alert(payload.patient_id, "high", "Heart rate out of range", "ai")

    if spo2 and spo2 < 92:
        alerts.append({"severity": "high", "message": "SpO2 below 92%"})
        insert_alert(payload.patient_id, "high", "SpO2 below 92%", "ai")

    if temp and temp > 38.0:
        alerts.append({"severity": "medium", "message": "Temperature elevated"})
        insert_alert(payload.patient_id, "medium", "Temperature elevated", "ai")

    summary = f"Latest vitals: HR {hr}, SpO2 {spo2}, Temp {temp}."
    insert_ai_insight(payload.patient_id, summary, "rule-based", ["snapshot"])

    return {"ok": True, "alerts": alerts}


@app.post("/health-verdict")
def health_verdict(payload: HealthVerdictRequest):
    """
    Generate a comprehensive AI health verdict for a patient based on
    their current vitals and recent alerts. This provides a human-readable
    summary of the patient's condition.
    """
    config = get_ai_config()

    # Analyze vitals
    issues = []
    severity = "info"
    status = "stable"

    if payload.vitals:
        latest = payload.vitals[0] if isinstance(payload.vitals[0], dict) else {}
        hr = latest.get("heart_rate")
        spo2 = latest.get("spo2")
        temp = latest.get("temperature_c")
        steps = latest.get("steps")

        if hr:
            if hr > 120:
                issues.append(f"Tachycardia detected (HR: {hr} bpm)")
                severity = "high"
                status = "critical"
            elif hr > 100:
                issues.append(f"Elevated heart rate ({hr} bpm)")
                severity = "medium"
                status = "attention"
            elif hr < 50:
                issues.append(f"Bradycardia detected (HR: {hr} bpm)")
                severity = "high"
                status = "critical"
            elif hr < 60:
                issues.append(f"Low heart rate ({hr} bpm)")
                severity = "medium" if severity != "high" else severity
                status = "attention" if status != "critical" else status

        if spo2:
            if spo2 < 90:
                issues.append(f"Critically low oxygen saturation ({spo2}%)")
                severity = "high"
                status = "critical"
            elif spo2 < 94:
                issues.append(f"Below-normal oxygen saturation ({spo2}%)")
                severity = "medium" if severity != "high" else severity
                status = "attention" if status != "critical" else status

        if temp:
            temp_f = float(temp)
            if temp_f > 39.0:
                issues.append(f"High fever detected ({temp_f:.1f}°C)")
                severity = "high"
                status = "critical"
            elif temp_f > 37.8:
                issues.append(f"Low-grade fever ({temp_f:.1f}°C)")
                severity = "medium" if severity != "high" else severity
                status = "attention" if status != "critical" else status
            elif temp_f < 35.5:
                issues.append(f"Hypothermia concern ({temp_f:.1f}°C)")
                severity = "medium" if severity != "high" else severity
                status = "attention" if status != "critical" else status

    # Check recent high-severity alerts
    high_alerts = [a for a in payload.alerts if isinstance(a, dict) and a.get("severity") == "high"]
    if high_alerts:
        severity = "high"
        status = "critical"

    # Generate recommendations
    recommendations = []
    if status == "critical":
        recommendations = [
            "Seek immediate medical attention",
            "Contact your healthcare provider now",
            "Avoid physical exertion until reviewed by a clinician",
        ]
    elif status == "attention":
        recommendations = [
            "Monitor symptoms closely over the next hour",
            "Rest and stay hydrated",
            "Contact your doctor if symptoms worsen",
        ]
    else:
        recommendations = [
            "Continue routine monitoring",
            "Maintain regular activity and hydration",
            "Next scheduled check-in as normal",
        ]

    # Build summary
    if issues:
        summary = f"{payload.patient_name}: {'; '.join(issues)}. Immediate attention recommended." if status == "critical" else f"{payload.patient_name}: {'; '.join(issues)}. Monitor closely."
    else:
        summary = f"{payload.patient_name}: All vital signs within normal parameters. No concerns detected at this time."

    # Try to get a more detailed AI-generated summary if models are configured
    try:
        if config.get("hf_token") or config.get("provider") == "openai":
            vitals_str = f"HR: {payload.vitals[0].get('heart_rate', 'N/A')}, SpO2: {payload.vitals[0].get('spo2', 'N/A')}%, Temp: {payload.vitals[0].get('temperature_c', 'N/A')}°C" if payload.vitals else "No recent data"
            system = "You are a medical AI assistant. Give a brief 1-2 sentence health verdict based on the vitals. Be concise and factual. Do not diagnose."
            msgs = [{"role": "user", "content": f"Patient: {payload.patient_name}. Current vitals: {vitals_str}. Issues detected: {'; '.join(issues) if issues else 'None'}. Give a brief health status summary."}]
            ai_summary = chat_reply(system, msgs, config)
            if ai_summary and len(ai_summary) > 10:
                summary = ai_summary
    except Exception:
        pass  # Fallback to rule-based summary

    return {
        "status": status,
        "summary": summary,
        "recommendations": recommendations,
        "severity": severity,
        "timestamp": __import__("datetime").datetime.utcnow().isoformat() + "Z",
        "vitals_snapshot": payload.vitals[0] if payload.vitals else None,
    }


@app.post("/chat")
def chat(payload: ChatRequest):
    config = get_ai_config()
    session_id = ensure_chat_session(payload.patient_id, payload.session_id)
    user_message_id = insert_chat_message(
        session_id, payload.patient_id, "user", payload.message
    )

    user_embedding = embed_text(payload.message, config)
    save_embedding(user_message_id, payload.patient_id, user_embedding)

    recent = get_recent_messages(payload.patient_id, 6)
    similar = find_similar_messages(payload.patient_id, user_embedding, 3)

    # Fetch patient vitals and info for context
    vitals = get_latest_vitals(payload.patient_id)
    patient_context = ""
    if vitals:
        patient_context = (
            f"\n\nCurrent patient vitals:\n"
            f"- Heart Rate: {vitals.get('heart_rate', 'N/A')} bpm\n"
            f"- SpO2: {vitals.get('spo2', 'N/A')}%\n"
            f"- Temperature: {vitals.get('temperature_c', 'N/A')}°C\n"
            f"- Steps: {vitals.get('steps', 'N/A')}\n"
            f"- Last reading: {vitals.get('ts', 'N/A')}\n"
        )

    # Fetch patient name
    patient_name = "the patient"
    try:
        from db import db_cursor as _dbc
        with _dbc() as cur:
            cur.execute(
                "SELECT p.display_name FROM patients p WHERE p.id = %s",
                (payload.patient_id,),
            )
            row = cur.fetchone()
            if row:
                patient_name = row["display_name"]
    except Exception:
        pass

    context_lines = []
    if similar:
        context_lines.append("Relevant past conversations:")
        for item in similar:
            context_lines.append(f"- {item['role']}: {item['content']}")

    system_prompt = (
        f"You are a supportive health assistant for {patient_name}. "
        f"You have access to their current vital signs and health data. "
        f"Answer questions about their condition based on the data provided. "
        f"Do not provide definitive medical diagnosis — suggest consulting a doctor for serious concerns."
        f"{patient_context}"
    )
    if context_lines:
        system_prompt = f"{system_prompt}\n\n" + "\n".join(context_lines)

    messages = [{"role": r["role"], "content": r["content"]} for r in recent]

    reply = chat_reply(system_prompt, messages, config)

    assistant_id = insert_chat_message(
        session_id, payload.patient_id, "assistant", reply
    )
    assistant_embedding = embed_text(reply, config)
    save_embedding(assistant_id, payload.patient_id, assistant_embedding)

    return {"reply": reply, "session_id": session_id}


# =====================================================================
# RAG Chat Endpoints (isolated per chat, PDF knowledge)
# =====================================================================

@app.post("/rag/new-chat")
def rag_new_chat(payload: RagNewChatRequest):
    """Create a new isolated chat session."""
    result = create_rag_chat(payload.patient_id, payload.user_id, payload.title)
    return {"chat_id": result["id"], "title": result["title"], "created_at": str(result["created_at"])}


@app.get("/rag/chats/{user_id}")
def rag_list_chats(user_id: str):
    """List all chat sessions for a user."""
    chats = get_rag_chats(user_id)
    return {"items": [dict(c) for c in chats]}


@app.get("/rag/messages/{chat_id}")
def rag_get_messages(chat_id: str):
    """Get messages for a specific chat (strictly isolated)."""
    messages = get_rag_messages(chat_id, 50)
    return {"items": [dict(m) for m in messages]}


@app.post("/rag/upload-pdf")
async def rag_upload_pdf(
    chat_id: str = Form(...),
    patient_id: str = Form(...),
    file: UploadFile = File(...),
):
    """Upload a PDF, split into chunks, embed each chunk, store in rag_documents for this chat only."""
    from pypdf import PdfReader

    config = get_ai_config()

    # Defence-in-depth: backend caps at 8 MB but the worker enforces its own
    # ceiling in case it is ever exposed without the proxy in front.
    MAX_BYTES = 10 * 1024 * 1024
    content = await file.read()
    if len(content) > MAX_BYTES:
        return {"ok": False, "error": "PDF exceeds 10 MB limit", "chunks": 0}

    try:
        reader = PdfReader(io.BytesIO(content))
    except Exception as e:
        return {"ok": False, "error": f"Invalid PDF: {e}", "chunks": 0}

    full_text = ""
    for page in reader.pages:
        text = page.extract_text()
        if text:
            full_text += text + "\n"

    if not full_text.strip():
        return {"ok": False, "error": "Could not extract text from PDF", "chunks": 0}

    # Split into chunks (~500 chars)
    chunks = _split_text(full_text, chunk_size=500, overlap=50)

    # Embed and store each chunk
    stored = 0
    skipped = 0
    embed_errors = []
    for i, chunk in enumerate(chunks):
        embedding = embed_text(chunk, config)
        if embedding is None:
            skipped += 1
            if skipped == 1:
                embed_errors.append(
                    "Embedding returned None. Check: 1) HF token is set in Admin→AI Config, "
                    "2) Model is not loading (retry in 30s), 3) Network connectivity."
                )
            continue
        chunk_id = insert_rag_document_chunk(
            chat_id=chat_id,
            patient_id=patient_id,
            filename=file.filename or "uploaded.pdf",
            chunk_index=i,
            content=chunk,
            embedding=embedding,
        )
        if chunk_id:
            stored += 1
        else:
            skipped += 1

    result = {
        "ok": stored > 0,
        "filename": file.filename,
        "chunks": stored,
        "skipped": skipped,
        "total_text_chunks": len(chunks),
    }
    if embed_errors:
        result["warning"] = embed_errors[0]
    if stored == 0 and len(chunks) > 0:
        result["error"] = (
            "All chunks failed to embed. "
            "Ensure the HuggingFace token is configured in Admin → AI Config "
            "and the embedding model (BAAI/bge-large-en-v1.5) is accessible."
        )
    return result


@app.post("/rag/chat")
def rag_chat(payload: RagChatRequest):
    """
    RAG chat with strict isolation:
    - Only retrieves documents from THIS chat_id
    - Only uses message history from THIS chat_id
    - A "New Chat" has zero access to previous chat histories
    - BUT always includes patient vitals context (the AI knows the patient)
    """
    config = get_ai_config()

    # Step 1: Save user message
    insert_rag_message(payload.chat_id, "user", payload.message)

    # Step 2: Embed the user query
    query_embedding = embed_text(payload.message, config)

    # Step 3: Find relevant chunks ONLY from this chat's documents
    relevant_chunks = find_relevant_chunks(payload.chat_id, query_embedding, 5)

    # Step 4: Get recent conversation memory ONLY from this chat
    recent_messages = get_rag_messages(payload.chat_id, 10)

    # Step 4b: Get patient vitals context (always available regardless of PDF)
    patient_context = ""
    chat_owner = get_rag_chat_owner(payload.chat_id)
    if chat_owner and chat_owner.get("patient_id"):
        pid = chat_owner["patient_id"]
        vitals = get_latest_vitals(pid)
        patient_name = "the patient"
        try:
            from db import db_cursor as _dbc
            with _dbc() as cur:
                cur.execute("SELECT display_name FROM patients WHERE id = %s", (pid,))
                row = cur.fetchone()
                if row:
                    patient_name = row["display_name"]
        except Exception:
            pass
        if vitals:
            patient_context = (
                f"\n\n=== Current Patient Health Data ({patient_name}) ===\n"
                f"Heart Rate: {vitals.get('heart_rate', 'N/A')} bpm\n"
                f"SpO2: {vitals.get('spo2', 'N/A')}%\n"
                f"Temperature: {vitals.get('temperature_c', 'N/A')}°C\n"
                f"Steps: {vitals.get('steps', 'N/A')}\n"
                f"Last reading: {vitals.get('ts', 'N/A')}\n"
                f"=== End Patient Data ===\n"
            )

    # Step 5: Build system prompt with PDF context + patient vitals
    context_parts = []
    if relevant_chunks:
        context_parts.append("=== Relevant Document Context (from uploaded PDFs in this chat) ===")
        for chunk in relevant_chunks:
            context_parts.append(f"[{chunk['filename']} - chunk {chunk['chunk_index']}]: {chunk['content']}")
        context_parts.append("=== End Context ===")

    system_prompt = (
        "You are a knowledgeable health assistant. You have access to the patient's "
        "current vital signs and any uploaded medical documents. "
        "Answer questions about their health condition based on the data provided. "
        "If asked about their condition, use the patient health data below. "
        "If asked about uploaded documents, use the document context. "
        "Do not make up information. Be concise and helpful."
    )
    system_prompt += patient_context
    if context_parts:
        system_prompt += "\n" + "\n".join(context_parts)

    # Step 6: Format messages for the LLM (only from this chat)
    messages = [
        {"role": m["role"], "content": m["content"]}
        for m in recent_messages
        if m["role"] in ("user", "assistant")
    ]
    # Ensure the latest user message is included
    if not messages or messages[-1]["content"] != payload.message:
        messages.append({"role": "user", "content": payload.message})

    # Step 7: Get AI response
    reply = chat_reply(system_prompt, messages, config)

    # Step 8: Save assistant reply
    insert_rag_message(payload.chat_id, "assistant", reply)

    return {"reply": reply, "chat_id": payload.chat_id}


@app.get("/rag/config")
def rag_get_config():
    """Get current AI configuration."""
    config = get_ai_config()
    # Mask token for security
    if config.get("hf_token"):
        token = config["hf_token"]
        config["hf_token_masked"] = token[:8] + "..." + token[-4:] if len(token) > 12 else "***"
    else:
        config["hf_token_masked"] = ""
    return config


@app.post("/rag/config")
def rag_update_config(payload: ConfigUpdateRequest):
    """Update AI configuration (admin only - enforced by backend proxy)."""
    from db import db_cursor

    updates = {}
    if payload.embedding_model is not None:
        updates["embedding_model"] = payload.embedding_model
    if payload.chat_model is not None:
        updates["chat_model"] = payload.chat_model
    if payload.hf_token is not None:
        updates["hf_token"] = payload.hf_token
    if payload.provider is not None:
        updates["provider"] = payload.provider

    with db_cursor() as cur:
        for key, value in updates.items():
            cur.execute(
                "INSERT INTO ai_config (key, value, updated_at) VALUES (%s, %s, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
                (key, value),
            )

    return {"ok": True, "updated": list(updates.keys())}


def _split_text(text: str, chunk_size: int = 500, overlap: int = 50) -> list[str]:
    """Split text into overlapping chunks."""
    chunks = []
    start = 0
    while start < len(text):
        end = start + chunk_size
        chunk = text[start:end].strip()
        if chunk:
            chunks.append(chunk)
        start = end - overlap
    return chunks
