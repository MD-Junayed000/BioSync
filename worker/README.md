# Worker (FastAPI + OpenAI)

Stateless analysis + chat service. Connects to PostgreSQL using the
`service` RLS role and is **not** exposed publicly — only the backend
should call it.

## Run

```
python -m venv .venv
source .venv/bin/activate ##Linux/macOS
.\.venv\Scripts\Activate.ps1 ##windows
pip install -r requirements.txt
cp .env.example .env
uvicorn app:app --host 0.0.0.0 --port 5001
```

## Endpoints

| Route       | Description                                  |
| ----------- | -------------------------------------------- |
| `GET /health` | Liveness probe                             |
| `POST /analyze` | Compute alerts & insights for a patient  |
| `POST /chat`    | Multi-turn chat with embedded retrieval  |

## OpenAI

If `OPENAI_API_KEY` is unset, the worker falls back to a deterministic
stub. Production deployments must set the key, pick a model
(`OPENAI_MODEL`, default `gpt-4o-mini`), and review what data is sent.
