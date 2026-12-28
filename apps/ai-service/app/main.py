import asyncio
from typing import Annotated, Literal

import psycopg
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, StringConstraints

from .config import settings
from .embeddings import EmbeddingError, embed, model_id, provider_status

app = FastAPI(title="Orynt AI Service", version="0.2.0")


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
        "embedding_provider": settings.embedding_provider,
    }
    return JSONResponse(body, status_code=200 if db_ok else 503)


@app.get("/embed/info")
async def embed_info():
    ready, reason = provider_status()
    return {
        "provider": settings.embedding_provider,
        "model": model_id(),
        "dimensions": settings.embedding_dimensions,
        "ready": ready,
        "reason": reason,
    }


class EmbedRequest(BaseModel):
    # limits keep one request from exhausting memory or the provider quota
    texts: Annotated[
        list[Annotated[str, StringConstraints(min_length=1, max_length=12000)]],
        Field(min_length=1, max_length=100),
    ]
    task: Literal["document", "query"] = "document"


@app.post("/embed")
async def embed_endpoint(req: EmbedRequest):
    try:
        vectors = await embed(req.texts, req.task)
    except EmbeddingError as err:
        raise HTTPException(status_code=err.status, detail=str(err)) from err
    return {"model": model_id(), "dimensions": settings.embedding_dimensions, "embeddings": vectors}