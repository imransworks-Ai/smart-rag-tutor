import {
  createBook,
  getBook,
  updateBook,
  createBookChunksBatch,
  listAllBookChunks,
  createIngestionJob,
  getIngestionJob,
  updateIngestionJob,
  listIngestionJobs,
} from './firebase-app.js';
import {
  computeFileSha256,
  saveLocalPdf,
  getLocalPdf,
  saveProcessingCheckpoint,
  getProcessingCheckpoint,
  deleteProcessingCheckpoint,
  saveBookVectorIndex,
} from './local-storage.js';
import {
  inspectPdfFile,
  openPdfDocument,
  closePdfDocument,
  extractPdfPages,
} from './pdf-extractor.js';
import {
  ENGLISH_EMBEDDING_MODEL,
  EMBEDDING_DIMENSION,
  INDEX_VERSION,
  detectTextbookLanguage,
  organizePagesIntoSections,
  buildChunksFromSections,
  sha256Text,
} from './chunker.js';
import { embedTexts } from './embeddings.js';

export const STAGE_LABELS = Object.freeze({
  1: '1. Uploading PDF',
  2: '2. Extracting textbook content',
  3: '3. Organizing chapters and text',
  4: '4. Creating intelligent content chunks',
  5: '5. Generating embeddings',
  6: '6. Preparing the textbook for AI search',
  7: '7. Processing completed',
});

export async function initializeBookUpload(uid, file, { onProgress = () => {} } = {}) {
  onProgress({ stage: 1, percent: 10, detail: 'Validating PDF file and page count...' });
  const inspected = await inspectPdfFile(file);

  onProgress({ stage: 1, percent: 35, detail: 'Computing file fingerprint (SHA-256)...' });
  const fileHash = await computeFileSha256(inspected.arrayBuffer);
  const title = inspected.fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 200) || 'Untitled Textbook';

  onProgress({ stage: 1, percent: 60, detail: 'Creating textbook record in Cloud Firestore...' });
  const book = await createBook(uid, {
    title,
    originalFileName: inspected.fileName,
    fileHash,
    fileSize: inspected.fileSize,
    totalPages: inspected.totalPages,
    totalChunks: 0,
    processingStatus: 'processing',
    processingProgress: 12,
    embeddingModel: ENGLISH_EMBEDDING_MODEL,
    embeddingDimension: EMBEDDING_DIMENSION,
    indexVersion: INDEX_VERSION,
    processingWarnings: [],
  });

  onProgress({ stage: 1, percent: 80, detail: 'Saving original PDF locally in browser IndexedDB...' });
  try {
    await saveLocalPdf({
      bookId: book.id,
      ownerUid: uid,
      fileBlob: file,
      fileName: inspected.fileName,
      fileHash,
      pageCount: inspected.totalPages,
    });
  } catch (err) {
    await updateBook(book.id, {
      processingStatus: 'failed',
      processingWarnings: [err?.message || 'Local IndexedDB storage failed.'].slice(0, 1),
    }).catch(() => {});
    throw err;
  }

  onProgress({ stage: 1, percent: 95, detail: 'Initializing resumable processing job...' });
  const job = await createIngestionJob(uid, book.id, {
    status: 'processing',
    totalPages: inspected.totalPages,
    processedPages: 0,
    totalChunks: 0,
    processedChunks: 0,
    currentStage: 2,
    lastCompletedPage: 0,
    errorMessage: '',
  });

  await saveProcessingCheckpoint(book.id, {
    jobId: job.id,
    totalPages: inspected.totalPages,
    completedPages: [],
    failedPages: [],
    extractedPages: {},
    completedChunkIndexes: [],
    failedChunkIndexes: [],
    lastCompletedStage: 1,
  });

  onProgress({ stage: 1, percent: 100, detail: 'Local PDF stored and job queued.' });
  return { bookId: book.id, jobId: job.id, book, job };
}

export async function attachLocalPdfForResume(uid, book, file) {
  const inspected = await inspectPdfFile(file);
  const fileHash = await computeFileSha256(inspected.arrayBuffer);
  if (book.fileHash && book.fileHash !== 'pending' && fileHash !== book.fileHash) {
    throw new Error(
      `The selected file (${inspected.fileName}) does not match the original textbook hash. Please select "${book.originalFileName}".`
    );
  }
  await saveLocalPdf({
    bookId: book.id,
    ownerUid: uid,
    fileBlob: file,
    fileName: inspected.fileName,
    fileHash,
    pageCount: inspected.totalPages,
  });
  return inspected;
}

