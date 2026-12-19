import { MAX_PDF_BYTES, MAX_PDF_MB, MAX_PDF_PAGES } from './local-storage.js';

let pdfjsLibPromise = null;
let tesseractModulePromise = null;

export class PdfValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PdfValidationError';
    this.code = code;
  }
}

export async function closePdfDocument(pdfDoc, loadingTask = null) {
  if (pdfDoc) {
    try {
      if (typeof pdfDoc.cleanup === 'function') await pdfDoc.cleanup();
    } catch { /* ignore */ }
    try {
      if (typeof pdfDoc.destroy === 'function') {
        await pdfDoc.destroy();
      } else if (pdfDoc.loadingTask && typeof pdfDoc.loadingTask.destroy === 'function') {
        await pdfDoc.loadingTask.destroy();
      }
    } catch { /* ignore */ }
  }
  if (loadingTask && typeof loadingTask.destroy === 'function') {
    try {
      await loadingTask.destroy();
    } catch { /* ignore */ }
  }
}

const PDFJS_CDN_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438';
const TESSERACT_CDN_BASE = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist';
const TESSERACT_CORE_CDN_BASE = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/';
let pdfjsWorkerBlobUrl = null;

function getPdfJsWorkerSrc() {
  if (pdfjsWorkerBlobUrl) return pdfjsWorkerBlobUrl;
  const workerUrl = `${PDFJS_CDN_BASE}/build/pdf.worker.min.mjs`;
  const blob = new Blob([`import "${workerUrl}";`], { type: 'text/javascript' });
  pdfjsWorkerBlobUrl = URL.createObjectURL(blob);
  return pdfjsWorkerBlobUrl;
}

export async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import(`${PDFJS_CDN_BASE}/build/pdf.min.mjs`).then((lib) => {
      if (typeof window !== 'undefined' && lib?.GlobalWorkerOptions) {
        lib.GlobalWorkerOptions.workerSrc = getPdfJsWorkerSrc();
      }
      return lib;
    });
  }
  return pdfjsLibPromise;
}

async function getTesseract() {
  if (!tesseractModulePromise) {
    tesseractModulePromise = import(`${TESSERACT_CDN_BASE}/tesseract.esm.min.js`);
  }
  return tesseractModulePromise;
}

function hasPdfMagicHeader(bytes) {
  if (!bytes || bytes.length < 5) return false;
  // Allow leading whitespace/BOM before %PDF-
  const limit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= limit; i += 1) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

