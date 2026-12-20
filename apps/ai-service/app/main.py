import asyncio

import psycopg
from fastapi import FastAPI
from fastapi.responses import JSONResponse

from .config import settings

app = FastAPI(title="Orynt AI Service", version="0.1.0")


def _check_db() -> bool:
    try:
        with psycopg.connect(settings.database_url, connect_timeout=2) as conn:
            conn.execute("SELECT 1")
            conn.execute("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
        return True
    except Exception:
        return False


@app.get("/health")
async def health():
    db_ok = await asyncio.to_thread(_check_db)  # don't block the event loop
    body = {
        "status": "ok" if db_ok else "degraded",
        "service": "ai-service",
        "database": "up" if db_ok else "down",
        "gemini_configured": bool(settings.gemini_api_key),
    }
    return JSONResponse(body, status_code=200 if db_ok else 503)