const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should',
  'may', 'might', 'can', 'of', 'in', 'to', 'for', 'with', 'on', 'at', 'from',
  'by', 'about', 'as', 'into', 'like', 'through', 'after', 'over', 'between',
  'out', 'against', 'during', 'without', 'before', 'under', 'around', 'among',
  'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how',
  'this', 'that', 'these', 'those', 'it', 'its', 'they', 'their', 'them',
  'and', 'or', 'but', 'if', 'not', 'no', 'so', 'than', 'then', 'please', 'explain', 'give', 'me'
]);

export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i += 1) {
    const a = Number(vecA[i]) || 0;
    const b = Number(vecB[i]) || 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function tokenizeKeywords(text) {
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9+\-*/=∑∫√≤≥≠\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u4E00-\u9FFF\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  return Array.from(new Set(tokens));
}

function computeChunkDocumentFrequencies(chunks, queryTerms) {
  const df = new Map();
  for (const term of queryTerms) df.set(term, 0);
  for (const chunk of chunks) {
    const hay = `${chunk.chapter || ''} ${chunk.heading || ''} ${chunk.content || ''}`.toLowerCase();
    for (const term of queryTerms) {
      if (hay.includes(term)) {
        df.set(term, (df.get(term) || 0) + 1);
      }
    }
  }
  return df;
}

function computeLexicalScore(queryLower, queryTerms, dfMap, totalDocs, chunk) {
  if (queryTerms.length === 0) return 0;
  const titleHay = `${chunk.chapter || ''} ${chunk.heading || ''}`.toLowerCase();
  const bodyHay = String(chunk.content || '').toLowerCase();
  const fullHay = `${titleHay}\n${bodyHay}`;

  let matchedWeight = 0;
  let totalWeight = 0;
  let headingHits = 0;

  for (const term of queryTerms) {
    const df = dfMap.get(term) || 0;
    const idf = Math.log(1 + (totalDocs + 1) / (df + 1));
    totalWeight += idf;
    if (fullHay.includes(term)) {
      matchedWeight += idf;
      if (titleHay.includes(term)) {
        headingHits += 1;
      }
    }
  }

  let score = totalWeight > 0 ? matchedWeight / totalWeight : 0;

  const cleanPhrase = queryLower.replace(/[^\w\s+]/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleanPhrase.length >= 8 && fullHay.includes(cleanPhrase)) {
    score = Math.min(1, score + 0.25);
  } else if (headingHits > 0) {
    score = Math.min(1, score + Math.min(0.15, headingHits * 0.06));
  }

  return Math.max(0, Math.min(1, score));
}

function isNearDuplicateContent(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const wordsA = new Set(a.toLowerCase().split(/\s+/).filter(Boolean));
  const wordsB = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  if (wordsA.size === 0 || wordsB.size === 0) return false;
  let overlap = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) overlap += 1;
  }
  const jaccard = overlap / (wordsA.size + wordsB.size - overlap);
  return jaccard >= 0.86;
}

/**
 * Core hybrid cosine + lexical ranking, deduplication, and adjacent chunk expansion
 * across the complete textbook.
 */
