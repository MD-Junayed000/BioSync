import os
from openai import OpenAI

client = None


def _client():
    global client
    if client is None and os.getenv("OPENAI_API_KEY"):
        client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))
    return client


def embed_text(text: str):
    if not os.getenv("OPENAI_API_KEY"):
        return None
    model = os.getenv("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small")
    result = _client().embeddings.create(model=model, input=text)
    return result.data[0].embedding


def chat_reply(system_prompt: str, messages):
    if not os.getenv("OPENAI_API_KEY"):
        return "I am running in demo mode. Your recent vitals look stable."

    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    payload = [{"role": "system", "content": system_prompt}] + messages
    result = _client().chat.completions.create(model=model, messages=payload)
    return result.choices[0].message.content
