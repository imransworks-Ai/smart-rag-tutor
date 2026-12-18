import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const CURRENT_KEY_VERSION = 1;
const HMAC_SIG_VERSION = 'v1';
const HKDF_SALT = Buffer.from('smart-rag-tutor:hkdf-salt:2026', 'utf8');
const MAX_ENCRYPTED_KEY_CHARS = 10000;
const ALLOWED_COUNTS = new Set([5, 10, 15, 20]);

export class QuizCryptoError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'QuizCryptoError';
    this.status = status;
    this.code = code;
  }
}

function resolveMasterSecret(keyVersion = CURRENT_KEY_VERSION) {
  const ver = Math.trunc(Number(keyVersion));
  if (!Number.isInteger(ver) || ver < 1 || ver > 100) {
    throw new QuizCryptoError(400, 'INVALID_KEY_VERSION', 'Unsupported quiz key version.');
  }

  // Dedicated secret preferred; falls back to server-side GEMINI_API_KEY via HKDF domain separation.
  // Supports versioned rotation via QUIZ_ENCRYPTION_SECRET_V<N> if configured in Secrets.
  const versionedEnv = process.env[`QUIZ_ENCRYPTION_SECRET_V${ver}`];
  const primaryEnv = ver === CURRENT_KEY_VERSION ? process.env.QUIZ_ENCRYPTION_SECRET : null;
  const fallbackEnv = process.env.GEMINI_API_KEY;

  const candidate = (versionedEnv || primaryEnv || fallbackEnv || '').trim();
  if (!candidate || candidate.length < 8) {
    throw new QuizCryptoError(
      503,
      'CRYPTO_NOT_CONFIGURED',
      'Server-side quiz encryption secret is not configured.'
    );
  }
  return { secret: candidate, keyVersion: ver };
}

function deriveAesKey(keyVersion = CURRENT_KEY_VERSION) {
  const { secret, keyVersion: ver } = resolveMasterSecret(keyVersion);
  const info = Buffer.from(`smart-rag-tutor:quiz-envelope:aes-256-gcm:v${ver}`, 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'utf8'), HKDF_SALT, info, 32));
}

function deriveHmacKey() {
  const { secret } = resolveMasterSecret(CURRENT_KEY_VERSION);
  const info = Buffer.from(`smart-rag-tutor:quiz-result:hmac-sha256:${HMAC_SIG_VERSION}`, 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'utf8'), HKDF_SALT, info, 32));
}

function assertValidEntityId(value, label) {
  const clean = String(value || '').trim();
  if (!clean || clean.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(clean)) {
    throw new QuizCryptoError(400, 'INVALID_ID', `${label} is missing or malformed.`);
  }
  return clean;
}

function buildEnvelopeAad(keyVersion, ownerUid, bookId, quizId) {
  return Buffer.from(`v${keyVersion}:${ownerUid}:${bookId}:${quizId}`, 'utf8');
}

function canonicalizeResultPayload({
  ownerUid,
  bookId,
  quizId,
  submittedAnswers,
  score,
  percentage,
  correctCount,
  incorrectCount,
}) {
  return JSON.stringify({
    v: HMAC_SIG_VERSION,
    ownerUid,
    bookId,
    quizId,
    submittedAnswers,
    score,
    percentage,
    correctCount,
    incorrectCount,
  });
}

export function normalizeSubmittedAnswers(submittedAnswers, expectedLength) {
  if (!Array.isArray(submittedAnswers) || submittedAnswers.length !== expectedLength) {
    throw new QuizCryptoError(
      400,
      'INVALID_SUBMITTED_ANSWERS',
      `submittedAnswers must contain exactly ${expectedLength} entries.`
    );
  }
  return submittedAnswers.map((entry, idx) => {
    if (entry === null || entry === undefined) return null;
    if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0 || entry > 3) {
      throw new QuizCryptoError(
        400,
        'INVALID_ANSWER_OPTION',
        `Answer at question ${idx + 1} must be null or an option index between 0 and 3.`
      );
    }
    return entry;
  });
}

