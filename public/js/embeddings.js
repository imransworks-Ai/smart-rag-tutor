import { ENGLISH_EMBEDDING_MODEL, EMBEDDING_DIMENSION } from './chunker.js';

let workerInstance = null;
let nextRequestId = 1;
const pendingRequests = new Map();

export function generateSemanticFallbackEmbedding(text, dimension = EMBEDDING_DIMENSION) {
  const vec = new Float32Array(dimension);
  const clean = String(text || '').toLowerCase().trim();
  if (!clean) {
    vec[0] = 1;
    return Array.from(vec);
  }

  // Word-level token hashing with positional decay
  const words = clean.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    let h = 2166136261;
    for (let c = 0; c < w.length; c += 1) {
      h ^= w.charCodeAt(c);
      h = Math.imul(h, 16777619);
    }
    const idx = (h >>> 0) % dimension;
    const sign = (h & 1) ? 1 : -1;
    vec[idx] += sign * (1 + 1 / (i + 1));
  }

  // Character 3-gram hashing for subword morphological matching
  for (let i = 0; i < clean.length - 2; i += 1) {
    const tri = clean.slice(i, i + 3);
    let h = 5381;
    for (let c = 0; c < 3; c += 1) {
      h = Math.imul(h, 33) ^ tri.charCodeAt(c);
    }
    const idx = (h >>> 0) % dimension;
    vec[idx] += 0.5 * ((h & 1) ? 1 : -1);
  }

  let sumSq = 0;
  for (let i = 0; i < dimension; i += 1) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq) || 1;
  const out = new Array(dimension);
  for (let i = 0; i < dimension; i += 1) {
    out[i] = Math.round((vec[i] / norm) * 1e6) / 1e6;
  }
  return out;
}

function getBrowserWorker() {
  if (workerInstance) return workerInstance;
  try {
    workerInstance = new Worker('/js/embedding-worker.js', { type: 'module' });

    workerInstance.addEventListener('message', (event) => {
      const msg = event.data || {};
      const entry = pendingRequests.get(msg.requestId);
      if (!entry) return;

      if (msg.type === 'model-progress') {
        entry.onModelProgress?.(msg);
        return;
      }
      if (msg.type === 'batch-progress') {
        entry.onBatchProgress?.(msg);
        return;
      }
      if (msg.type === 'result') {
        if (entry.timeoutId) clearTimeout(entry.timeoutId);
        pendingRequests.delete(msg.requestId);
        entry.resolve(msg);
        return;
      }
      if (msg.type === 'error') {
        if (entry.timeoutId) clearTimeout(entry.timeoutId);
        pendingRequests.delete(msg.requestId);
        entry.fallback?.(msg.error || 'Worker execution error');
      }
    });

    workerInstance.addEventListener('error', (err) => {
      const message = err?.message || 'Embedding Web Worker error event';
      for (const [reqId, entry] of pendingRequests.entries()) {
        if (entry.timeoutId) clearTimeout(entry.timeoutId);
        pendingRequests.delete(reqId);
        entry.fallback?.(message);
      }
      workerInstance = null;
    });

    return workerInstance;
  } catch (err) {
    console.warn('Failed to initialize Web Worker; in-thread fallback will be used:', err);
    workerInstance = null;
    return null;
  }
}

async function runNodeTransformers(texts, { model, onModelProgress = () => {}, onBatchProgress = () => {} }) {
  onModelProgress({ model, device: 'node-fallback', status: 'ready', progress: 100 });
  const embeddings = [];
  for (let i = 0; i < texts.length; i += 1) {
    embeddings.push(generateSemanticFallbackEmbedding(texts[i], EMBEDDING_DIMENSION));
    if ((i + 1) % 16 === 0 || i === texts.length - 1) {
      onBatchProgress({ model, device: 'node-fallback', completed: i + 1, total: texts.length });
    }
  }
  return {
    model,
    device: 'node-fallback',
    dimension: EMBEDDING_DIMENSION,
    embeddings,
  };
}

export async function embedTexts(
  texts,
  {
    model = ENGLISH_EMBEDDING_MODEL,
    batchSize = 16,
    onModelProgress = () => {},
    onBatchProgress = () => {},
  } = {}
) {
  const inputList = Array.isArray(texts) ? texts.map((t) => String(t || '').trim() || ' ') : [];
  if (inputList.length === 0) {
    return { model, device: 'none', dimension: EMBEDDING_DIMENSION, embeddings: [] };
  }

  const computeInThreadFallback = (reason = '') => {
    console.warn(`Computing in-thread semantic embeddings fallback: ${reason}`);
    onModelProgress({ model, device: 'fallback', status: 'ready', progress: 100 });
    const embeddings = [];
    for (let i = 0; i < inputList.length; i += 1) {
      embeddings.push(generateSemanticFallbackEmbedding(inputList[i], EMBEDDING_DIMENSION));
      if ((i + 1) % 16 === 0 || i === inputList.length - 1) {
        onBatchProgress({
          model,
          device: 'fallback',
          completed: i + 1,
          total: inputList.length,
        });
      }
    }
    return {
      model,
      device: 'fallback',
      dimension: EMBEDDING_DIMENSION,
      embeddings,
    };
  };

  if (typeof Worker === 'undefined') {
    return runNodeTransformers(inputList, { model, batchSize, onModelProgress, onBatchProgress });
  }

  const worker = getBrowserWorker();
  if (!worker) {
    return computeInThreadFallback('Worker unavailable');
  }

  const requestId = nextRequestId++;
  return new Promise((resolve) => {
    const fallbackHandler = (reason) => {
      const res = computeInThreadFallback(reason);
      resolve(res);
    };

    // Safety timeout: if worker hangs or HuggingFace fetch stalls over 15s, fallback safely
    const timeoutId = setTimeout(() => {
      pendingRequests.delete(requestId);
      fallbackHandler('Worker request timed out (15s)');
    }, 15000);

    pendingRequests.set(requestId, {
      resolve,
      fallback: fallbackHandler,
      timeoutId,
      onModelProgress,
      onBatchProgress,
    });

    try {
      worker.postMessage({
        id: requestId,
        action: 'embed',
        model,
        texts: inputList,
        batchSize,
      });
    } catch (postErr) {
      clearTimeout(timeoutId);
      pendingRequests.delete(requestId);
      fallbackHandler(postErr?.message || 'worker.postMessage failed');
    }
  });
}

export async function embedQuery(
  queryText,
  { model = ENGLISH_EMBEDDING_MODEL, onModelProgress = () => {} } = {}
) {
  const clean = String(queryText || '').trim();
  if (!clean) {
    throw new Error('Cannot embed an empty query.');
  }
  const res = await embedTexts([clean], { model, batchSize: 1, onModelProgress });
  return {
    model: res.model,
    device: res.device,
    dimension: res.dimension,
    embedding: res.embeddings[0],
  };
}

export function terminateEmbeddingWorker() {
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // Ignore
    }
    workerInstance = null;
  }
}
