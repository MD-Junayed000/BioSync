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
    except Exception:
        pass
    return config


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
    """Embed using Hugging Face Inference API."""
    model = config.get("embedding_model", "BAAI/bge-large-en-v1.5")
    token = config.get("hf_token", "")
    url = f"https://api-inference.huggingface.co/pipeline/feature-extraction/{model}"

    headers = {"Authorization": f"Bearer {token}"}
    payload = {"inputs": text, "options": {"wait_for_model": True}}

    try:
        resp = requests.post(url, headers=headers, json=payload, timeout=30)
        resp.raise_for_status()
        embedding = resp.json()
        # The API may return nested list (e.g., [[...]])
        if isinstance(embedding, list) and len(embedding) > 0:
            if isinstance(embedding[0], list):
                return embedding[0]
            return embedding
        return None
    except Exception as e:
        print(f"HF embedding error: {e}")
        return None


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


def _hf_chat(system_prompt: str, messages, config: dict):
    """Chat using Hugging Face Inference API."""
    model = config.get("chat_model", "meta-llama/Llama-3.1-8B-Instruct")
    token = config.get("hf_token", "")
    url = f"https://api-inference.huggingface.co/models/{model}/v1/chat/completions"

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
    }

    try:
        resp = requests.post(url, headers=headers, json=payload, timeout=60)
        resp.raise_for_status()
        data = resp.json()
        return data.get("choices", [{}])[0].get("message", {}).get("content", "Sorry, I could not generate a response.")
    except Exception as e:
        print(f"HF chat error: {e}")
        return "I'm having trouble connecting to the AI service. Please try again later."
