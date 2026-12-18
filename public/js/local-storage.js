export const MAX_PDF_MB = 50;
export const MAX_PDF_BYTES = MAX_PDF_MB * 1024 * 1024;
export const MAX_PDF_PAGES = 1000;
export const MAX_CHUNKS_PER_BOOK = 2500;

const DB_NAME = 'smart_rag_tutor_local_v1';
const DB_VERSION = 2;
const STORE_FILES = 'files';
const STORE_CHECKPOINTS = 'checkpoints';
const STORE_VECTOR_INDEXES = 'vectorIndexes';

export class LocalStorageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LocalStorageError';
    this.code = code;
  }
}

function mapIndexedDbError(err) {
  if (err instanceof LocalStorageError) return err;
  const name = err?.name || '';
  const msg = String(err?.message || err || '');
  if (name === 'QuotaExceededError' || /quota|disk space|storage full/i.test(msg)) {
    return new LocalStorageError(
      'INDEXEDDB_QUOTA_EXCEEDED',
      'Browser local storage is full. Please remove an unused local textbook or free device storage space and try again.'
    );
  }
  if (name === 'SecurityError' || name === 'InvalidStateError' || /indexedDB/i.test(msg)) {
    return new LocalStorageError(
      'INDEXEDDB_UNAVAILABLE',
      'Browser IndexedDB storage is unavailable (private browsing or restricted storage permissions).'
    );
  }
  return new LocalStorageError('INDEXEDDB_ERROR', msg || 'Local browser storage operation failed.');
}

function openLocalDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new LocalStorageError('INDEXEDDB_UNAVAILABLE', 'IndexedDB is not supported in this browser.'));
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_FILES)) {
          const fileStore = db.createObjectStore(STORE_FILES, { keyPath: 'bookId' });
          fileStore.createIndex('byHash', 'fileHash', { unique: false });
          fileStore.createIndex('byOwner', 'ownerUid', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_CHECKPOINTS)) {
          db.createObjectStore(STORE_CHECKPOINTS, { keyPath: 'bookId' });
        }
        if (!db.objectStoreNames.contains(STORE_VECTOR_INDEXES)) {
          db.createObjectStore(STORE_VECTOR_INDEXES, { keyPath: 'bookId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(mapIndexedDbError(req.error));
      req.onblocked = () => reject(new LocalStorageError('INDEXEDDB_BLOCKED', 'Local database upgrade is blocked by another open tab.'));
    } catch (err) {
      reject(mapIndexedDbError(err));
    }
  });
}

function runTx(storeName, mode, executor) {
  return openLocalDb().then((db) => new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = executor(store);
      let resultValue;
      if (req && typeof req === 'object' && 'onsuccess' in req) {
        req.onsuccess = () => {
          resultValue = req.result;
        };
        req.onerror = () => reject(mapIndexedDbError(req.error));
      }
      tx.oncomplete = () => {
        db.close();
        resolve(resultValue);
      };
      tx.onerror = () => {
        db.close();
        reject(mapIndexedDbError(tx.error));
      };
      tx.onabort = () => {
        db.close();
        reject(mapIndexedDbError(tx.error || new Error('IndexedDB transaction aborted')));
      };
    } catch (err) {
      db.close();
      reject(mapIndexedDbError(err));
    }
  }));
}