export function rankAndSelectChunks({ query, queryEmbedding, chunks, topK = 10 }) {
  const safeTopK = Math.max(1, Math.min(12, Number(topK) || 10));
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return {
      results: [],
      evidenceStatus: 'insufficient',
      topSemanticScore: 0,
      topLexicalScore: 0,
    };
  }

  const queryLower = String(query || '').toLowerCase();
  const queryTerms = tokenizeKeywords(query);
  const dfMap = computeChunkDocumentFrequencies(chunks, queryTerms);
  const totalDocs = chunks.length;

  const byChunkIndex = new Map();
  const scored = [];

  for (const chunk of chunks) {
    byChunkIndex.set(chunk.chunkIndex, chunk);
    if (!Array.isArray(chunk.embedding) || chunk.embedding.length !== queryEmbedding.length) {
      continue;
    }
    const rawCosine = cosineSimilarity(queryEmbedding, chunk.embedding);
    const semanticScore = Math.max(0, rawCosine);
    const lexicalScore = computeLexicalScore(queryLower, queryTerms, dfMap, totalDocs, chunk);
    const combinedScore = 0.74 * semanticScore + 0.26 * lexicalScore;

    scored.push({
      chunk,
      semanticScore,
      lexicalScore,
      combinedScore,
      isAdjacentContext: false,
    });
  }

  scored.sort((a, b) => b.combinedScore - a.combinedScore);

  const topSemanticScore = scored[0]?.semanticScore || 0;
  const topLexicalScore = scored.reduce((m, s) => Math.max(m, s.lexicalScore), 0);

  const selected = [];
  const seenHashes = new Set();
  const selectedIndexes = new Set();

  const canAccept = (candidate) => {
    const ch = candidate.chunk;
    if (selectedIndexes.has(ch.chunkIndex)) return false;
    if (ch.contentHash && seenHashes.has(ch.contentHash)) return false;
    for (const existing of selected) {
      if (isNearDuplicateContent(existing.chunk.content, ch.content)) {
        return false;
      }
    }
    return true;
  };

  const primaryBudget = Math.max(1, Math.min(safeTopK, Math.ceil(safeTopK * 0.75)));
  for (const item of scored) {
    if (selected.length >= primaryBudget) break;
    if (!canAccept(item)) continue;
    selected.push(item);
    selectedIndexes.add(item.chunk.chunkIndex);
    if (item.chunk.contentHash) seenHashes.add(item.chunk.contentHash);
  }

  const topAnchors = selected.slice(0, 3);
  for (const anchor of topAnchors) {
    if (selected.length >= safeTopK) break;
    for (const neighborIdx of [anchor.chunk.chunkIndex + 1, anchor.chunk.chunkIndex - 1]) {
      if (selected.length >= safeTopK) break;
      const neighbor = byChunkIndex.get(neighborIdx);
      if (!neighbor) continue;
      if (neighbor.chapter && anchor.chunk.chapter && neighbor.chapter !== anchor.chunk.chapter) {
        continue;
      }
      const neighborEntry = scored.find((s) => s.chunk.chunkIndex === neighborIdx) || {
        chunk: neighbor,
        semanticScore: anchor.semanticScore * 0.8,
        lexicalScore: 0,
        combinedScore: anchor.combinedScore * 0.78,
      };
      if (!canAccept(neighborEntry)) continue;
      selected.push({ ...neighborEntry, isAdjacentContext: true });
      selectedIndexes.add(neighbor.chunkIndex);
      if (neighbor.contentHash) seenHashes.add(neighbor.contentHash);
    }
  }

  for (const item of scored) {
    if (selected.length >= safeTopK) break;
    if (!canAccept(item)) continue;
    selected.push(item);
    selectedIndexes.add(item.chunk.chunkIndex);
    if (item.chunk.contentHash) seenHashes.add(item.chunk.contentHash);
  }

  const hasMeaningfulGrounding = topSemanticScore >= 0.25 || (topSemanticScore >= 0.18 && topLexicalScore >= 0.35);
  const evidenceStatus = hasMeaningfulGrounding ? 'grounded' : 'insufficient';

  const results = selected.map((s) => ({
    id: s.chunk.id || `chk_${String(s.chunk.chunkIndex).padStart(5, '0')}`,
    chunkIndex: s.chunk.chunkIndex,
    content: s.chunk.content,
    chapter: s.chunk.chapter || '',
    heading: s.chunk.heading || '',
    pageStart: s.chunk.pageStart,
    pageEnd: s.chunk.pageEnd,
    tokenCount: s.chunk.tokenCount || 0,
    semanticScore: Math.round(s.semanticScore * 1000) / 1000,
    lexicalScore: Math.round(s.lexicalScore * 1000) / 1000,
    score: Math.round(s.combinedScore * 1000) / 1000,
    isAdjacentContext: Boolean(s.isAdjacentContext),
  }));

  return {
    results,
    evidenceStatus,
    topSemanticScore: Math.round(topSemanticScore * 1000) / 1000,
    topLexicalScore: Math.round(topLexicalScore * 1000) / 1000,
  };
}