export async function inspectPdfFile(fileOrBlob) {
  if (!fileOrBlob) {
    throw new PdfValidationError('NO_FILE', 'Please select a textbook PDF file.');
  }
  const fileName = fileOrBlob.name || 'textbook.pdf';
  const fileType = (fileOrBlob.type || '').toLowerCase();
  const isPdfName = /\.pdf$/i.test(fileName);
  if (fileType && fileType !== 'application/pdf' && fileType !== 'application/x-pdf' && !isPdfName) {
    throw new PdfValidationError('INVALID_FILE_TYPE', 'Only PDF files (.pdf) are supported.');
  }
  if (!fileType && !isPdfName) {
    throw new PdfValidationError('INVALID_FILE_TYPE', 'Please select a valid PDF file (.pdf).');
  }
  if (fileOrBlob.size === 0) {
    throw new PdfValidationError('EMPTY_FILE', 'The selected PDF file is empty (0 bytes).');
  }
  if (fileOrBlob.size > MAX_PDF_BYTES) {
    const mb = (fileOrBlob.size / (1024 * 1024)).toFixed(1);
    throw new PdfValidationError(
      'FILE_TOO_LARGE',
      `This PDF is ${mb} MB, which exceeds the current prototype limit of ${MAX_PDF_MB} MB. Please split or compress the textbook without truncating chapters.`
    );
  }

  const buffer = await fileOrBlob.arrayBuffer();
  const pdfjs = await getPdfJs();
  let loadingTask = null;
  let pdfDoc = null;
  try {
    const docOpts = { data: new Uint8Array(buffer.slice(0)), verbosity: 0 };
    if (typeof window !== 'undefined') {
      docOpts.cMapUrl = `${PDFJS_CDN_BASE}/cmaps/`;
      docOpts.cMapPacked = true;
      docOpts.standardFontDataUrl = `${PDFJS_CDN_BASE}/standard_fonts/`;
    }
    loadingTask = pdfjs.getDocument(docOpts);
    pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages || 0;
    if (totalPages === 0) {
      throw new PdfValidationError('CORRUPTED_PDF', 'This PDF has 0 pages and cannot be indexed.');
    }
    if (totalPages > MAX_PDF_PAGES) {
      throw new PdfValidationError(
        'TOO_MANY_PAGES',
        `This PDF has ${totalPages} pages, exceeding the current prototype limit of ${MAX_PDF_PAGES} pages. Textbooks are never silently truncated—please upload a smaller volume or chapter range.`
      );
    }
    return {
      fileName,
      fileSize: fileOrBlob.size,
      totalPages,
      arrayBuffer: buffer,
    };
  } catch (err) {
    if (err instanceof PdfValidationError) throw err;
    const name = err?.name || '';
    const msg = String(err?.message || '');
    if (name === 'PasswordException' || /password/i.test(msg)) {
      throw new PdfValidationError(
        'PASSWORD_PROTECTED_PDF',
        'This PDF is password-protected or encrypted. Please remove the password lock and upload an unlocked PDF.'
      );
    }
    throw new PdfValidationError(
      'CORRUPTED_PDF',
      `Unable to parse this PDF (${msg || 'corrupted or unsupported PDF structure'}).`
    );
  } finally {
    await closePdfDocument(pdfDoc, loadingTask);
  }
}

export async function openPdfDocument(blobOrBuffer) {
  let bytes;
  if (blobOrBuffer instanceof ArrayBuffer) {
    bytes = new Uint8Array(blobOrBuffer.slice(0));
  } else if (ArrayBuffer.isView(blobOrBuffer)) {
    bytes = new Uint8Array(blobOrBuffer.buffer.slice(blobOrBuffer.byteOffset, blobOrBuffer.byteOffset + blobOrBuffer.byteLength));
  } else {
    const buffer = await blobOrBuffer.arrayBuffer();
    bytes = new Uint8Array(buffer.slice(0));
  }
  const pdfjs = await getPdfJs();
  try {
    const docOpts = { data: bytes, verbosity: 0 };
    if (typeof window !== 'undefined') {
      docOpts.cMapUrl = `${PDFJS_CDN_BASE}/cmaps/`;
      docOpts.cMapPacked = true;
      docOpts.standardFontDataUrl = `${PDFJS_CDN_BASE}/standard_fonts/`;
    }
    const loadingTask = pdfjs.getDocument(docOpts);
    return await loadingTask.promise;
  } catch (err) {
    const name = err?.name || '';
    const msg = String(err?.message || '');
    if (name === 'PasswordException' || /password/i.test(msg)) {
      throw new PdfValidationError('PASSWORD_PROTECTED_PDF', 'This PDF is password-protected. Please upload an unlocked PDF.');
    }
    throw new PdfValidationError('CORRUPTED_PDF', `Unable to read PDF file: ${msg || 'corrupted PDF'}`);
  }
}

async function resolveOutlineMap(pdfDoc) {
  const map = new Map();
  try {
    const outline = await pdfDoc.getOutline();
    if (!Array.isArray(outline)) return map;

    async function walk(items, depth = 0) {
      for (const item of items) {
        if (item?.dest) {
          try {
            const dest = typeof item.dest === 'string' ? await pdfDoc.getDestination(item.dest) : item.dest;
            if (Array.isArray(dest) && dest[0]) {
              const pageIdx = await pdfDoc.getPageIndex(dest[0]);
              const pageNum = pageIdx + 1;
              if (!map.has(pageNum) || depth === 0) {
                map.set(pageNum, String(item.title || '').trim().slice(0, 200));
              }
            }
          } catch {
            // ignore unresolvable outline destination
          }
        }
        if (Array.isArray(item?.items) && item.items.length > 0 && depth < 2) {
          await walk(item.items, depth + 1);
        }
      }
    }
    await walk(outline, 0);
  } catch {
    // Outline optional
  }
  return map;
}

