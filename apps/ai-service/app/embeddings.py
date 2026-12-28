import asyncio
import hashlib
import math
import re

import httpx

from .config import settings

GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"


class EmbeddingError(Exception):
    """A provider problem. `status` is the HTTP status the API should answer with."""

    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


def model_id() -> str:
    """Identifies the exact model, so vectors from different models are never compared."""
    name = "hash-v1" if settings.embedding_provider == "local" else settings.gemini_embedding_model
    return f"{settings.embedding_provider}:{name}@{settings.embedding_dimensions}"


def provider_status() -> tuple[bool, str | None]:
    if settings.embedding_provider == "gemini" and not settings.gemini_api_key:
        return False, "EMBEDDING_PROVIDER is 'gemini' but GEMINI_API_KEY is empty"
    return True, None


def _normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec))
    if norm == 0:
        raise EmbeddingError("The provider returned a zero vector")
    return [v / norm for v in vec]


# ── local provider: deterministic hashing embeddings (no key, no network) ──

_CAMEL_A = re.compile(r"([a-z0-9])([A-Z])")
_CAMEL_B = re.compile(r"([A-Z]+)([A-Z][a-z])")
_WORD = re.compile(r"[A-Za-z0-9]+")

# very common words and language keywords carry no meaning for similarity
_STOP = {
    "the", "a", "an", "of", "to", "in", "is", "and", "or", "it", "for", "on", "with", "as",
    "return", "const", "let", "var", "function", "def", "self", "this", "import", "from",
    "export", "if", "else", "new", "true", "false", "null", "none", "async", "await",
}


def tokenize(text: str) -> list[str]:
    """Splits identifiers like the search index does: getUserById and get_user_by_id → get, user, by, id."""
    spaced = _CAMEL_B.sub(r"\1 \2", _CAMEL_A.sub(r"\1 \2", text))
    return [w.lower() for w in _WORD.findall(spaced)]


def _bucket(token: str, dims: int) -> tuple[int, float]:
    # blake2b, not Python's hash(): it must give the same answer in every process and every run
    n = int.from_bytes(hashlib.blake2b(token.encode(), digest_size=8).digest(), "big")
    return n % dims, (1.0 if (n >> 63) & 1 else -1.0)


def _local_vector(text: str, dims: int) -> list[float]:
    tokens = [t for t in tokenize(text)[:6000] if t not in _STOP] or ["<empty>"]
    counts: dict[str, int] = {}
    for t in tokens:
        counts[t] = counts.get(t, 0) + 1
    pairs: dict[str, int] = {}
    for a, b in zip(tokens, tokens[1:]):
        key = f"{a} {b}"
        pairs[key] = pairs.get(key, 0) + 1

    vec = [0.0] * dims
    for tok, c in counts.items():
        i, sign = _bucket(tok, dims)
        vec[i] += sign * (1.0 + math.log(c))
    for pair, c in pairs.items():  # word pairs add a little phrase sensitivity
        i, sign = _bucket(pair, dims)
        vec[i] += sign * 0.5 * (1.0 + math.log(c))
    if not any(vec):
        vec[0] = 1.0
    return _normalize(vec)


# ── gemini provider ──


async def _gemini(texts: list[str], task: str, dims: int) -> list[list[float]]:
    model = settings.gemini_embedding_model
    task_type = "RETRIEVAL_DOCUMENT" if task == "document" else "RETRIEVAL_QUERY"
    body = {
        "requests": [
            {
                "model": f"models/{model}",
                "content": {"parts": [{"text": t}]},
                "taskType": task_type,
                "outputDimensionality": dims,
            }
            for t in texts
        ]
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(60.0)) as client:
            r = await client.post(
                f"{GEMINI_BASE}/models/{model}:batchEmbedContents",
                json=body,
                headers={"x-goog-api-key": settings.gemini_api_key},  # header, so the key never appears in a URL or log
            )
    except httpx.HTTPError as err:
        raise EmbeddingError(f"Could not reach Gemini ({type(err).__name__})") from err

    if r.status_code != 200:
        try:
            msg = r.json()["error"]["message"]
        except Exception:
            msg = r.text[:200]
        raise EmbeddingError(f"Gemini error {r.status_code}: {msg[:300]}", 429 if r.status_code == 429 else 502)

    items = r.json().get("embeddings", [])
    if len(items) != len(texts):
        raise EmbeddingError("Gemini returned a different number of embeddings than requested")
    out = []
    for item in items:
        values = item.get("values", [])
        if len(values) != dims:
            raise EmbeddingError(f"Gemini returned {len(values)} dimensions, expected {dims}")
        # reduced-size Gemini embeddings are not unit length, so normalize before cosine search
        out.append(_normalize(values))
    return out


async def embed(texts: list[str], task: str) -> list[list[float]]:
    ok, reason = provider_status()
    if not ok:
        raise EmbeddingError(reason or "Embedding provider is not configured", 503)
    dims = settings.embedding_dimensions
    if settings.embedding_provider == "local":
        return await asyncio.to_thread(lambda: [_local_vector(t, dims) for t in texts])
    return await _gemini(texts, task, dims)