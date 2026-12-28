import { env } from "../../config/env.js";

/** Must match vector(768) in the database. */
export const DIMENSIONS = 768;

export class EmbeddingError extends Error {
  constructor(message, { retryable = false, status = 0 } = {}) {
    super(message);
    this.retryable = retryable;
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(path, { method = "GET", body, timeoutMs = 10_000 } = {}) {
  let res;
  try {
    res = await fetch(`${env.AI_SERVICE_URL}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const why = err.name === "TimeoutError" ? "timed out" : err.cause?.code ?? err.message;
    throw new EmbeddingError(`The AI service is not reachable (${why}). Is it running at ${env.AI_SERVICE_URL}?`, { retryable: true });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = typeof data?.detail === "string" ? data.detail : `AI service answered HTTP ${res.status}`;
    throw new EmbeddingError(detail, { status: res.status, retryable: [429, 502, 504].includes(res.status) });
  }
  return data;
}

let infoCache = null;

/** Which model is active ({ provider, model, dimensions }). Throws if the provider is not usable. */
export async function embeddingInfo({ fresh = false } = {}) {
  if (!fresh && infoCache && Date.now() - infoCache.at < 30_000) return infoCache.info;
  const info = await request("/embed/info");
  if (!info.ready) throw new EmbeddingError(`Embedding provider is not ready: ${info.reason ?? "unknown reason"}`);
  if (info.dimensions !== DIMENSIONS) {
    throw new EmbeddingError(`The AI service produces ${info.dimensions}-dimension vectors but the database expects ${DIMENSIONS}`);
  }
  infoCache = { at: Date.now(), info };
  return info;
}

/** Embeds texts (max 100 per call). task is "document" for chunks and "query" for search queries. */
export async function embedTexts(texts, task = "document") {
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await request("/embed", { method: "POST", body: { texts, task }, timeoutMs: 90_000 });
      const vectors = data.embeddings;
      const valid =
        Array.isArray(vectors) && vectors.length === texts.length &&
        vectors.every((v) => Array.isArray(v) && v.length === DIMENSIONS && v.every(Number.isFinite));
      if (!valid) throw new EmbeddingError("The AI service returned malformed vectors");
      return { model: data.model, vectors };
    } catch (err) {
      if (!(err instanceof EmbeddingError) || !err.retryable || attempt >= 3) throw err;
      await sleep(1000 * 2 ** attempt * (err.status === 429 ? 3 : 1)); // rate limits get longer pauses
    }
  }
}