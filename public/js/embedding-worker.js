import { pipeline, env } from '/vendor/transformers/transformers.web.min.js';

env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.wasmPaths = '/vendor/ort/';
}

const pipelineCache = new Map();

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

      const extractor = await pipeline('feature-extraction', modelId, {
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

self.addEventListener('message', async (event) => {
  const { id, action, model, texts, batchSize = 16 } = event.data || {};
  if (!id || action !== 'embed') return;

  try {
    const modelId = model || 'Xenova/all-MiniLM-L6-v2';
    const inputList = Array.isArray(texts) ? texts.map((t) => String(t || '').trim() || ' ') : [];
    const { extractor, device } = await getExtractor(modelId, id);

    const embeddings = [];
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