export function encryptAnswerKeyEnvelope({
  ownerUid,
  bookId,
  quizId,
  topic = 'Chapter Review',
  questions = [],
  keyVersion = CURRENT_KEY_VERSION,
}) {
  const uid = assertValidEntityId(ownerUid, 'ownerUid');
  const bId = assertValidEntityId(bookId, 'bookId');
  const qId = assertValidEntityId(quizId, 'quizId');

  if (!Array.isArray(questions) || !ALLOWED_COUNTS.has(questions.length)) {
    throw new QuizCryptoError(
      400,
      'INVALID_QUESTION_SET',
      'Quiz must contain exactly 5, 10, 15, or 20 validated questions.'
    );
  }

  const compactQuestions = questions.map((q, idx) => {
    const cIdx = Math.trunc(Number(q?.correctIndex));
    if (!Number.isInteger(cIdx) || cIdx < 0 || cIdx > 3) {
      throw new QuizCryptoError(400, 'INVALID_CORRECT_INDEX', `Invalid correctIndex at question ${idx + 1}.`);
    }
    const opts = Array.isArray(q?.options) ? q.options.map((o) => String(o || '').trim().slice(0, 260)) : [];
    if (opts.length !== 4 || opts.some((o) => !o)) {
      throw new QuizCryptoError(400, 'INVALID_OPTIONS', `Question ${idx + 1} must have 4 valid options.`);
    }
    const chunkIds = Array.isArray(q?.sourceChunkIds)
      ? q.sourceChunkIds.map((cid) => String(cid || '').trim().slice(0, 128)).filter(Boolean).slice(0, 4)
      : [];

    return {
      id: String(q?.id || `q_${idx + 1}`).slice(0, 64),
      i: idx,
      q: String(q?.question || '').trim().slice(0, 500),
      o: opts,
      c: cIdx,
      e: String(q?.explanation || '').trim().slice(0, 280),
      ch: String(q?.sourceChapter || '').trim().slice(0, 160),
      h: String(q?.sourceHeading || '').trim().slice(0, 160),
      ps: Math.max(1, Math.trunc(Number(q?.pageStart) || 1)),
      pe: Math.max(1, Math.trunc(Number(q?.pageEnd) || 1)),
      cids: chunkIds,
    };
  });

  const payloadJson = JSON.stringify({
    v: keyVersion,
    ownerUid: uid,
    bookId: bId,
    quizId: qId,
    topic: String(topic || 'Chapter Review').trim().slice(0, 200),
    questions: compactQuestions,
  });

  const compressed = zlib.gzipSync(Buffer.from(payloadJson, 'utf8'), { level: 9 });
  const key = deriveAesKey(keyVersion);
  const iv = crypto.randomBytes(12);
  const aad = buildEnvelopeAad(keyVersion, uid, bId, qId);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const encryptedAnswerKey = encrypted.toString('base64');
  if (encryptedAnswerKey.length > MAX_ENCRYPTED_KEY_CHARS) {
    throw new QuizCryptoError(
      413,
      'ENVELOPE_TOO_LARGE',
      'Encrypted quiz envelope exceeds storage payload limits.'
    );
  }

  return {
    encryptedAnswerKey,
    initializationVector: iv.toString('base64'),
    authenticationTag: authTag.toString('base64'),
    keyVersion,
  };
}

