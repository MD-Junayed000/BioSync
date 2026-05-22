from fastapi import FastAPI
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
)
from ai import embed_text, chat_reply

load_dotenv()

app = FastAPI()


class AnalyzeRequest(BaseModel):
    patient_id: str


class ChatRequest(BaseModel):
    patient_id: str
    message: str
    session_id: str | None = None


@app.get("/health")
def health():
    return {"ok": True, "service": "worker"}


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


@app.post("/chat")
def chat(payload: ChatRequest):
    session_id = ensure_chat_session(payload.patient_id, payload.session_id)
    user_message_id = insert_chat_message(
        session_id, payload.patient_id, "user", payload.message
    )

    user_embedding = embed_text(payload.message)
    save_embedding(user_message_id, payload.patient_id, user_embedding)

    recent = get_recent_messages(payload.patient_id, 6)
    similar = find_similar_messages(payload.patient_id, user_embedding, 3)

    context_lines = []
    if similar:
        context_lines.append("Relevant past conversations:")
        for item in similar:
            context_lines.append(f"- {item['role']}: {item['content']}")

    system_prompt = (
        "You are a supportive health assistant. "
        "Use only the provided patient context. "
        "Do not provide medical diagnosis."
    )
    if context_lines:
        system_prompt = f"{system_prompt}\n\n" + "\n".join(context_lines)

    messages = [
        {"role": r["role"], "content": r["content"]} for r in recent
    ]

    reply = chat_reply(system_prompt, messages)

    assistant_id = insert_chat_message(
        session_id, payload.patient_id, "assistant", reply
    )
    assistant_embedding = embed_text(reply)
    save_embedding(assistant_id, payload.patient_id, assistant_embedding)

    return {"reply": reply, "session_id": session_id}