function reconstructPageStructure(textItems) {
  if (!Array.isArray(textItems) || textItems.length === 0) {
    return { text: '', headings: [], hasTables: false, hasMath: false, meaningfulChars: 0 };
  }

  const linesMap = [];
  const heights = [];

  for (const item of textItems) {
    if (!item || typeof item.str !== 'string') continue;
    const raw = item.str;
    if (!raw && !item.hasEOL) continue;
    const tx = item.transform || [1, 0, 0, 12, 0, 0];
    const x = Number(tx[4]) || 0;
    const y = Number(tx[5]) || 0;
    const h = Math.abs(Number(item.height || tx[3] || 12));
    if (raw.trim()) heights.push(h);

    let line = linesMap.find((l) => Math.abs(l.y - y) <= Math.max(3, h * 0.45));
    if (!line) {
      line = { y, spans: [], maxH: h };
      linesMap.push(line);
    }
    line.maxH = Math.max(line.maxH, h);
    line.spans.push({ x, width: Number(item.width) || 0, str: raw, h });
  }

  // Sort top-to-bottom (PDF y increases upward)
  linesMap.sort((a, b) => b.y - a.y);

  heights.sort((a, b) => a - b);
  const medianH = heights.length ? heights[Math.floor(heights.length / 2)] : 12;

  const formattedLines = [];
  const headings = [];
  let tableRowCount = 0;
  let mathHitCount = 0;

  let prevY = null;
  for (const line of linesMap) {
    line.spans.sort((a, b) => a.x - b.x);
    let lineText = '';
    let wideGaps = 0;
    let prevEnd = null;

    for (const sp of line.spans) {
      const piece = sp.str;
      if (!piece) continue;
      if (prevEnd !== null) {
        const gap = sp.x - prevEnd;
        if (gap > medianH * 2.4 && lineText.trim().length > 0 && piece.trim().length > 0) {
          wideGaps += 1;
          lineText += ' | ';
        } else if (gap > medianH * 0.22 && !lineText.endsWith(' ') && !piece.startsWith(' ')) {
          lineText += ' ';
        }
      }
      lineText += piece;
      prevEnd = sp.x + sp.width;
    }

    const cleaned = lineText.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;

    if (prevY !== null && prevY - line.y > medianH * 1.85) {
      formattedLines.push('');
    }
    prevY = line.y;

    const isChapterOrSection = /^(chapter\s+\d+|unit\s+\d+|section\s+\d+|\d+(\.\d+){1,2}\s+[A-Z])/i.test(cleaned);
    const isLargeHeading = line.maxH >= medianH * 1.24 && cleaned.length >= 3 && cleaned.length <= 140;
    const isList = /^([•●◦▪\-*]\s+|\d+[.)]\s+|\([a-zA-Z0-9]+\)\s+)/.test(cleaned);

    if (wideGaps >= 2) {
      tableRowCount += 1;
    }
    if (/[=∑∫√≤≥≠≈→←∀∃∂∇∈∉∪∩⊂⊆±×÷]|(\b[a-zA-Z]\([a-zA-Z0-9,\s]+\)\s*=)/.test(cleaned)) {
      mathHitCount += 1;
    }

    if (isChapterOrSection || isLargeHeading) {
      headings.push(cleaned);
      formattedLines.push(`## ${cleaned}`);
    } else if (isList) {
      formattedLines.push(cleaned);
    } else {
      formattedLines.push(cleaned);
    }
  }

  const finalText = formattedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const meaningfulChars = finalText.replace(/[^a-zA-Z0-9]/g, '').length;

  return {
    text: finalText,
    headings,
    hasTables: tableRowCount >= 2,
    hasMath: mathHitCount >= 1,
    meaningfulChars,
  };
}

