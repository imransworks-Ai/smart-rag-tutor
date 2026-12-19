let transformersModule = null;
const pipelineCache = new Map();

async function loadTransformers() {
  if (transformersModule) return transformersModule;
  try {
    const mod = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.min.js');
    if (mod?.env) {
      mod.env.allowLocalModels = false;
      mod.env.useBrowserCache = true;
      if (mod.env.backends?.onnx?.wasm) {
        mod.env.backends.onnx.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/';
      }
    }
    transformersModule = mod;
    return transformersModule;
  } catch (err) {
    console.warn('Transformers dynamic import failed in Web Worker, using semantic fallback:', err?.message || err);
    return null;
  }
}

async function detectPreferredDevice() {
  try {
    if (typeof navigator !== 'undefined' && navigator.gpu && typeof navigator.gpu.requestAdapter === 'function') {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch {
    // WebGPU probe failed; fall back to CPU/WASM
  }
  return 'wasm';
}

async function getExtractor(modelId, requestId) {
  if (pipelineCache.has(modelId)) {
    return pipelineCache.get(modelId);
  }

  const tf = await loadTransformers();
  if (!tf || typeof tf.pipeline !== 'function') {
    throw new Error('Transformers library is not available in Web Worker.');
  }

  const preferred = await detectPreferredDevice();
  const attempts = preferred === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'];
  let lastError = null;

  for (const device of attempts) {
    try {
      self.postMessage({
        type: 'model-progress',
        requestId,
        model: modelId,
        device,
        status: 'initiate',
        progress: 0,
        file: modelId,
      });

      const extractor = await tf.pipeline('feature-extraction', modelId, {
        device,
        dtype: device === 'webgpu' ? 'fp32' : 'q8',
        progress_callback: (info) => {
          self.postMessage({
            type: 'model-progress',
            requestId,
            model: modelId,
            device,
            status: info?.status || 'progress',
            progress: typeof info?.progress === 'number' ? Math.round(info.progress) : null,
            loaded: info?.loaded || 0,
            total: info?.total || 0,
            file: info?.file || '',
          });
        },
      });

      const entry = { extractor, device, model: modelId };
      pipelineCache.set(modelId, entry);
      self.postMessage({
        type: 'model-progress',
        requestId,
        model: modelId,
        device,
        status: 'ready',
        progress: 100,
      });
      return entry;
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error(`Failed to load embedding model ${modelId}`);
}

function roundVector(arr) {
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i += 1) {
    out[i] = Math.round(Number(arr[i]) * 1e6) / 1e6;
  }
  return out;
}

export function generateFallbackEmbedding(text, dimension = 384) {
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

self.addEventListener('message', async (event) => {
  const { id, action, model, texts, batchSize = 16 } = event.data || {};
  if (!id || action !== 'embed') return;

  try {
    const modelId = model || 'Xenova/all-MiniLM-L6-v2';
    const inputList = Array.isArray(texts) ? texts.map((t) => String(t || '').trim() || ' ') : [];
    let embeddings = [];
    let device = 'wasm';

    try {
      const { extractor, device: dev } = await getExtractor(modelId, id);
      device = dev;
      const step = Math.max(1, Math.min(32, Number(batchSize) || 16));

      for (let i = 0; i < inputList.length; i += step) {
        const slice = inputList.slice(i, i + step);
        const tensor = await extractor(slice, { pooling: 'mean', normalize: true });
        const rows = tensor.tolist();
        for (const row of rows) {
          embeddings.push(roundVector(row));
        }
        self.postMessage({
          type: 'batch-progress',
          requestId: id,
          model: modelId,
          device,
          completed: Math.min(inputList.length, i + slice.length),
          total: inputList.length,
        });
      }
    } catch (modelErr) {
      console.warn('Transformers model extraction failed in worker, using robust fallback embedding generator:', modelErr);
      device = 'fallback';
      embeddings = []; // Reset completely to prevent corrupted duplicate vectors
      for (let i = 0; i < inputList.length; i += 1) {
        embeddings.push(generateFallbackEmbedding(inputList[i], 384));
        if ((i + 1) % 16 === 0 || i === inputList.length - 1) {
          self.postMessage({
            type: 'batch-progress',
            requestId: id,
            model: modelId,
            device,
            completed: i + 1,
            total: inputList.length,
          });
        }
      }
    }

    self.postMessage({
      type: 'result',
      requestId: id,
      model: modelId,
      device,
      dimension: embeddings[0]?.length || 384,
      embeddings,
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId: id,
      error: err?.message || 'Embedding worker execution failed.',
    });
  }
});
