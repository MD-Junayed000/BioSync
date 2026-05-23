import os
import json
import requests
from openai import OpenAI

client = None


def _client():
    global client
    if client is None and os.getenv("OPENAI_API_KEY"):
        client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))
    return client


def get_ai_config():
    """Load AI config from the database."""
    from db import db_cursor
    config = {}
    try:
        with db_cursor() as cur:
            cur.execute("SELECT key, value FROM ai_config")
            for row in cur.fetchall():
                config[row["key"]] = row["value"]
    except Exception as e:
        # Surface missing-table errors so it is obvious when seed has not
        # been run yet. Without this the chat falls silently into demo mode.
        print(f"[ai.py] get_ai_config failed: {e}")
    return config


def ai_status() -> dict:
    """
    Returns a non-secret snapshot of which provider would actually answer
    a chat request right now. Used by /health and the admin UI to confirm
    the HF token / model config is wired correctly without leaking secrets.
    """
    config = get_ai_config()
    provider = config.get("provider") or "(unset)"
    hf_token = config.get("hf_token") or ""
    has_openai = bool(os.getenv("OPENAI_API_KEY"))

    if provider == "huggingface" and hf_token:
        active = "huggingface"
        reason = "HF provider with token — calls router.huggingface.co"
    elif has_openai:
        active = "openai"
        reason = "OPENAI_API_KEY env var set"
    else:
        active = "demo"
        reason = (
            "No HF token saved AND no OPENAI_API_KEY env var. "
            "Open Admin → AI Config and save your HF token, then "
            "click 'Test Connection'."
        )

    return {
        "active_provider": active,
        "configured_provider": provider,
        "hf_token_present": bool(hf_token),
        "hf_token_masked": (
            (hf_token[:6] + "..." + hf_token[-4:]) if len(hf_token) > 12 else ""
        ),
        "embedding_model": config.get("embedding_model", "(unset)"),
        "chat_model": config.get("chat_model", "(unset)"),
        "openai_env_present": has_openai,
        "reason": reason,
    }


def hf_test_chat(config: dict | None = None) -> dict:
    """
    Make a tiny round-trip to the HF chat endpoint to prove the token,
    model and network all work. Returns a structured result instead of
    raising — the admin UI shows it as a status panel.
    """
    if config is None:
        config = get_ai_config()
    if config.get("provider") != "huggingface" or not config.get("hf_token"):
        return {
            "ok": False,
            "stage": "config",
            "error": "Provider is not 'huggingface' or hf_token is empty.",
        }

    model = config.get("chat_model", "meta-llama/Llama-3.1-8B-Instruct")
    token = config.get("hf_token", "")
    url = "https://router.huggingface.co/v1/chat/completions"
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": "Reply with only the word: OK"}],
        "max_tokens": 8,
        "temperature": 0.0,
    }
    try:
        resp = requests.post(
            url,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            json=payload,
            timeout=30,
        )
        if resp.status_code >= 400:
            return {
                "ok": False,
                "stage": "http",
                "status": resp.status_code,
                "error": resp.text[:300],
            }
        data = resp.json()
        content = (
            data.get("choices", [{}])[0]
            .get("message", {})
            .get("content", "")
            .strip()
        )
        return {"ok": True, "model": model, "sample_reply": content[:100]}
    except Exception as e:
        return {"ok": False, "stage": "exception", "error": str(e)}


def embed_text(text: str, config: dict = None):
    """Embed text using configured provider."""
    if config is None:
        config = get_ai_config()

    provider = config.get("provider", "openai")
    hf_token = config.get("hf_token", "")

    if provider == "huggingface" and hf_token:
        return _hf_embed(text, config)
    elif os.getenv("OPENAI_API_KEY"):
        return _openai_embed(text)
    else:
        return None


def _openai_embed(text: str):
    model = os.getenv("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small")
    result = _client().embeddings.create(model=model, input=text)
    return result.data[0].embedding


def _hf_embed(text: str, config: dict):
    """
    Embed using the Hugging Face Inference API.

    Uses the legacy feature-extraction pipeline endpoint which is supported
    for community models such as BAAI/bge-large-en-v1.5. Newer router-based
    endpoints exist but are model-specific; the pipeline route is the most
    portable across models.
    """
    model = config.get("embedding_model", "BAAI/bge-large-en-v1.5")
    token = config.get("hf_token", "")
    url = f"https://api-inference.huggingface.co/pipeline/feature-extraction/{model}"

    headers = {"Authorization": f"Bearer {token}"}
    payload = {"inputs": text, "options": {"wait_for_model": True}}

    try:
        resp = requests.post(url, headers=headers, json=payload, timeout=60)
        if resp.status_code == 503:
            # Model is still loading on HF infra; surface a clear log line.
            print("HF embedding: model is loading (503)")
            return None
        resp.raise_for_status()
        embedding = resp.json()
        # The API may return nested list (e.g., [[...]]) or a single list.
        if isinstance(embedding, list) and len(embedding) > 0:
            if isinstance(embedding[0], list):
                return embedding[0]
            return embedding
        return None
    except Exception as e:
        print(f"HF embedding error: {e}")
        return None


def _hf_chat(system_prompt: str, messages, config: dict):
    """
    Chat using the HuggingFace serverless inference router, which exposes
    an OpenAI-compatible /v1/chat/completions endpoint.

    Endpoint reference:
      https://router.huggingface.co/v1/chat/completions
    """
    model = config.get("chat_model", "meta-llama/Llama-3.1-8B-Instruct")
    token = config.get("hf_token", "")
    url = "https://router.huggingface.co/v1/chat/completions"

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }

    chat_messages = [{"role": "system", "content": system_prompt}] + messages

    payload = {
        "model": model,
        "messages": chat_messages,
        "max_tokens": 512,
        "temperature": 0.7,
        "stream": False,
    }

    try:
        resp = requests.post(url, headers=headers, json=payload, timeout=90)
        if resp.status_code >= 400:
            print(f"HF chat HTTP {resp.status_code}: {resp.text[:200]}")
            return (
                "I couldn't reach the AI service. "
                "An admin may need to verify the chat model and token."
            )
        data = resp.json()
        return (
            data.get("choices", [{}])[0]
            .get("message", {})
            .get("content", "Sorry, I could not generate a response.")
        )
    except Exception as e:
        print(f"HF chat error: {e}")
        return "I'm having trouble connecting to the AI service. Please try again later."


def chat_reply(system_prompt: str, messages, config: dict = None):
    """Generate chat reply using configured provider."""
    if config is None:
        config = get_ai_config()

    provider = config.get("provider", "openai")
    hf_token = config.get("hf_token", "")

    if provider == "huggingface" and hf_token:
        return _hf_chat(system_prompt, messages, config)
    elif os.getenv("OPENAI_API_KEY"):
        return _openai_chat(system_prompt, messages)
    else:
        return "I am running in demo mode. Your recent vitals look stable."


def _openai_chat(system_prompt: str, messages):
    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    payload = [{"role": "system", "content": system_prompt}] + messages
    result = _client().chat.completions.create(model=model, messages=payload)
    return result.choices[0].message.content