async function pageContainsImages(page, pdfjs) {
  try {
    const opList = await page.getOperatorList();
    const OPS = pdfjs.OPS || {};
    const imageOps = new Set([
      OPS.paintImageXObject,
      OPS.paintInlineImageXObject,
      OPS.paintImageMaskXObject,
      OPS.paintFormXObjectBegin,
    ].filter((v) => v !== undefined));
    for (const fn of opList.fnArray || []) {
      if (imageOps.has(fn)) return true;
    }
  } catch {
    // Fallback safely if operator list inspection fails
  }
  return false;
}

async function renderPageToCanvas(page) {
  const baseViewport = page.getViewport({ scale: 1 });
  const maxDim = Math.max(baseViewport.width, baseViewport.height, 1);
  // Target crisp OCR DPI (~2x) while capping canvas side at 2200px to guard browser memory
  const scale = Math.min(2.0, Math.max(1.2, 1800 / maxDim));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

export async function extractPdfPages({
  pdfDoc,
  startFromPage = 1,
  initialPages = {},
  ocrLang = 'eng',
  onProgress = () => {},
  shouldAbort = () => false,
}) {
  const pdfjs = await getPdfJs();
  const totalPages = pdfDoc.numPages;
  const outlineMap = await resolveOutlineMap(pdfDoc);
  const pages = { ...initialPages };
  const warnings = [];
  const failedPages = [];
  let ocrWorker = null;
  let activeChapter = '';

  // Restore last known chapter before startFromPage
  for (let p = 1; p < startFromPage; p += 1) {
    if (outlineMap.has(p)) activeChapter = outlineMap.get(p);
    if (pages[p]?.chapter) activeChapter = pages[p].chapter;
  }

  async function ensureOcrWorker() {
    if (ocrWorker) return ocrWorker;
    const Tesseract = await getTesseract();
    const createWorker = Tesseract.createWorker || Tesseract.default?.createWorker || Tesseract.default?.default?.createWorker;
    if (typeof createWorker !== 'function') {
      throw new Error('Tesseract.createWorker is not a function');
    }
    try {
      ocrWorker = await createWorker(ocrLang, 1, {
        workerPath: `${TESSERACT_CDN_BASE}/worker.min.js`,
        corePath: TESSERACT_CORE_CDN_BASE,
        workerBlobURL: true,
      });
    } catch {
      ocrWorker = await createWorker(ocrLang);
    }
    return ocrWorker;
  }

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      if (shouldAbort()) {
        throw new Error('PROCESSING_ABORTED');
      }
      if (outlineMap.has(pageNum)) {
        activeChapter = outlineMap.get(pageNum);
      }

      if (pageNum < startFromPage && pages[pageNum]) {
        onProgress({
          pageNumber: pageNum,
          totalPages,
          fromCache: true,
          usedOcr: Boolean(pages[pageNum].usedOcr),
          pageResult: pages[pageNum],
        });
        continue;
      }

      const page = await pdfDoc.getPage(pageNum);
      let usedOcr = false;
      let ocrStatus = 'not_needed';
      let pageWarnings = [];
      let extracted;

      try {
        const textContent = await page.getTextContent({ includeMarkedContent: false });
        extracted = reconstructPageStructure(textContent.items || []);

        const hasImages = await pageContainsImages(page, pdfjs);
        const needsOcr = extracted.meaningfulChars < 45 && (hasImages || extracted.meaningfulChars < 20);

        if (needsOcr) {
          usedOcr = true;
          onProgress({
            pageNumber: pageNum,
            totalPages,
            stageNote: `Running browser OCR on scanned page ${pageNum} of ${totalPages}...`,
            usedOcr: true,
          });

          let canvas = null;
          try {
            canvas = await renderPageToCanvas(page);
            const worker = await ensureOcrWorker();
            const ocrResult = await worker.recognize(canvas);
            const ocrText = String(ocrResult?.data?.text || '').trim();
            const confidence = Number(ocrResult?.data?.confidence ?? 0);
            const ocrMeaningful = ocrText.replace(/[^a-zA-Z0-9]/g, '').length;

            if (ocrMeaningful < 10 && extracted.meaningfulChars === 0) {
              ocrStatus = 'failed';
              const warn = `Page ${pageNum}: Scanned page OCR produced insufficient readable text (confidence ${confidence.toFixed(0)}%). Diagrams or low-resolution scans may require manual verification.`;
              pageWarnings.push(warn);
              warnings.push(warn);
              failedPages.push({ pageNumber: pageNum, reason: warn });
            } else {
              ocrStatus = confidence < 65 ? 'low_confidence' : 'ok';
              const merged = [extracted.text, ocrText].filter(Boolean).join('\n\n').trim();
              extracted = {
                text: merged,
                headings: extracted.headings,
                hasTables: extracted.hasTables,
                hasMath: extracted.hasMath || /[=∑∫√≤≥≠≈]/.test(ocrText),
                meaningfulChars: merged.replace(/[^a-zA-Z0-9]/g, '').length,
              };
              if (confidence < 65) {
                const warn = `Page ${pageNum}: OCR confidence was ${confidence.toFixed(0)}%. Complex formulas, tables, or diagrams may contain recognition errors.`;
                pageWarnings.push(warn);
                warnings.push(warn);
              } else {
                const warn = `Page ${pageNum}: Extracted via browser OCR; complex mathematical equations, tables, or diagrams may need visual verification.`;
                pageWarnings.push(warn);
                warnings.push(warn);
              }
            }
          } catch (ocrErr) {
            ocrStatus = 'failed';
            const warn = `Page ${pageNum}: OCR failed (${ocrErr?.message || 'worker error'}). This scanned page could not be transcribed.`;
            pageWarnings.push(warn);
            warnings.push(warn);
            failedPages.push({ pageNumber: pageNum, reason: warn });
          } finally {
            if (canvas) {
              canvas.width = 0;
              canvas.height = 0;
              canvas = null;
            }
          }
        }

        const chapterHeading = extracted.headings.find((h) => /^(chapter|unit|part)\s+/i.test(h));
        if (chapterHeading) {
          activeChapter = chapterHeading.slice(0, 200);
        }

        const pageRecord = {
          pageNumber: pageNum, // 1-based page number strictly preserved
          chapter: (activeChapter || '').slice(0, 200),
          heading: (extracted.headings[0] || '').slice(0, 200),
          text: extracted.text,
          hasTables: extracted.hasTables,
          hasMath: extracted.hasMath,
          usedOcr,
          ocrStatus,
          warnings: pageWarnings,
        };
        pages[pageNum] = pageRecord;

        onProgress({
          pageNumber: pageNum,
          totalPages,
          fromCache: false,
          usedOcr,
          pageResult: pageRecord,
        });
      } finally {
        page.cleanup();
      }
    }
  } finally {
    if (ocrWorker) {
      await ocrWorker.terminate().catch(() => {});
      ocrWorker = null;
    }
  }

  const orderedPages = [];
  for (let p = 1; p <= totalPages; p += 1) {
    if (pages[p]) orderedPages.push(pages[p]);
  }

  const totalUsefulChars = orderedPages.reduce((acc, p) => acc + (p.text?.trim().length || 0), 0);
  if (totalUsefulChars === 0 && failedPages.length > 0) {
    throw new PdfValidationError(
      'OCR_ALL_PAGES_FAILED',
      failedPages[0].reason || 'Could not extract readable text from any page of this scanned PDF.'
    );
  }

  return {
    totalPages,
    pagesMap: pages,
    orderedPages,
    warnings: warnings.slice(0, 50),
    failedPages,
  };
}
