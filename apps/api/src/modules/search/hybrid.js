import { HttpError } from "../../middleware/error.js";
import { searchVector } from "../embeddings/vector-search.js";
import { searchFullText, splitTerms } from "./fulltext.js";

/** Standard RRF constant: it keeps one list's #1 from completely dominating. */
export const RRF_K = 60;

/** Semantic hits below this cosine similarity are noise, not matches. */
export const MIN_SEMANTIC = 0.05;

/**
 * Reciprocal Rank Fusion. Pure function, no database.
 *
 * lists: [{ name, weight, items: [{ id, ... }] }], each `items` already sorted best-first.
 * An item's score is the sum over lists of  weight / (k + rank),  where rank starts at 1.
 * Ties are broken by best rank, then by id, so the order is always deterministic.
 */
export function fuseRankings(lists, { k = RRF_K } = {}) {
  const byId = new Map();
  for (const list of lists) {
    list.items.forEach((item, index) => {
      const rank = index + 1;
      let entry = byId.get(item.id);
      if (!entry) {
        entry = { id: item.id, item, score: 0, ranks: {}, sources: [] };
        byId.set(item.id, entry);
      }
      if (entry.ranks[list.name] !== undefined) return; // an id appearing twice in one list counts once
      entry.score += list.weight / (k + rank);
      entry.ranks[list.name] = rank;
      entry.sources.push(list.name);
    });
  }
  const best = (e) => Math.min(...Object.values(e.ranks));
  return [...byId.values()].sort(
    (a, b) => b.score - a.score || best(a) - best(b) || String(a.id).localeCompare(String(b.id)),
  );
}

/**
 * Hybrid retrieval: keyword + semantic, fused with RRF.
 * Ownership is NOT checked here: the caller (route) must verify the repository belongs to the user.
 *
 * mode "hybrid"   → both; if semantic is unavailable, falls back to keyword and says why
 * mode "keyword"  → full-text only
 * mode "semantic" → vectors only; a missing feature is an error
 */
export async function searchHybrid({ repositoryId, q, limit = 10, path = null, language = null, kind = null, mode = "hybrid" }) {
  const terms = splitTerms(q);
  const depth = Math.min(Math.max(limit * 3, 30), 100);
  const filters = { path, language, kind };

  const wantKeyword = mode !== "semantic" && terms.length > 0;
  const wantSemantic = mode !== "keyword";

  const keywordPromise = wantKeyword ? searchFullText({ repositoryId, q, limit: depth, ...filters }) : null;
  // Never rejects: failures are captured so the keyword promise can't become an unhandled rejection
  const semanticPromise = wantSemantic
    ? searchVector({ repositoryId, q, limit: depth, ...filters }).then((value) => ({ value }), (error) => ({ error }))
    : null;
  const [keyword, semanticOutcome] = await Promise.all([keywordPromise, semanticPromise]);

  const semantic = { used: false, model: null, reason: null, code: null };
  let semanticItems = [];
  if (semanticOutcome?.error) {
    const err = semanticOutcome.error;
    // In hybrid mode an unavailable semantic side only degrades the answer; anything else is a real bug
    if (mode === "semantic" || !(err instanceof HttpError)) throw err;
    semantic.reason = err.message;
    semantic.code = err.code ?? null;
  } else if (semanticOutcome?.value) {
    semantic.used = true;
    semantic.model = semanticOutcome.value.model;
    semanticItems = semanticOutcome.value.results;
    if (mode === "hybrid") semanticItems = semanticItems.filter((r) => r.score >= MIN_SEMANTIC);
  } else if (mode === "keyword") {
    semantic.reason = "Semantic search was not requested";
  }

  const keywordItems = keyword?.results ?? [];
  const lists = [
    // when no chunk had every word, the keyword evidence is weaker
    { name: "keyword", weight: keyword?.mode === "any" ? 0.5 : 1, items: keywordItems },
    { name: "semantic", weight: 1, items: semanticItems },
  ];

  const results = fuseRankings(lists)
    .slice(0, limit)
    .map((e) => {
      const r = e.item;
      return {
        id: r.id,
        title: r.title,
        kind: r.kind,
        symbolId: r.symbolId,
        path: r.path,
        language: r.language,
        startLine: r.startLine,
        endLine: r.endLine,
        reference: r.reference,
        score: Math.round(e.score * 100000) / 100000,
        sources: e.sources,
        ranks: e.ranks,
        matches: r.matches,
      };
    });

  return {
    terms,
    mode,
    keyword: { used: wantKeyword, mode: keyword?.mode ?? null, total: keyword?.total ?? 0 },
    semantic,
    results,
  };
}