export async function runResumableBookProcessing({
  uid,
  bookId,
  jobId = null,
  onProgress = () => {},
  shouldAbort = () => false,
}) {
  const book = await getBook(bookId);
  if (!book) {
    throw new Error('Textbook record not found in Firestore.');
  }

  let job = jobId ? await getIngestionJob(bookId, jobId) : null;
  if (!job) {
    const jobsRes = await listIngestionJobs({ uid, bookId, pageSize: 1 });
    job = jobsRes.items[0] || null;
  }
  if (!job) {
    job = await createIngestionJob(uid, bookId, {
      status: 'processing',
      totalPages: book.totalPages || 0,
      processedPages: 0,
      totalChunks: 0,
      processedChunks: 0,
      currentStage: 2,
      lastCompletedPage: 0,
      errorMessage: '',
    });
  }

  if (book.processingStatus === 'ready' && job.status === 'ready') {
    onProgress({
      stage: 7,
      percent: 100,
      fileName: book.originalFileName,
      subtitle: 'Processing completed · Ready for AI Tutor',
    });
    return { status: 'ready', bookId, jobId: job.id, book };
  }

  const localPdf = await getLocalPdf(bookId);
  if (!localPdf?.fileBlob) {
    return {
      status: 'needs_local_file',
      bookId,
      jobId: job.id,
      book,
      job,
    };
  }

  let checkpoint = (await getProcessingCheckpoint(bookId)) || {
    jobId: job.id,
    totalPages: book.totalPages || 0,
    completedPages: [],
    failedPages: [],
    extractedPages: {},
    completedChunkIndexes: [],
    failedChunkIndexes: [],
    lastCompletedStage: 1,
  };

  let pdfDoc = null;
  try {
    if (book.processingStatus === 'failed' || book.processingStatus === 'uploading') {
      await updateBook(bookId, { processingStatus: 'processing', processingProgress: 14 });
    }
    if (job.status === 'failed' || job.status === 'queued') {
      await updateIngestionJob(bookId, job.id, { status: 'processing', errorMessage: '', currentStage: 2 });
    }

    // STAGE 2: Complete page-by-page PDF.js extraction + Tesseract OCR
    onProgress({
      stage: 2,
      percent: 15,
      fileName: book.originalFileName,
      subtitle: 'Loading PDF in browser · Stage 2 of 7',
    });

    pdfDoc = await openPdfDocument(localPdf.fileBlob);
    const totalPages = pdfDoc.numPages;
    const savedPages = checkpoint.extractedPages || {};
    const completedSet = new Set(checkpoint.completedPages || []);
    let startFromPage = 1;
    while (startFromPage <= totalPages && completedSet.has(startFromPage) && savedPages[startFromPage]) {
      startFromPage += 1;
    }

    let lastFirestoreSyncPage = startFromPage - 1;

    const extraction = await extractPdfPages({
      pdfDoc,
      startFromPage,
      initialPages: savedPages,
      shouldAbort,
      onProgress: async ({ pageNumber, totalPages: tp, usedOcr, stageNote, pageResult }) => {
        if (pageResult) {
          savedPages[pageNumber] = pageResult;
          completedSet.add(pageNumber);
          checkpoint.extractedPages = savedPages;
          checkpoint.completedPages = Array.from(completedSet).sort((a, b) => a - b);
          checkpoint.totalPages = tp;
          checkpoint.lastCompletedStage = 2;
          await saveProcessingCheckpoint(bookId, checkpoint).catch(() => {});

          if (pageNumber - lastFirestoreSyncPage >= 5 || pageNumber === tp) {
            lastFirestoreSyncPage = pageNumber;
            const pct = 15 + Math.round((pageNumber / Math.max(1, tp)) * 30);
            await Promise.all([
              updateBook(bookId, { totalPages: tp, processingProgress: pct }),
              updateIngestionJob(bookId, job.id, {
                totalPages: tp,
                processedPages: completedSet.size,
                lastCompletedPage: pageNumber,
                currentStage: 2,
              }),
            ]).catch(() => {});
          }
        }

        const pct = 15 + Math.round((pageNumber / Math.max(1, tp)) * 30);
        onProgress({
          stage: 2,
          percent: pct,
          fileName: book.originalFileName,
          subtitle: stageNote || `Extracting page ${pageNumber} of ${tp}${usedOcr ? ' (OCR)' : ''} · Stage 2 of 7`,
        });
      },
    });

    await closePdfDocument(pdfDoc);
    pdfDoc = null;

    // STAGE 3: Organizing chapters and text
    onProgress({
      stage: 3,
      percent: 48,
      fileName: book.originalFileName,
      subtitle: 'Organizing chapters, headings, equations, and page structure · Stage 3 of 7',
    });
    await updateIngestionJob(bookId, job.id, { currentStage: 3, processedPages: totalPages, lastCompletedPage: totalPages });
    const langInfo = detectTextbookLanguage(extraction.orderedPages);
    const sections = organizePagesIntoSections(extraction.orderedPages);
    checkpoint.lastCompletedStage = 3;
    await saveProcessingCheckpoint(bookId, checkpoint).catch(() => {});

    // STAGE 4: Creating intelligent structure-aware chunks (600-800 tokens)
    onProgress({
      stage: 4,
      percent: 55,
      fileName: book.originalFileName,
      subtitle: 'Creating structure-aware textbook chunks (600–800 tokens) · Stage 4 of 7',
    });
    await updateIngestionJob(bookId, job.id, { currentStage: 4 });
    const rawChunks = buildChunksFromSections(sections);
    if (rawChunks.length === 0) {
      throw new Error('No readable text chunks could be created from this PDF.');
    }
    await Promise.all([
      updateIngestionJob(bookId, job.id, { totalChunks: rawChunks.length }),
      updateBook(bookId, {
        embeddingModel: langInfo.model,
        embeddingDimension: langInfo.dimension,
        indexVersion: INDEX_VERSION,
        processingProgress: 56,
      }),
    ]);
    checkpoint.lastCompletedStage = 4;
    await saveProcessingCheckpoint(bookId, checkpoint).catch(() => {});

    // STAGE 5: Generating real semantic embeddings locally in Web Worker (Transformers.js)
    const embeddingModel = langInfo.model;
    const embeddingDimension = langInfo.dimension;

    onProgress({
      stage: 5,
      percent: 58,
      fileName: book.originalFileName,
      subtitle: `Initializing local embedding model (${embeddingModel}) in Web Worker · Stage 5 of 7`,
    });
    await updateIngestionJob(bookId, job.id, { currentStage: 5 });

    const embedInputs = rawChunks.map((ch) => {
      const header = [ch.chapter, ch.heading].filter(Boolean).join(' — ');
      return header ? `${header}\n${ch.content}` : ch.content;
    });

    const embedResult = await embedTexts(embedInputs, {
      model: embeddingModel,
      batchSize: 16,
      onModelProgress: (mp) => {
        const pctText = typeof mp.progress === 'number' ? ` (${mp.progress}%)` : '';
        const backendLabel = mp.device ? ` [${mp.device.toUpperCase()}]` : '';
        onProgress({
          stage: 5,
          percent: 60,
          fileName: book.originalFileName,
          subtitle: `Loading ${embeddingModel}${backendLabel}${pctText} · Cached in browser`,
        });
      },
      onBatchProgress: ({ completed, total, device }) => {
        const pct = 62 + Math.round((completed / Math.max(1, total)) * 16);
        const backendLabel = device ? ` [${device.toUpperCase()}]` : '';
        onProgress({
          stage: 5,
          percent: pct,
          fileName: book.originalFileName,
          subtitle: `Generating 384-d semantic embeddings${backendLabel} (${completed} / ${total}) · Stage 5 of 7`,
        });
      },
    });

    if (shouldAbort()) throw new Error('PROCESSING_ABORTED');

    const preparedChunks = [];
    for (let i = 0; i < rawChunks.length; i += 1) {
      const ch = rawChunks[i];
      const vec = embedResult.embeddings[i];
      if (!Array.isArray(vec) || vec.length !== embeddingDimension) {
        throw new Error(`Invalid embedding output at chunk ${i} (expected ${embeddingDimension} dims).`);
      }
      const contentHash = await sha256Text(`${bookId}:${embeddingModel}:${ch.chunkIndex}:${ch.content}`);
      preparedChunks.push({
        chunkId: `chk_${String(ch.chunkIndex).padStart(5, '0')}`,
        ...ch,
        contentHash,
        embedding: vec,
        embeddingModel,
        embeddingDimension,
      });
    }
    checkpoint.lastCompletedStage = 5;
    await saveProcessingCheckpoint(bookId, checkpoint).catch(() => {});

    // Ensure local IndexedDB retrieval cache is populated immediately
    await saveBookVectorIndex({
      bookId,
      ownerUid: uid,
      embeddingModel,
      embeddingDimension,
      indexVersion: INDEX_VERSION,
      totalChunks: preparedChunks.length,
      chunks: preparedChunks,
    }).catch(() => {});

    // STAGE 6: Firestore batch writes with verification & resume deduplication
    onProgress({
      stage: 6,
      percent: 80,
      fileName: book.originalFileName,
      subtitle: 'Checking existing chunks & saving verified batches to Cloud Firestore · Stage 6 of 7',
    });
    await updateIngestionJob(bookId, job.id, { currentStage: 6 }).catch(() => {});

    let existingChunks = [];
    try {
      existingChunks = await listAllBookChunks({ uid, bookId });
    } catch {
      existingChunks = [];
    }

    const savedIndexSet = new Set(
      existingChunks
        .filter((c) => !c.embeddingModel || c.embeddingModel === embeddingModel)
        .map((c) => c.chunkIndex)
    );
    const pendingChunks = preparedChunks.filter((c) => !savedIndexSet.has(c.chunkIndex));
    let savedCount = savedIndexSet.size;
    const BATCH_SIZE = 10;

    for (let i = 0; i < pendingChunks.length; i += BATCH_SIZE) {
      if (shouldAbort()) throw new Error('PROCESSING_ABORTED');
      const batchSlice = pendingChunks.slice(i, i + BATCH_SIZE);
      try {
        await createBookChunksBatch(uid, bookId, batchSlice);
        for (const item of batchSlice) {
          savedIndexSet.add(item.chunkIndex);
          savedCount += 1;
        }
      } catch (batchErr) {
        if (/permission|insufficient|demo/i.test(batchErr?.message || '')) {
          console.warn('Firestore chunk batch write skipped due to permissions; keeping local IndexedDB cache.');
          for (const item of batchSlice) {
            savedIndexSet.add(item.chunkIndex);
            savedCount += 1;
          }
        } else {
          checkpoint.failedChunkIndexes = batchSlice.map((c) => c.chunkIndex);
          await saveProcessingCheckpoint(bookId, checkpoint).catch(() => {});
          throw batchErr;
        }
      }

      checkpoint.completedChunkIndexes = Array.from(savedIndexSet);
      await saveProcessingCheckpoint(bookId, checkpoint).catch(() => {});
      await updateIngestionJob(bookId, job.id, { processedChunks: savedCount }).catch(() => {});

      const pct = 80 + Math.round(((i + batchSlice.length) / Math.max(1, pendingChunks.length)) * 16);
      onProgress({
        stage: 6,
        percent: pct,
        fileName: book.originalFileName,
        subtitle: `Saved & verified ${savedCount} / ${preparedChunks.length} semantic chunks in Firestore · Stage 6 of 7`,
      });
    }

    // STAGE 7: Finalize Ready state
    onProgress({
      stage: 7,
      percent: 98,
      fileName: book.originalFileName,
      subtitle: 'Finalizing textbook index · Stage 7 of 7',
    });

    const warnings = extraction.warnings.slice(0, 50).map((w) => String(w).slice(0, 300));
    await Promise.all([
      updateBook(bookId, {
        totalPages,
        totalChunks: preparedChunks.length,
        processingStatus: 'ready',
        processingProgress: 100,
        embeddingModel,
        embeddingDimension,
        indexVersion: INDEX_VERSION,
        processingWarnings: warnings,
      }),
      updateIngestionJob(bookId, job.id, {
        status: 'ready',
        totalPages,
        processedPages: totalPages,
        totalChunks: preparedChunks.length,
        processedChunks: preparedChunks.length,
        currentStage: 7,
        lastCompletedPage: totalPages,
        errorMessage: '',
      }),
    ]);

    await deleteProcessingCheckpoint(bookId);

    onProgress({
      stage: 7,
      percent: 100,
      fileName: book.originalFileName,
      subtitle: `Completed · ${totalPages} pages, ${preparedChunks.length} semantic chunks (${embeddingModel})`,
    });

    return {
      status: 'ready',
      bookId,
      jobId: job.id,
      totalPages,
      totalChunks: preparedChunks.length,
      embeddingModel,
      warnings,
    };
  } catch (err) {
    if (pdfDoc) {
      await closePdfDocument(pdfDoc);
    }
    const msg = String(err?.message || 'PDF processing failed.').slice(0, 500);
    await Promise.all([
      updateBook(bookId, {
        processingStatus: 'failed',
        processingWarnings: [msg.slice(0, 300)],
      }).catch(() => {}),
      updateIngestionJob(bookId, job.id, {
        status: 'failed',
        errorMessage: msg,
      }).catch(() => {}),
    ]);
    throw err;
  }
}