export async function requestPersistentStorage() {
  let persisted = false;
  let estimate = null;
  try {
    if (navigator?.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
    if (!persisted && navigator?.storage?.persist) {
      persisted = await navigator.storage.persist();
    }
    if (navigator?.storage?.estimate) {
      estimate = await navigator.storage.estimate();
    }
  } catch {
    // Non-fatal on browsers without storage persistence APIs
  }
  return { persisted, estimate };
}

export async function computeFileSha256(blobOrBuffer) {
  const buffer = blobOrBuffer instanceof ArrayBuffer
    ? blobOrBuffer
    : await blobOrBuffer.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback FNV-1a mix if subtle crypto unavailable in non-secure context
  const bytes = new Uint8Array(buffer);
  let h = 2166136261;
  const step = Math.max(1, Math.floor(bytes.length / 4096));
  for (let i = 0; i < bytes.length; i += step) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return `fnv_${bytes.length}_${(h >>> 0).toString(16)}`;
}

export async function saveLocalPdf({ bookId, ownerUid, fileBlob, fileName, fileHash, pageCount = 0 }) {
  if (!bookId || !fileBlob) {
    throw new LocalStorageError('INVALID_LOCAL_PDF', 'Book ID and PDF Blob are required.');
  }
  await requestPersistentStorage();
  const record = {
    bookId,
    ownerUid: ownerUid || '',
    fileBlob,
    fileName: fileName || 'textbook.pdf',
    fileSize: fileBlob.size || 0,
    fileHash: fileHash || '',
    pageCount,
    createdAt: new Date().toISOString(),
  };
  await runTx(STORE_FILES, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getLocalPdf(bookId) {
  if (!bookId) return null;
  try {
    return (await runTx(STORE_FILES, 'readonly', (store) => store.get(bookId))) || null;
  } catch {
    return null;
  }
}

export async function deleteLocalPdf(bookId) {
  if (!bookId) return;
  await runTx(STORE_FILES, 'readwrite', (store) => store.delete(bookId));
}

export async function listLocalPdfs() {
  try {
    return (await runTx(STORE_FILES, 'readonly', (store) => store.getAll())) || [];
  } catch {
    return [];
  }
}

export async function saveProcessingCheckpoint(bookId, checkpoint) {
  if (!bookId || !checkpoint) return;
  await runTx(STORE_CHECKPOINTS, 'readwrite', (store) => store.put({
    bookId,
    ...checkpoint,
    updatedAt: new Date().toISOString(),
  }));
}

export async function getProcessingCheckpoint(bookId) {
  if (!bookId) return null;
  try {
    return (await runTx(STORE_CHECKPOINTS, 'readonly', (store) => store.get(bookId))) || null;
  } catch {
    return null;
  }
}

export async function deleteProcessingCheckpoint(bookId) {
  if (!bookId) return;
  try {
    await runTx(STORE_CHECKPOINTS, 'readwrite', (store) => store.delete(bookId));
  } catch {
    // ignore cleanup errors
  }
}

export async function saveBookVectorIndex({
  bookId,
  ownerUid,
  embeddingModel,
  embeddingDimension,
  indexVersion,
  totalChunks,
  chunks,
}) {
  if (!bookId || !Array.isArray(chunks)) return null;
  const compactChunks = chunks.map((c) => ({
    id: c.id || `chk_${String(c.chunkIndex).padStart(5, '0')}`,
    chunkIndex: c.chunkIndex,
    content: c.content,
    chapter: c.chapter || '',
    heading: c.heading || '',
    pageStart: c.pageStart,
    pageEnd: c.pageEnd,
    tokenCount: c.tokenCount || 0,
    contentHash: c.contentHash || '',
    embeddingModel: c.embeddingModel || embeddingModel,
    embeddingDimension: c.embeddingDimension || embeddingDimension,
    embedding: Array.isArray(c.embedding) ? Array.from(c.embedding) : [],
  }));

  const record = {
    bookId,
    ownerUid: ownerUid || '',
    embeddingModel: embeddingModel || '',
    embeddingDimension: Number(embeddingDimension) || 384,
    indexVersion: Number(indexVersion) || 1,
    totalChunks: Number(totalChunks) || compactChunks.length,
    chunks: compactChunks,
    cachedAt: new Date().toISOString(),
  };
  await runTx(STORE_VECTOR_INDEXES, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getBookVectorIndex(bookId) {
  if (!bookId) return null;
  try {
    return (await runTx(STORE_VECTOR_INDEXES, 'readonly', (store) => store.get(bookId))) || null;
  } catch {
    return null;
  }
}

export async function deleteBookVectorIndex(bookId) {
  if (!bookId) return;
  try {
    await runTx(STORE_VECTOR_INDEXES, 'readwrite', (store) => store.delete(bookId));
  } catch {
    // ignore cleanup errors
  }
}

export function formatBytesMb(bytes) {
  const mb = (Number(bytes) || 0) / (1024 * 1024);
  return `${mb < 0.1 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
}
