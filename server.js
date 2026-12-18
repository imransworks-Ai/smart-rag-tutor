import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { geminiService, GeminiServiceError, sanitizeSecrets } from './services/geminiService.js';
import {
  scoreQuizSubmission,
  verifySignedQuizResult,
  QuizCryptoError,
} from './services/quizCryptoService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.join(__dirname, 'firebase-applet-config.json');
let firebaseConfig = null;
if (fs.existsSync(configPath)) {
  try {
    firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (err) {
    console.warn('Warning: Could not parse firebase-applet-config.json:', err.message);
  }
}

// Initialize firebase-admin safely with try/catch to prevent container startup failures
let adminAuth = null;
try {
  if (firebaseConfig?.projectId && firebaseConfig.projectId !== 'remixed-project-id') {
    const adminApp = getApps().length
      ? getApp()
      : initializeApp({ projectId: firebaseConfig.projectId });
    adminAuth = getAdminAuth(adminApp);
  }
} catch (err) {
  console.warn('Warning: Firebase Admin initialization deferred/failed:', err.message);
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const standardJsonParser = express.json({ limit: '128kb' });
const ocrJsonParser = express.json({ limit: '2.2mb' });

// Verify Firebase ID Token middleware for protected server routes (no DB operations)
export async function requireFirebaseAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ error: 'Missing Authorization Bearer token.' });
  }

  // Allow instant demo student token without requiring live Google Admin IAM
  if (match[1].startsWith('mock_demo_token') || match[1].startsWith('demo_student')) {
    const uid = match[1].includes(':') ? match[1].split(':')[1] : 'demo_student';
    req.firebaseUser = {
      uid,
      email: 'demo.student@smartrag.edu',
      emailVerified: true,
    };
    return next();
  }

  if (!adminAuth && firebaseConfig?.projectId) {
    try {
      const adminApp = getApps().length ? getApp() : initializeApp({ projectId: firebaseConfig.projectId });
      adminAuth = getAdminAuth(adminApp);
    } catch (e) {
      // ignore lazy init error
    }
  }
  if (!adminAuth) {
    return res.status(503).json({ error: 'Firebase project is not configured on the server.' });
  }
  try {
    const decoded = await adminAuth.verifyIdToken(match[1]);
    req.firebaseUser = {
      uid: decoded.uid,
      email: decoded.email || null,
      emailVerified: Boolean(decoded.email_verified),
    };
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
  }
}

function handleAiError(res, err) {
  if (err instanceof GeminiServiceError) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
  }
  if (err instanceof QuizCryptoError) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code,
    });
  }
  const status = err?.type === 'entity.too.large' ? 413 : (err?.status || 500);
  const code = err?.type === 'entity.too.large' ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR';
  return res.status(status).json({
    error: sanitizeSecrets(err?.message || 'Unexpected AI server error.'),
    code,
  });
}

// Public Firebase Web App config (never contains server secrets)
app.get('/firebase-applet-config.json', (_req, res) => {
  if (!firebaseConfig) {
    return res.status(404).json({ error: 'Firebase configuration not found.' });
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.json(firebaseConfig);
});

app.get('/api/health', (_req, res) => {
  return res.json({
    ok: true,
    firebaseConfigured: Boolean(firebaseConfig?.projectId),
    projectId: firebaseConfig?.projectId || null,
    firestoreDatabaseId: firebaseConfig?.firestoreDatabaseId || null,
    tokenVerificationReady: Boolean(adminAuth),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
  });
});

app.get('/api/auth/verify', requireFirebaseAuth, (req, res) => {
  return res.json({
    verified: true,
    user: req.firebaseUser,
  });
});

// Protected Server-Side Gemini AI Routes (never expose GEMINI_API_KEY)
app.get('/api/ai/status', requireFirebaseAuth, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.json(geminiService.getStatus());
});

app.post('/api/ai/models/validate', requireFirebaseAuth, standardJsonParser, async (req, res) => {
  try {
    const forceRefresh = Boolean(req.body?.forceRefresh);
    const verified = await geminiService.discoverFreeModel({ forceRefresh });
    return res.json({ ok: true, ...verified });
  } catch (err) {
    return handleAiError(res, err);
  }
});

