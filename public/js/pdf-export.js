import {
  buildAnswerPdfDoc,
  buildConversationPdfDoc,
  buildQuizPdfDoc,
  buildQuizResultsPdfDoc,
} from '/js/pdf-doc-builders.js';

let pdfMakeReadyPromise = null;

function loadClassicScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true') {
        resolve();
        return;
      }
      existing.addEventListener('load', resolve, { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.addEventListener('load', () => {
      script.dataset.loaded = 'true';
      resolve();
    }, { once: true });
    script.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
    document.head.appendChild(script);
  });
}

async function fetchFontBase64(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Unable to fetch font ${url} (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

async function ensurePdfMakeReady() {
  if (pdfMakeReadyPromise) {
    return pdfMakeReadyPromise;
  }

  pdfMakeReadyPromise = (async () => {
    if (!window.pdfMake) {
      await loadClassicScript('https://cdn.jsdelivr.net/npm/pdfmake@0.3.16/build/pdfmake.min.js');
    }
    await loadClassicScript('https://cdn.jsdelivr.net/npm/pdfmake@0.3.16/build/vfs_fonts.js');

    const pdfMake = window.pdfMake;
    if (!pdfMake || typeof pdfMake.createPdf !== 'function') {
      throw new Error('PDF generation library failed to initialize.');
    }

    const robotoFontDef = {
      normal: 'Roboto-Regular.ttf',
      bold: 'Roboto-Medium.ttf',
      italics: 'Roboto-Italic.ttf',
      bolditalics: 'Roboto-MediumItalic.ttf',
    };

    try {
      const [sansRegular, sansBold, monoRegular, monoBold] = await Promise.all([
        fetchFontBase64('/fonts/DejaVuSans.ttf'),
        fetchFontBase64('/fonts/DejaVuSans-Bold.ttf'),
        fetchFontBase64('/fonts/DejaVuSansMono.ttf'),
        fetchFontBase64('/fonts/DejaVuSansMono-Bold.ttf'),
      ]);

      pdfMake.addVirtualFileSystem({
        'DejaVuSans.ttf': sansRegular,
        'DejaVuSans-Bold.ttf': sansBold,
        'DejaVuSansMono.ttf': monoRegular,
        'DejaVuSansMono-Bold.ttf': monoBold,
      });

      pdfMake.setFonts({
        DejaVuSans: {
          normal: 'DejaVuSans.ttf',
          bold: 'DejaVuSans-Bold.ttf',
          italics: 'DejaVuSans.ttf',
          bolditalics: 'DejaVuSans-Bold.ttf',
        },
        DejaVuSansMono: {
          normal: 'DejaVuSansMono.ttf',
          bold: 'DejaVuSansMono-Bold.ttf',
          italics: 'DejaVuSansMono.ttf',
          bolditalics: 'DejaVuSansMono-Bold.ttf',
        },
        Roboto: robotoFontDef,
      });
    } catch {
      // Fall back to Roboto bundled in vfs_fonts.js when optional local DejaVu fonts are not present
      pdfMake.setFonts({
        DejaVuSans: robotoFontDef,
        DejaVuSansMono: robotoFontDef,
        Roboto: robotoFontDef,
      });
    }

    return pdfMake;
  })().catch((err) => {
    pdfMakeReadyPromise = null;
    throw err;
  });

  return pdfMakeReadyPromise;
}

export async function generatePdfBlob(docDefinition) {
  const pdfMake = await ensurePdfMakeReady();
  const doc = pdfMake.createPdf(docDefinition);
  const blob = await doc.getBlob();
  if (!(blob instanceof Blob) || blob.size === 0) {
    throw new Error('Generated PDF was empty.');
  }
  return blob;
}

export function triggerBrowserPdfDownload(blob, filename) {
  const safeName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
}

export async function exportAnswerPdf(params) {
  const { filename, docDefinition } = buildAnswerPdfDoc(params);
  const blob = await generatePdfBlob(docDefinition);
  triggerBrowserPdfDownload(blob, filename);
  return { filename, sizeBytes: blob.size };
}

export async function exportConversationPdf(params) {
  const { filename, docDefinition } = buildConversationPdfDoc(params);
  const blob = await generatePdfBlob(docDefinition);
  triggerBrowserPdfDownload(blob, filename);
  return { filename, sizeBytes: blob.size };
}

export async function exportQuizPdf(params) {
  const { filename, docDefinition } = buildQuizPdfDoc(params);
  const blob = await generatePdfBlob(docDefinition);
  triggerBrowserPdfDownload(blob, filename);
  return { filename, sizeBytes: blob.size };
}

export async function exportQuizResultsPdf(params) {
  const { filename, docDefinition } = buildQuizResultsPdfDoc(params);
  const blob = await generatePdfBlob(docDefinition);
  triggerBrowserPdfDownload(blob, filename);
  return { filename, sizeBytes: blob.size };
}