export function decryptAndVerifyAnswerKeyEnvelope({ ownerUid, bookId, quizId, envelope }) {
  const uid = assertValidEntityId(ownerUid, 'ownerUid');
  const bId = assertValidEntityId(bookId, 'bookId');
  const qId = assertValidEntityId(quizId, 'quizId');

  if (!envelope || typeof envelope !== 'object') {
    throw new QuizCryptoError(400, 'MISSING_ENVELOPE', 'Encrypted quiz answer key envelope is required.');
  }

  const keyVersion = Math.trunc(Number(envelope.keyVersion));
  const encStr = typeof envelope.encryptedAnswerKey === 'string' ? envelope.encryptedAnswerKey.trim() : '';
  const ivStr = typeof envelope.initializationVector === 'string' ? envelope.initializationVector.trim() : '';
  const tagStr = typeof envelope.authenticationTag === 'string' ? envelope.authenticationTag.trim() : '';

  if (!encStr || !ivStr || !tagStr || encStr.length > MAX_ENCRYPTED_KEY_CHARS) {
    throw new QuizCryptoError(400, 'MALFORMED_ENVELOPE', 'Encrypted answer key fields are missing or malformed.');
  }

  let iv;
  let authTag;
  let ciphertext;
  try {
    iv = Buffer.from(ivStr, 'base64');
    authTag = Buffer.from(tagStr, 'base64');
    ciphertext = Buffer.from(encStr, 'base64');
  } catch {
    throw new QuizCryptoError(400, 'MALFORMED_ENVELOPE', 'Failed to decode encrypted envelope fields.');
  }

  if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
    throw new QuizCryptoError(400, 'MALFORMED_ENVELOPE', 'Invalid AES-256-GCM envelope parameters.');
  }

  const key = deriveAesKey(keyVersion);
  const aad = buildEnvelopeAad(keyVersion, uid, bId, qId);

  let plaintextBuf;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    plaintextBuf = zlib.gunzipSync(decrypted);
  } catch {
    throw new QuizCryptoError(
      403,
      'ENVELOPE_VERIFICATION_FAILED',
      'Quiz answer key failed cryptographic authentication or belongs to a different user, textbook, or quiz.'
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(plaintextBuf.toString('utf8'));
  } catch {
    throw new QuizCryptoError(403, 'ENVELOPE_VERIFICATION_FAILED', 'Corrupted answer key payload.');
  }

  if (
    parsed?.ownerUid !== uid ||
    parsed?.bookId !== bId ||
    parsed?.quizId !== qId ||
    parsed?.v !== keyVersion ||
    !Array.isArray(parsed?.questions) ||
    !ALLOWED_COUNTS.has(parsed.questions.length)
  ) {
    throw new QuizCryptoError(
      403,
      'ENVELOPE_BINDING_MISMATCH',
      'Decrypted answer key bindings do not match the authenticated student or quiz.'
    );
  }

  return parsed;
}

export function signResultPayload(resultFields) {
  const canonical = canonicalizeResultPayload(resultFields);
  const hmacKey = deriveHmacKey();
  const digest = crypto.createHmac('sha256', hmacKey).update(canonical, 'utf8').digest('base64url');
  return `${HMAC_SIG_VERSION}.${digest}`;
}

