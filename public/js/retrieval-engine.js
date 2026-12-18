import { getBook, listAllBookChunks } from './firebase-app.js';
import { getBookVectorIndex, saveBookVectorIndex } from './local-storage.js';
import { ENGLISH_EMBEDDING_MODEL, EMBEDDING_DIMENSION } from './chunker.js';
import { embedQuery } from './embeddings.js';
import { cosineSimilarity, rankAndSelectChunks } from './retrieval-core.js';

export { cosineSimilarity, rankAndSelectChunks };

export class RetrievalError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RetrievalError';
    this.code = code;
  }
}

/**
 * Load all chunks + embeddings for a textbook, preferring the local IndexedDB vector cache
 * when its ownerUid, indexVersion, and embeddingModel match Firestore's current book metadata.
 */
export async function loadBookIndex({ uid, bookId, book = null, onStatus = () => {} }) {
  if (!bookId) {
    throw new RetrievalError('INVALID_BOOK', 'A valid textbook ID is required to load the retrieval index.');
  }
  if (!uid) {
    throw new RetrievalError('AUTH_REQUIRED', 'Please sign in to access your textbooks.');
  }

  onStatus({ stage: 'checking-metadata', message: 'Checking textbook index metadata...' });
  const bookDoc = book || (await getBook(bookId));
  if (!bookDoc) {
    throw new RetrievalError('BOOK_NOT_FOUND', 'Selected textbook could not be found in Firestore.');
  }
  if (bookDoc.ownerUid && bookDoc.ownerUid !== uid) {
    throw new RetrievalError('ACCESS_DENIED', 'Access denied: this textbook belongs to another student account.');
  }

  const expectedModel = bookDoc.embeddingModel || ENGLISH_EMBEDDING_MODEL;
  const expectedDim = bookDoc.embeddingDimension || EMBEDDING_DIMENSION;
  const expectedVersion = bookDoc.indexVersion || 1;
  const expectedTotal = Number(bookDoc.totalChunks) || 0;

  onStatus({ stage: 'checking-cache', message: 'Checking local IndexedDB vector cache...' });
  const cached = await getBookVectorIndex(bookId);
  const cacheBelongsToStudent = cached && (!cached.ownerUid || cached.ownerUid === uid);
  if (
    cacheBelongsToStudent &&
    cached.indexVersion === expectedVersion &&
    cached.embeddingModel === expectedModel &&
    Array.isArray(cached.chunks) &&
    cached.chunks.length > 0 &&
    (expectedTotal === 0 || cached.chunks.length === expectedTotal)
  ) {
    onStatus({ stage: 'ready', source: 'indexeddb', message: `Loaded ${cached.chunks.length} cached chunks locally.` });
    return {
      book: bookDoc,
      bookId,
      ownerUid: uid,
      embeddingModel: cached.embeddingModel,
      embeddingDimension: cached.embeddingDimension,
      indexVersion: cached.indexVersion,
      chunks: cached.chunks,
      source: 'indexeddb',
    };
  }

  onStatus({
    stage: 'fetching-firestore',
    message: cached
      ? 'Local cache missing or outdated. Fetching textbook vectors from Cloud Firestore...'
      : 'Fetching textbook index & vectors from Cloud Firestore...',
  });

  const allChunks = await listAllBookChunks({ uid, bookId, maxPages: 30 });
  const sortedChunks = allChunks
    .filter((c) => {
      if (c.ownerUid && c.ownerUid !== uid) return false;
      if (!Array.isArray(c.embedding) || c.embedding.length === 0) return false;
      if (c.embeddingModel && c.embeddingModel !== expectedModel) {
        return false;
      }
      return c.embedding.length === expectedDim;
    })
    .sort((a, b) => (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0));

  if (sortedChunks.length === 0) {
    throw new RetrievalError(
      'MISSING_CHUNKS',
      'No indexed passages were found for this textbook. Please re-process or upload the textbook again.'
    );
  }

  await saveBookVectorIndex({
    bookId,
    ownerUid: uid,
    embeddingModel: expectedModel,
    embeddingDimension: expectedDim,
    indexVersion: expectedVersion,
    totalChunks: sortedChunks.length,
    chunks: sortedChunks,
  }).catch(() => {});

  onStatus({ stage: 'ready', source: 'firestore', message: `Indexed ${sortedChunks.length} chunks across the textbook.` });
  return {
    book: bookDoc,
    bookId,
    ownerUid: uid,
    embeddingModel: expectedModel,
    embeddingDimension: expectedDim,
    indexVersion: expectedVersion,
    chunks: sortedChunks,
    source: 'firestore',
  };
}

/**
 * Full semantic retrieval pipeline:
 * 1. Validate student ownership, non-empty chunks, and non-empty query.
 * 2. Embed query locally with the exact embeddingModel stored on the book index.
 * 3. Compare across ALL chunks in the selected textbook (never restricted to Chapter 1).
 * 4. Rank by cosine similarity + lexical relevance, deduplicate, expand adjacent chunks, return top 8-12.
 */
export async function retrieveRelevantChunks({
  uid = null,
  query,
  retrievalQuery = null,
  bookIndex,
  topK = 10,
  onModelProgress = () => {},
}) {
  if (!bookIndex || !Array.isArray(bookIndex.chunks)) {
    throw new RetrievalError('MISSING_INDEX', 'Textbook retrieval index is not loaded yet.');
  }
  if (uid && bookIndex.ownerUid && bookIndex.ownerUid !== uid) {
    throw new RetrievalError('ACCESS_DENIED', 'Access denied: textbook index belongs to another student.');
  }
  if (bookIndex.chunks.length === 0) {
    throw new RetrievalError('MISSING_CHUNKS', 'This textbook has no indexed passages available.');
  }

  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    throw new RetrievalError('EMPTY_QUESTION', 'Please enter a non-empty question or quiz topic.');
  }
  const searchQuery = String(retrievalQuery || cleanQuery).trim() || cleanQuery;

  const model = bookIndex.embeddingModel || ENGLISH_EMBEDDING_MODEL;
  let embedOut;
  try {
    embedOut = await embedQuery(searchQuery, {
      model,
      onModelProgress,
    });
  } catch (err) {
    throw new RetrievalError(
      'EMBEDDING_FAILED',
      `Failed to generate local semantic embedding (${err?.message || 'worker unavailable'}). Please refresh and try again.`
    );
  }

  const ranked = rankAndSelectChunks({
    query: cleanQuery,
    queryEmbedding: embedOut.embedding,
    chunks: bookIndex.chunks,
    topK,
  });

  return {
    ...ranked,
    model,
    device: embedOut.device,
    totalIndexedChunks: bookIndex.chunks.length,
    indexSource: bookIndex.source || 'unknown',
  };
}