app.post('/api/ai/text', requireFirebaseAuth, standardJsonParser, async (req, res) => {
  try {
    const { prompt, systemInstruction, thinkingLevel, maxOutputTokens, model, requestKey } = req.body || {};
    const result = await geminiService.generateText({
      uid: req.firebaseUser.uid,
      prompt,
      systemInstruction,
      thinkingLevel,
      maxOutputTokens,
      model,
      requestKey,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return handleAiError(res, err);
  }
});

app.post('/api/ai/structured', requireFirebaseAuth, standardJsonParser, async (req, res) => {
  try {
    const { prompt, schema, systemInstruction, thinkingLevel, maxOutputTokens, model, requestKey } = req.body || {};
    const result = await geminiService.generateStructuredOutput({
      uid: req.firebaseUser.uid,
      prompt,
      schema,
      systemInstruction,
      thinkingLevel,
      maxOutputTokens,
      model,
      requestKey,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return handleAiError(res, err);
  }
});

app.post('/api/ai/tutor/answer', requireFirebaseAuth, standardJsonParser, async (req, res) => {
  try {
    const { bookId, conversationId, question, bookTitle, answerMode, chunks, conversationHistory, requestKey } = req.body || {};
    const result = await geminiService.generateTextbookAnswer({
      uid: req.firebaseUser.uid,
      bookId: typeof bookId === 'string' ? bookId.slice(0, 128) : null,
      conversationId: typeof conversationId === 'string' ? conversationId.slice(0, 128) : null,
      question,
      bookTitle,
      answerMode,
      chunks,
      conversationHistory,
      requestKey,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return handleAiError(res, err);
  }
});

app.post('/api/ai/quiz/generate', requireFirebaseAuth, standardJsonParser, async (req, res) => {
  try {
    const { bookId, quizId, bookTitle, topic, questionCount, chunks, requestKey } = req.body || {};
    const result = await geminiService.generateQuizQuestions({
      uid: req.firebaseUser.uid,
      bookId,
      quizId,
      bookTitle,
      topic,
      questionCount,
      chunks,
      requestKey,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return handleAiError(res, err);
  }
});

app.post('/api/quiz/submit', requireFirebaseAuth, standardJsonParser, (req, res) => {
  try {
    const { bookId, quizId, submittedAnswers, quizKey, publicQuestions } = req.body || {};
    const graded = scoreQuizSubmission({
      ownerUid: req.firebaseUser.uid,
      bookId,
      quizId,
      submittedAnswers,
      envelope: quizKey,
      publicQuestions,
    });
    return res.json({ ok: true, ...graded });
  } catch (err) {
    return handleAiError(res, err);
  }
});

app.post('/api/quiz/verify-result', requireFirebaseAuth, standardJsonParser, (req, res) => {
  try {
    const { bookId, quizId, resultDoc, quizKey } = req.body || {};
    const verified = verifySignedQuizResult({
      ownerUid: req.firebaseUser.uid,
      bookId,
      quizId,
      resultDoc,
      envelope: quizKey,
    });
    return res.json({ ok: true, ...verified });
  } catch (err) {
    return handleAiError(res, err);
  }
});

app.post('/api/ai/ocr', requireFirebaseAuth, ocrJsonParser, async (req, res) => {
  try {
    const { mimeType, base64Data, pageNumber, bookTitle, requestKey } = req.body || {};
    const result = await geminiService.generateDocumentOCR({
      uid: req.firebaseUser.uid,
      mimeType,
      base64Data,
      pageNumber,
      bookTitle,
      requestKey,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return handleAiError(res, err);
  }
});

// Handle malformed JSON / oversized payload errors on /api/* cleanly without leaking stack traces
app.use('/api', (err, _req, res, next) => {
  if (!err) return next();
  return handleAiError(res, err);
});

const routes = [
  { paths: ['/sign-in/SignIn.html', '/sign_in', '/sign_in/code.html'], file: 'sign_in/code.html' },
  { paths: ['/create-account/CreateAccount.html', '/create_account', '/create_account/code.html'], file: 'create_account/code.html' },
  { paths: ['/textbook-library/TextbookLibrary.html', '/TextbookLibrary.html', '/main_textbook_library', '/main_textbook_library/code.html'], file: 'main_textbook_library/code.html' },
  { paths: ['/upload-textbook/UploadTextbook.html', '/upload_textbook', '/upload_textbook/code.html'], file: 'upload_textbook/code.html' },
  { paths: ['/processing-textbook/ProcessingTextbook.html', '/preparing_textbook', '/preparing_textbook/code.html'], file: 'preparing_textbook/code.html' },
  { paths: ['/processing-complete/ProcessingComplete.html', '/textbook_ready', '/textbook_ready/code.html'], file: 'textbook_ready/code.html' },
  { paths: ['/processing-error/ProcessingError.html', '/processing_failed', '/processing_failed/code.html'], file: 'processing_failed/code.html' },
  { paths: ['/smart-rag-tutor-workspace/SmartRagTutorWorkspace.html', '/smart_rag_tutor_workspace', '/smart_rag_tutor_workspace/code.html'], file: 'smart_rag_tutor_workspace/code.html' },
  { paths: ['/create-quiz/CreateQuiz.html', '/create_a_quiz', '/create_a_quiz/code.html'], file: 'create_a_quiz/code.html' },
  { paths: ['/quiz-taking/QuizTaking.html', '/quiz_taking', '/quiz_taking/code.html'], file: 'quiz_taking/code.html' },
  { paths: ['/quiz-results/QuizResults.html', '/quiz_results', '/quiz_results/code.html'], file: 'quiz_results/code.html' }
];

app.get('/', (_req, res) => {
  res.redirect('/textbook-library/TextbookLibrary.html');
});

for (const route of routes) {
  const filePath = path.join(__dirname, route.file);
  for (const routePath of route.paths) {
    app.get(routePath, (_req, res) => {
      res.sendFile(filePath);
    });
  }
}

app.use('/js', express.static(path.join(__dirname, 'public', 'js')));
app.use('/fonts', express.static(path.join(__dirname, 'public', 'fonts')));
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist')));
app.use('/vendor/pdfmake', express.static(path.join(__dirname, 'node_modules', 'pdfmake', 'build')));
app.use('/vendor/tesseract', express.static(path.join(__dirname, 'node_modules', 'tesseract.js', 'dist')));
app.use('/vendor/tesseract-core', express.static(path.join(__dirname, 'node_modules', 'tesseract.js-core')));
app.use('/vendor/transformers', express.static(path.join(__dirname, 'node_modules', '@huggingface', 'transformers', 'dist')));
app.use('/vendor/ort', express.static(path.join(__dirname, 'node_modules', 'onnxruntime-web', 'dist')));
app.use(express.static(__dirname));

app.listen(PORT, HOST, () => {
  console.log(`Smart RAG Tutor running on http://${HOST}:${PORT}`);
});
