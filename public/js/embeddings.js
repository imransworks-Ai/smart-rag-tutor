import { ENGLISH_EMBEDDING_MODEL, EMBEDDING_DIMENSION } from './chunker.js';

let workerInstance = null;
let nextRequestId = 1;
const pendingRequests = new Map();
const nodePipelineCache = new Map();

function getBrowserWorker() {
  if (workerInstance) return workerInstance;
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
      pendingRequests.delete(msg.requestId);
      entry.resolve(msg);
      return;
    }
    if (msg.type === 'error') {
      pendingRequests.delete(msg.requestId);
      entry.reject(new Error(msg.error || 'Embedding worker error'));
    }
  });

  workerInstance.addEventListener('error', (err) => {
    const message = err?.message || 'Embedding Web Worker crashed';
    for (const [reqId, entry] of pendingRequests.entries()) {
      pendingRequests.delete(reqId);
      entry.reject(new Error(message));
    }
    workerInstance = null;
  });

  return workerInstance;
}

async function runNodeTransformers(texts, { model, batchSize = 16, onModelProgress = () => {}, onBatchProgress = () => {} }) {
  const { pipeline } = await import('@huggingface/transformers');
  let extractor = nodePipelineCache.get(model);
  if (!extractor) {
    onModelProgress({ model, device: 'node', status: 'initiate', progress: 0 });
    extractor = await pipeline('feature-extraction', model, {
      progress_callback: (info) => {
        onModelProgress({
          model,
          device: 'node',
          status: info?.status || 'progress',
          progress: typeof info?.progress === 'number' ? Math.round(info.progress) : null,
          file: info?.file || '',
        });
      },
    });
    nodePipelineCache.set(model, extractor);
    onModelProgress({ model, device: 'node', status: 'ready', progress: 100 });
  }

  const embeddings = [];
  const step = Math.max(1, Math.min(32, batchSize));
  for (let i = 0; i < texts.length; i += step) {
    const slice = texts.slice(i, i + step);
    const out = await extractor(slice, { pooling: 'mean', normalize: true });
    for (const row of out.tolist()) {
      embeddings.push(Array.from(row, (v) => Math.round(Number(v) * 1e6) / 1e6));
    }
    onBatchProgress({ model, device: 'node', completed: Math.min(texts.length, i + slice.length), total: texts.length });
  }

  return {
    model,
    device: 'node',
    dimension: embeddings[0]?.length || EMBEDDING_DIMENSION,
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

  if (typeof Worker === 'undefined') {
    return runNodeTransformers(inputList, { model, batchSize, onModelProgress, onBatchProgress });
  }

  const worker = getBrowserWorker();
  const requestId = nextRequestId++;
  return new Promise((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject, onModelProgress, onBatchProgress });
    worker.postMessage({
      id: requestId,
      action: 'embed',
      model,
      texts: inputList,
      batchSize,
    });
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
    workerInstance.terminate();
    workerInstance = null;
  }
}