export function verifyResultSignature(resultFields, providedSignature) {
  if (typeof providedSignature !== 'string' || !providedSignature.startsWith(`${HMAC_SIG_VERSION}.`)) {
    return false;
  }
  const expected = signResultPayload(resultFields);
  const providedBuf = Buffer.from(providedSignature, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function computeScoreFromEnvelope(decryptedPayload, submittedAnswers) {
  const questions = decryptedPayload.questions;
  const normalizedAnswers = normalizeSubmittedAnswers(submittedAnswers, questions.length);

  let correctCount = 0;
  let incorrectCount = 0;
  const answerBreakdown = questions.map((q, idx) => {
    const selectedIndex = normalizedAnswers[idx];
    const isCorrect = selectedIndex !== null && selectedIndex === q.c;
    if (isCorrect) {
      correctCount += 1;
    } else {
      incorrectCount += 1;
    }
    return {
      index: idx,
      questionId: q.id,
      question: q.q,
      options: q.o,
      selectedIndex,
      correctIndex: q.c,
      isCorrect,
      explanation: q.e,
      sourceChapter: q.ch,
      sourceHeading: q.h,
      pageStart: q.ps,
      pageEnd: Math.max(q.ps, q.pe),
      sourceChunkIds: Array.isArray(q.cids) ? q.cids : [],
    };
  });

  const totalQuestions = questions.length;
  const score = correctCount;
  const percentage = Math.round((correctCount / totalQuestions) * 100);

  return {
    normalizedAnswers,
    totalQuestions,
    score,
    percentage,
    correctCount,
    incorrectCount,
    answerBreakdown,
  };
}

export function scoreQuizSubmission({
  ownerUid,
  bookId,
  quizId,
  submittedAnswers,
  envelope,
  publicQuestions = null,
}) {
  const uid = assertValidEntityId(ownerUid, 'ownerUid');
  const bId = assertValidEntityId(bookId, 'bookId');
  const qId = assertValidEntityId(quizId, 'quizId');

  const decrypted = decryptAndVerifyAnswerKeyEnvelope({
    ownerUid: uid,
    bookId: bId,
    quizId: qId,
    envelope,
  });

  if (publicQuestions !== null && publicQuestions !== undefined) {
    if (!Array.isArray(publicQuestions) || publicQuestions.length !== decrypted.questions.length) {
      throw new QuizCryptoError(
        400,
        'QUESTION_SET_MISMATCH',
        'Quiz question count does not match the encrypted answer key.'
      );
    }
    for (let i = 0; i < decrypted.questions.length; i += 1) {
      const pub = publicQuestions[i];
      const enc = decrypted.questions[i];
      if (String(pub?.question || '').trim() !== enc.q) {
        throw new QuizCryptoError(
          403,
          'QUESTION_TAMPERED',
          'Public quiz questions do not match the signed quiz definition.'
        );
      }
    }
  }

  const scored = computeScoreFromEnvelope(decrypted, submittedAnswers);
  const resultSignature = signResultPayload({
    ownerUid: uid,
    bookId: bId,
    quizId: qId,
    submittedAnswers: scored.normalizedAnswers,
    score: scored.score,
    percentage: scored.percentage,
    correctCount: scored.correctCount,
    incorrectCount: scored.incorrectCount,
  });

  return {
    quizId: qId,
    bookId: bId,
    topic: decrypted.topic,
    totalQuestions: scored.totalQuestions,
    submittedAnswers: scored.normalizedAnswers,
    score: scored.score,
    percentage: scored.percentage,
    correctCount: scored.correctCount,
    incorrectCount: scored.incorrectCount,
    resultSignature,
    answerBreakdown: scored.answerBreakdown,
  };
}

export function verifySignedQuizResult({
  ownerUid,
  bookId,
  quizId,
  resultDoc,
  envelope,
}) {
  const uid = assertValidEntityId(ownerUid, 'ownerUid');
  const bId = assertValidEntityId(bookId, 'bookId');
  const qId = assertValidEntityId(quizId, 'quizId');

  if (!resultDoc || typeof resultDoc !== 'object') {
    throw new QuizCryptoError(400, 'MISSING_RESULT', 'Saved quiz result document is required.');
  }
  if (resultDoc.ownerUid && resultDoc.ownerUid !== uid) {
    throw new QuizCryptoError(403, 'FORBIDDEN_RESULT', 'Quiz result belongs to a different student.');
  }
  if (resultDoc.quizId !== qId) {
    throw new QuizCryptoError(403, 'RESULT_QUIZ_MISMATCH', 'Saved quiz result does not match this quiz.');
  }

  const decrypted = decryptAndVerifyAnswerKeyEnvelope({
    ownerUid: uid,
    bookId: bId,
    quizId: qId,
    envelope,
  });

  const recomputed = computeScoreFromEnvelope(decrypted, resultDoc.submittedAnswers);

  const rawScore = Math.trunc(Number(resultDoc.score));
  const rawPct = Math.trunc(Number(resultDoc.percentage));
  const rawCorrect = Math.trunc(Number(resultDoc.correctCount));
  const rawIncorrect = Math.trunc(Number(resultDoc.incorrectCount));

  const sigValid = verifyResultSignature(
    {
      ownerUid: uid,
      bookId: bId,
      quizId: qId,
      submittedAnswers: recomputed.normalizedAnswers,
      score: rawScore,
      percentage: rawPct,
      correctCount: rawCorrect,
      incorrectCount: rawIncorrect,
    },
    resultDoc.resultSignature
  );

  if (!sigValid) {
    throw new QuizCryptoError(
      403,
      'RESULT_TAMPERED',
      'Quiz result signature verification failed. The saved score or responses appear modified.'
    );
  }

  if (
    rawScore !== recomputed.score ||
    rawPct !== recomputed.percentage ||
    rawCorrect !== recomputed.correctCount ||
    rawIncorrect !== recomputed.incorrectCount
  ) {
    throw new QuizCryptoError(
      403,
      'RESULT_TAMPERED',
      'Saved quiz score does not match authoritative answer key evaluation.'
    );
  }

  return {
    verified: true,
    quizId: qId,
    bookId: bId,
    topic: decrypted.topic,
    totalQuestions: recomputed.totalQuestions,
    submittedAnswers: recomputed.normalizedAnswers,
    score: recomputed.score,
    percentage: recomputed.percentage,
    correctCount: recomputed.correctCount,
    incorrectCount: recomputed.incorrectCount,
    answerBreakdown: recomputed.answerBreakdown,
  };
}
