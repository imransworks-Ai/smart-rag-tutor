import { authorizedFetch } from '/js/firebase-app.js';

async function postAi(endpoint, payload) {
  const res = await authorizedFetch(endpoint, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `AI request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.code || 'AI_REQUEST_FAILED';
    err.details = data?.details || null;
    throw err;
  }
  return data;
}

export async function getAiStatus() {
  const res = await authorizedFetch('/api/ai/status', { method: 'GET' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to inspect AI status (${res.status})`);
  }
  return data;
}

export async function validateFreeAiModel(forceRefresh = false) {
  return postAi('/api/ai/models/validate', { forceRefresh });
}

export async function requestAiText(params) {
  return postAi('/api/ai/text', params);
}

export async function requestAiStructured(params) {
  return postAi('/api/ai/structured', params);
}

export async function requestTextbookAnswer(params) {
  return postAi('/api/ai/tutor/answer', params);
}

export async function requestQuizQuestions(params) {
  return postAi('/api/ai/quiz/generate', params);
}

export async function submitQuizAttempt(params) {
  return postAi('/api/quiz/submit', params);
}

export async function verifySavedQuizResult(params) {
  return postAi('/api/quiz/verify-result', params);
}

export async function requestDocumentOcr(params) {
  return postAi('/api/ai/ocr', params);
}

