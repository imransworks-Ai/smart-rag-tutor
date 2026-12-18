/**
 * Pure Academic PDF Document Definition Builders for Smart RAG Tutor.
 * Shared cleanly between browser pdfmake runtime and Node verification tests.
 */

const COLORS = {
  ink: '#111827',
  body: '#1F2937',
  muted: '#4B5563',
  subtle: '#6B7280',
  accent: '#1D4ED8',
  accentSoft: '#EFF6FF',
  border: '#CBD5E1',
  divider: '#E2E8F0',
  cardBg: '#F8FAFC',
  success: '#047857',
  successBg: '#ECFDF5',
  error: '#B91C1C',
  errorBg: '#FEF2F2',
};

const LATEX_REPLACEMENTS = [
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\delta\b/g, 'δ'],
  [/\\Delta\b/g, 'Δ'],
  [/\\epsilon\b/g, 'ε'],
  [/\\varepsilon\b/g, 'ε'],
  [/\\theta\b/g, 'θ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\pi\b/g, 'π'],
  [/\\sigma\b/g, 'σ'],
  [/\\Sigma\b/g, 'Σ'],
  [/\\phi\b/g, 'φ'],
  [/\\omega\b/g, 'ω'],
  [/\\Omega\b/g, 'Ω'],
  [/\\forall\b/g, '∀'],
  [/\\exists\b/g, '∃'],
  [/\\notin\b/g, '∉'],
  [/\\in\b/g, '∈'],
  [/\\emptyset\b/g, '∅'],
  [/\\subseteq\b/g, '⊆'],
  [/\\subset\b/g, '⊂'],
  [/\\cap\b/g, '∩'],
  [/\\cup\b/g, '∪'],
  [/\\leq\b/g, '≤'],
  [/\\le\b/g, '≤'],
  [/\\geq\b/g, '≥'],
  [/\\ge\b/g, '≥'],
  [/\\neq\b/g, '≠'],
  [/\\ne\b/g, '≠'],
  [/\\approx\b/g, '≈'],
  [/\\equiv\b/g, '≡'],
  [/\\infty\b/g, '∞'],
  [/\\sum\b/g, '∑'],
  [/\\prod\b/g, '∏'],
  [/\\int\b/g, '∫'],
  [/\\partial\b/g, '∂'],
  [/\\nabla\b/g, '∇'],
  [/\\sqrt\{([^}]+)\}/g, '√($1)'],
  [/\\sqrt\b/g, '√'],
  [/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1) / ($2)'],
  [/\\Leftrightarrow\b/g, '⇔'],
  [/\\Rightarrow\b/g, '⇒'],
  [/\\leftrightarrow\b/g, '↔'],
  [/\\rightarrow\b/g, '→'],
  [/\\to\b/g, '→'],
  [/\\leftarrow\b/g, '←'],
  [/\\times\b/g, '×'],
  [/\\div\b/g, '÷'],
  [/\\pm\b/g, '±'],
  [/\\cdot\b/g, '·'],
  [/\\perp\b/g, '⊥'],
  [/\^\{2\}|\^2(?![0-9])/g, '²'],
  [/\^\{3\}|\^3(?![0-9])/g, '³'],
  [/\^\{0\}|\^0(?![0-9])/g, '⁰'],
  [/\^\{1\}|\^1(?![0-9])/g, '¹'],
  [/_\{i\}|_i\b/g, 'ᵢ'],
  [/_\{n\}|_n\b/g, 'ₙ'],
];

export function normalizeMathAndUnicodeText(raw) {
  let out = String(raw || '').replace(/\r\n/g, '\n');
  // Unwrap $...$ and $$...$$ delimiters without stripping inner mathematical content
  out = out.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => expr.trim());
  out = out.replace(/(?<!\$)\$([^$\n]+?)\$(?!\$)/g, (_, expr) => expr.trim());
  for (const [pattern, replacement] of LATEX_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function sanitizeFileName(base, suffix = '', maxLen = 72) {
  const cleanBase = String(base || 'SmartRAG_Export')
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, maxLen) || 'SmartRAG_Export';
  const cleanSuffix = suffix ? `_${suffix.replace(/[^a-zA-Z0-9_-]+/g, '')}` : '';
  return `${cleanBase}${cleanSuffix}.pdf`;
}

export function formatPdfDate(value) {
  let date = null;
  if (value && typeof value.toDate === 'function') {
    date = value.toDate();
  } else if (value && typeof value.seconds === 'number') {
    date = new Date(value.seconds * 1000);
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }
  if (!date) date = new Date();
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatPdfDateSlug(value) {
  const d = value instanceof Date && !Number.isNaN(value.getTime()) ? value : new Date();
  return d.toISOString().slice(0, 10);
}

function parseInlineSpans(line) {
  const spans = [];
  const str = normalizeMathAndUnicodeText(line);
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(str)) !== null) {
    if (match.index > lastIndex) {
      spans.push({ text: str.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      spans.push({
        text: token.slice(1, -1),
        font: 'DejaVuSansMono',
        fontSize: 9.5,
        color: COLORS.ink,
        background: '#F1F5F9',
      });
    } else if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      spans.push({ text: token.slice(2, -2), bold: true, color: COLORS.ink });
    } else if (token.startsWith('*') && token.endsWith('*') && token.length >= 2) {
      spans.push({ text: token.slice(1, -1), italics: true });
    } else {
      spans.push({ text: token });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < str.length) {
    spans.push({ text: str.slice(lastIndex) });
  }
  return spans.length > 0 ? spans : [{ text: '' }];
}

function parseMarkdownBlocks(rawText) {
  const lines = normalizeMathAndUnicodeText(rawText).split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2].trim() });
      i += 1;
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      const t = cur.trim();
      if (!t || t.startsWith('```') || /^#{1,4}\s+/.test(t) || /^\d+[.)]\s+/.test(t) || /^[-*•]\s+/.test(t)) {
        break;
      }
      paraLines.push(t);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
    }
  }
  return blocks;
}

export function markdownToPdfContent(rawText, { fontSize = 10.5 } = {}) {
  const blocks = parseMarkdownBlocks(rawText);
  if (blocks.length === 0) {
    return [{ text: normalizeMathAndUnicodeText(rawText), fontSize, color: COLORS.body, lineHeight: 1.4, margin: [0, 0, 0, 6] }];
  }

  return blocks.map((block) => {
    if (block.type === 'heading') {
      return {
        text: parseInlineSpans(block.text),
        fontSize: block.level <= 2 ? 12.5 : 11.2,
        bold: true,
        color: COLORS.ink,
        margin: [0, 8, 0, 4],
      };
    }
    if (block.type === 'code') {
      return {
        table: {
          widths: ['*'],
          body: [[{
            text: block.code || ' ',
            font: 'DejaVuSansMono',
            fontSize: 9.2,
            color: COLORS.ink,
            lineHeight: 1.35,
            margin: [8, 6, 8, 6],
          }]],
        },
        layout: {
          fillColor: () => COLORS.cardBg,
          hLineColor: () => COLORS.border,
          vLineColor: () => COLORS.border,
          hLineWidth: () => 0.75,
          vLineWidth: () => 0.75,
        },
        margin: [0, 4, 0, 8],
      };
    }
    if (block.type === 'ol') {
      return {
        ol: block.items.map((item) => ({
          text: parseInlineSpans(item),
          fontSize,
          color: COLORS.body,
          lineHeight: 1.4,
          margin: [0, 0, 0, 3],
        })),
        margin: [4, 2, 0, 7],
      };
    }
    if (block.type === 'ul') {
      return {
        ul: block.items.map((item) => ({
          text: parseInlineSpans(item),
          fontSize,
          color: COLORS.body,
          lineHeight: 1.4,
          margin: [0, 0, 0, 3],
        })),
        margin: [4, 2, 0, 7],
      };
    }
    return {
      text: parseInlineSpans(block.text),
      fontSize,
      color: COLORS.body,
      lineHeight: 1.45,
      margin: [0, 0, 0, 6],
    };
  });
}

function buildDivider(margin = [0, 10, 0, 10]) {
  return {
    canvas: [{ type: 'line', x1: 0, y1: 0, x2: 499, y2: 0, lineWidth: 0.75, lineColor: COLORS.divider }],
    margin,
  };
}

function buildMetadataBox(rows) {
  const body = rows.map(([label, value]) => ([
    { text: String(label || ''), bold: true, fontSize: 9.5, color: COLORS.muted, margin: [6, 4, 6, 4] },
    { text: normalizeMathAndUnicodeText(value || '—'), fontSize: 9.5, color: COLORS.ink, margin: [6, 4, 6, 4] },
  ]));
  return {
    table: {
      widths: [130, '*'],
      body,
    },
    layout: {
      fillColor: () => COLORS.cardBg,
      hLineColor: () => COLORS.divider,
      vLineColor: () => COLORS.divider,
      hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0.75 : 0.5),
      vLineWidth: (i, node) => (i === 0 || i === node.table.widths.length ? 0.75 : 0.5),
    },
    margin: [0, 6, 0, 12],
  };
}

function formatCitationLine(citation) {
  const chapter = String(citation?.chapter || '').trim();
  const heading = String(citation?.heading || '').trim();
  const pStart = Number(citation?.pageStart) || 1;
  const pEnd = Number(citation?.pageEnd) || pStart;
  const pages = pEnd > pStart ? `Pages ${pStart}–${pEnd}` : `Page ${pStart}`;
  const parts = [];
  if (chapter) parts.push(chapter);
  if (heading && heading.toLowerCase() !== chapter.toLowerCase()) parts.push(heading);
  parts.push(pages);
  if (citation?.chunkId) parts.push(`Chunk ${citation.chunkId}`);
  return normalizeMathAndUnicodeText(parts.join(' · '));
}

function buildCitationsBlock(citations = []) {
  if (!Array.isArray(citations) || citations.length === 0) {
    return null;
  }
  const items = citations.map((cit) => {
    const label = formatCitationLine(cit);
    const excerpt = String(cit?.excerpt || '').trim();
    if (excerpt) {
      return {
        stack: [
          { text: label, bold: true, fontSize: 9, color: COLORS.accent },
          { text: `"${normalizeMathAndUnicodeText(excerpt.slice(0, 260))}${excerpt.length > 260 ? '…' : ''}"`, fontSize: 8.5, italics: true, color: COLORS.muted, margin: [0, 2, 0, 0] },
        ],
        margin: [0, 0, 0, 4],
      };
    }
    return { text: label, fontSize: 9, color: COLORS.accent, margin: [0, 0, 0, 3] };
  });

  return {
    table: {
      widths: ['*'],
      body: [[{
        stack: [
          { text: 'TEXTBOOK SOURCE REFERENCES', bold: true, fontSize: 8.5, color: COLORS.subtle, margin: [0, 0, 0, 4] },
          ...items,
        ],
        margin: [8, 6, 8, 4],
      }]],
    },
    layout: {
      fillColor: () => COLORS.accentSoft,
      hLineColor: () => '#BFDBFE',
      vLineColor: () => '#BFDBFE',
      hLineWidth: () => 0.75,
      vLineWidth: () => 0.75,
    },
    margin: [0, 6, 0, 6],
  };
}

function buildAcademicDocument({ bookTitle, docKindLabel, title, dateText, metadataRows, content }) {
  const safeBook = normalizeMathAndUnicodeText(bookTitle || 'Selected Textbook');
  const safeKind = String(docKindLabel || 'Study Export');
  const safeDate = String(dateText || formatPdfDate(new Date()));

  return {
    images: {
      developerQR: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAYAAABw4pVUAAAAAklEQVR4AewaftIAAAT5SURBVO3BwW3syg5F0e2CIuCMGTD/aE4GnDEFf08ICEbJLaHt+woftdbH5xe2ZQy2pQy2pQy2pRx8Yx78hUpxh3kwUynOzINXKsUV86BVimYetEpxZh78hUrRBtvSBttSDn5QKd5hHjxVKX6LeXBWKV6pFHdUineYBzODbSmDbSkHN5kHd1SKO8yDVimapvAqRTMPrlSKZh60SnGHedAqxVPmwR2V4pXBtpTBtpSDBZgHT1WKZh7cYR60SjFjHrRK8a8NtqUMtqUMtqUcLKZSzFSKK5WimQfNPDirFM08mKkU/6XBtpTBtpSDmyrFv2Ae3FEpZirFFfOgVYrfUil+y2BbymBbysEPzIN/oVI086BVimYeXDEPWqVo5sFZpWjmQasUzTxoleKKefAXBttSBttSDr6pFCuqFL+pUjTz4I5K8dcG21IG21IG21I+Pr9wYh60StHMg3dUiivmwSuV4inz4EqlmDEPWqU4Mw/eUSleGWxLGWxLOfimUjTzYKZSnJkHM5WimQd3VIpmHlwxD16pFGfmQTMPZirFXzEPZipFG2xLGWxLOfjGPGiVopkHVyrFjHlwR6Vo5kGrFM08eMo8OKsUT5gHZ5Xirw22pQy2pXx8fuEh8+CsUjTzoFWKK+ZBqxRPmQetUjTzoFWKO8yDVimumAczlaKZB2eV4onBtpTBtpSDb8yDVyrFHebBlUrRzIOZStHMg/NK0cyDO8yDVilapWjmQasUZ5XiKfPglUrRBttSBttSBttSDn5QKWbMg7NK0SrFOypFMw/uqBTNPGjmwVmlaObBTKW4Yh48VSmaefDKYFvKYFvKwS8zD+6oFK1SzFSKpyrFU5XijkrRzIOZSnGlUrwy2JYy2Jby8feFE/OgVYo7zIOZStHMgyuVopkHd1SKZh60StHMg7NKMWMezFSKM/OgVYpmHlypFE8MtqUMtqV8fH7hBvOgVYoz8+CpSvGKedAqxbvMg1YpZsyDVineZR7MVIqZwbaUwbaUwbaUj88vnJgHrVLMmAdnlaKZB61SNPPgX6sUZ+bBK5WimQf/QqVog20pg20pBzeZB0+ZB3dUilfMg6fMg7NK0cyDVimaedAqxZl50CrFjHlwpVK8MtiWMtiWcnBTpbhiHrRKcYd50MyDd1SKZh7cUSmaedAqxVPmQasU7xhsSxlsS/n4/MKJedAqxTvMg1Yp7jAPWqW4wzxoleKKedAqxYx58FcqRTMPWqVog20pg20pH59f+A+YB09UiqfMg3dUijvMg1YpzsyDVypFG2xLGWxLGWxLOfjGPPgLleKsUsyYB61SNPPgrFLMmAdXKsWMeXCHedAqxVOV4pXBtpTBtpSDH1SKd5gHV8yDV8yDO8yDVimaeXDFPHiqUrxiHpxVimYetEoxM9iWMtiWcnCTeXBHpXiqUjTzoFWKZh5cqRQzleLMPJipFM08aObBU5XizDx4YrAtZbAt5eD/gHnQKkUzD+4wD2YqxRXzoFWKp8yDVinaYFvKYFvKYFvKwcLMgyvmQasUzTy4o1LMmAdXzIMZ8+BKpWjmQasUM4NtKYNtKQc3VYrfVCmaedAqxR3mwUyluMM8aJVixjw4qxTNPPgLg20pg20pBz8wD/6KeTBjHsxUiivmwUylODMPWqVo5kGrFM08ODMPZirFFfOgVYpXBttSBttSPj6/sC1jsC1lsC3lf8DCM+1kgBL9AAAAAElFTkSuQmCC',
    },
    pageSize: 'A4',
    pageMargins: [48, 66, 48, 54],
    defaultStyle: {
      font: 'DejaVuSans',
      fontSize: 10.5,
      color: COLORS.body,
    },
    header: (currentPage) => {
      if (currentPage === 1) {
        return {
          margin: [48, 22, 48, 0],
          columns: [
            { text: 'SMART RAG TUTOR', bold: true, fontSize: 8.5, color: COLORS.accent },
            { text: safeKind.toUpperCase(), fontSize: 8.5, color: COLORS.subtle, alignment: 'right' },
          ],
        };
      }
      return {
        margin: [48, 22, 48, 0],
        stack: [
          {
            columns: [
              { text: `Smart RAG Tutor · ${safeBook}`, fontSize: 8.5, color: COLORS.muted, width: '*' },
              { text: safeKind, fontSize: 8.5, color: COLORS.subtle, alignment: 'right', width: 'auto' },
            ],
          },
          {
            canvas: [{ type: 'line', x1: 0, y1: 4, x2: 499, y2: 4, lineWidth: 0.5, lineColor: COLORS.divider }],
          },
        ],
      };
    },
    footer: (currentPage, pageCount) => ({
      margin: [48, 10, 48, 0],
      stack: [
        {
          canvas: [{ type: 'line', x1: 0, y1: 0, x2: 499, y2: 0, lineWidth: 0.5, lineColor: COLORS.divider }],
        },
        {
          margin: [0, 4, 0, 0],
          columns: [
            { text: `Generated locally · ${safeDate}`, fontSize: 8, color: COLORS.subtle, width: '*' },
            { image: 'developerQR', width: 22, height: 22, alignment: 'center', width: 'auto' },
            { text: `Page ${currentPage} of ${pageCount}`, fontSize: 8, color: COLORS.muted, alignment: 'right', width: '*' },
          ],
        },
      ],
    }),
    content: [
      {
        text: normalizeMathAndUnicodeText(title),
        fontSize: 17,
        bold: true,
        color: COLORS.ink,
        margin: [0, 0, 0, 4],
      },
      buildMetadataBox(metadataRows),
      ...content,
    ],
  };
}

// ============================================================
// 1. INDIVIDUAL ANSWER EXPORT
// ============================================================
export function buildAnswerPdfDoc({
  bookTitle,
  question,
  answerMode = 'short',
  answer,
  summaryTitle = '',
  citations = [],
  createdAt = new Date(),
  exportDate = new Date(),
}) {
  const modeLabel = answerMode === 'long' ? 'Long Answer (Detailed)' : 'Short Answer (Concise)';
  const dateStr = formatPdfDate(createdAt || exportDate);
  const pageNumbers = [...new Set(
    (Array.isArray(citations) ? citations : [])
      .map((c) => {
        const s = Number(c?.pageStart);
        const e = Number(c?.pageEnd);
        if (!Number.isFinite(s)) return null;
        return e > s ? `${s}–${e}` : `${s}`;
      })
      .filter(Boolean)
  )];

  const metadataRows = [
    ['Platform', 'Smart RAG Tutor'],
    ['Textbook', bookTitle || 'Selected Textbook'],
    ['Answer Mode', modeLabel],
    ['Textbook Pages', pageNumbers.length ? pageNumbers.join(', ') : 'See textbook references'],
    ['Date', dateStr],
  ];

  const body = [
    { text: 'STUDENT QUESTION', bold: true, fontSize: 9, color: COLORS.accent, margin: [0, 4, 0, 4] },
    {
      table: {
        widths: ['*'],
        body: [[{
          text: normalizeMathAndUnicodeText(question || summaryTitle || 'Textbook Question'),
          fontSize: 11,
          bold: true,
          color: COLORS.ink,
          lineHeight: 1.35,
          margin: [10, 8, 10, 8],
        }]],
      },
      layout: {
        fillColor: () => COLORS.cardBg,
        hLineColor: () => COLORS.border,
        vLineColor: () => COLORS.border,
        hLineWidth: () => 0.75,
        vLineWidth: () => 0.75,
      },
      margin: [0, 0, 0, 10],
    },
    { text: 'TUTOR EXPLANATION', bold: true, fontSize: 9, color: COLORS.accent, margin: [0, 2, 0, 6] },
    ...markdownToPdfContent(answer || ''),
  ];

  const citBox = buildCitationsBlock(citations);
  if (citBox) {
    body.push(buildDivider([0, 8, 0, 8]), citBox);
  }

  return {
    filename: sanitizeFileName(`${bookTitle || 'Textbook'}_Answer`, formatPdfDateSlug(exportDate)),
    docDefinition: buildAcademicDocument({
      bookTitle,
      docKindLabel: 'Individual Answer Export',
      title: summaryTitle || 'Textbook Answer',
      dateText: dateStr,
      metadataRows,
      content: body,
    }),
  };
}

// ============================================================
// 2. COMPLETE CONVERSATION EXPORT
// ============================================================
export function buildConversationPdfDoc({
  bookTitle,
  conversationTitle = 'Study Session',
  messages = [],
  exportDate = new Date(),
}) {
  const dateStr = formatPdfDate(exportDate);
  const safeMessages = Array.isArray(messages) ? messages : [];

  const metadataRows = [
    ['Platform', 'Smart RAG Tutor'],
    ['Textbook', bookTitle || 'Selected Textbook'],
    ['Conversation', conversationTitle || 'Study Session'],
    ['Total Messages', `${safeMessages.length} message${safeMessages.length === 1 ? '' : 's'}`],
    ['Export Date', dateStr],
  ];

  const content = [];
  if (safeMessages.length === 0) {
    content.push({ text: 'No messages recorded in this conversation.', italics: true, color: COLORS.muted });
  } else {
    safeMessages.forEach((msg, idx) => {
      const isUser = msg?.role === 'user';
      const ts = formatPdfDate(msg?.createdAt || exportDate);

      if (idx > 0) {
        content.push(buildDivider([0, 8, 0, 10]));
      }

      if (isUser) {
        content.push({
          stack: [
            {
              columns: [
                { text: 'STUDENT QUESTION', bold: true, fontSize: 9, color: COLORS.accent },
                { text: ts, fontSize: 8.5, color: COLORS.subtle, alignment: 'right' },
              ],
              margin: [0, 0, 0, 4],
            },
            {
              table: {
                widths: ['*'],
                body: [[{
                  text: normalizeMathAndUnicodeText(msg.content || ''),
                  fontSize: 10.5,
                  bold: true,
                  color: COLORS.ink,
                  lineHeight: 1.4,
                  margin: [8, 6, 8, 6],
                }]],
              },
              layout: {
                fillColor: () => COLORS.cardBg,
                hLineColor: () => COLORS.border,
                vLineColor: () => COLORS.border,
                hLineWidth: () => 0.75,
                vLineWidth: () => 0.75,
              },
            },
          ],
          margin: [0, 2, 0, 6],
        });
      } else {
        const modeLabel = msg?.evidenceStatus === 'insufficient'
          ? 'Insufficient Evidence'
          : (msg?.answerMode === 'long' ? 'AI Tutor · Long Answer' : 'AI Tutor · Short Answer');

        content.push({
          columns: [
            { text: modeLabel.toUpperCase(), bold: true, fontSize: 9, color: COLORS.success },
            { text: ts, fontSize: 8.5, color: COLORS.subtle, alignment: 'right' },
          ],
          margin: [0, 2, 0, 5],
        });

        content.push(...markdownToPdfContent(msg?.content || ''));

        const citBox = buildCitationsBlock(msg?.citations || []);
        if (citBox) {
          content.push(citBox);
        }
      }
    });
  }

  return {
    filename: sanitizeFileName(`${bookTitle || 'Textbook'}_${conversationTitle || 'Conversation'}`, formatPdfDateSlug(exportDate)),
    docDefinition: buildAcademicDocument({
      bookTitle,
      docKindLabel: 'Complete Conversation Transcript',
      title: conversationTitle || 'Study Session Transcript',
      dateText: dateStr,
      metadataRows,
      content,
    }),
  };
}

// ============================================================
// 3. STUDENT-FACING QUIZ PDF (NEVER INCLUDES ANSWER KEY)
// ============================================================
export function buildQuizPdfDoc({
  bookTitle,
  topic,
  questionCount,
  publicQuestions = [],
  exportDate = new Date(),
}) {
  const letters = ['A', 'B', 'C', 'D'];
  const dateStr = formatPdfDate(exportDate);
  const questions = Array.isArray(publicQuestions) ? publicQuestions : [];
  const total = questionCount || questions.length;

  const metadataRows = [
    ['Platform', 'Smart RAG Tutor'],
    ['Textbook', bookTitle || 'Selected Textbook'],
    ['Quiz Topic', topic || 'Chapter Quiz'],
    ['Total MCQs', `${total} questions`],
    ['Copy Type', 'Student Assessment Copy (Answer key hidden)'],
    ['Generated', dateStr],
  ];

  const content = questions.map((q, idx) => {
    const opts = Array.isArray(q?.options) ? q.options.slice(0, 4) : [];
    const optionLines = opts.map((optText, optIdx) => ({
      text: [
        { text: `${letters[optIdx]}.  `, bold: true, color: COLORS.accent },
        { text: normalizeMathAndUnicodeText(optText), color: COLORS.body },
      ],
      fontSize: 10,
      lineHeight: 1.35,
      margin: [14, 2, 0, 2],
    }));

    return {
      unbreakable: true,
      stack: [
        {
          text: [
            { text: `Q${idx + 1}.  `, bold: true, color: COLORS.accent },
            { text: normalizeMathAndUnicodeText(q?.question || ''), bold: true, color: COLORS.ink },
          ],
          fontSize: 10.8,
          lineHeight: 1.38,
          margin: [0, 4, 0, 5],
        },
        ...optionLines,
        buildDivider([0, 8, 0, 6]),
      ],
    };
  });

  return {
    filename: sanitizeFileName(`${topic || 'Quiz'}_${total}Q_Student_Quiz`),
    docDefinition: buildAcademicDocument({
      bookTitle,
      docKindLabel: 'Student Quiz Copy',
      title: `Quiz: ${topic || 'Textbook Assessment'}`,
      dateText: dateStr,
      metadataRows,
      content,
    }),
  };
}

// ============================================================
// 4. VERIFIED QUIZ RESULTS PDF
// ============================================================
export function buildQuizResultsPdfDoc({
  bookTitle,
  topic,
  totalQuestions,
  correctCount,
  incorrectCount,
  percentage,
  score,
  completedAt,
  answerBreakdown = [],
  verified = false,
  exportDate = new Date(),
}) {
  if (!verified) {
    throw new Error('Cannot export Quiz Results PDF without server signature verification.');
  }

  const letters = ['A', 'B', 'C', 'D'];
  const completedStr = formatPdfDate(completedAt || exportDate);
  const breakdown = Array.isArray(answerBreakdown) ? answerBreakdown : [];

  const metadataRows = [
    ['Platform', 'Smart RAG Tutor (Verified Result)'],
    ['Textbook', bookTitle || 'Selected Textbook'],
    ['Quiz Topic', topic || 'Textbook Quiz'],
    ['Final Score', `${score} / ${totalQuestions} (${percentage}%)`],
    ['Correct / Incorrect', `${correctCount} Correct · ${incorrectCount} Incorrect`],
    ['Total Questions', String(totalQuestions)],
    ['Completed At', completedStr],
  ];

  const content = [
    {
      table: {
        widths: ['*', '*', '*', '*'],
        body: [[
          {
            stack: [
              { text: 'FINAL SCORE', fontSize: 8, bold: true, color: COLORS.muted, alignment: 'center' },
              { text: `${score} / ${totalQuestions}`, fontSize: 14, bold: true, color: COLORS.ink, alignment: 'center', margin: [0, 3, 0, 0] },
            ],
            margin: [4, 6, 4, 6],
          },
          {
            stack: [
              { text: 'PERCENTAGE', fontSize: 8, bold: true, color: COLORS.muted, alignment: 'center' },
              { text: `${percentage}%`, fontSize: 14, bold: true, color: COLORS.accent, alignment: 'center', margin: [0, 3, 0, 0] },
            ],
            margin: [4, 6, 4, 6],
          },
          {
            stack: [
              { text: 'CORRECT', fontSize: 8, bold: true, color: COLORS.success, alignment: 'center' },
              { text: String(correctCount), fontSize: 14, bold: true, color: COLORS.success, alignment: 'center', margin: [0, 3, 0, 0] },
            ],
            fillColor: COLORS.successBg,
            margin: [4, 6, 4, 6],
          },
          {
            stack: [
              { text: 'INCORRECT', fontSize: 8, bold: true, color: COLORS.error, alignment: 'center' },
              { text: String(incorrectCount), fontSize: 14, bold: true, color: COLORS.error, alignment: 'center', margin: [0, 3, 0, 0] },
            ],
            fillColor: COLORS.errorBg,
            margin: [4, 6, 4, 6],
          },
        ]],
      },
      layout: {
        hLineColor: () => COLORS.border,
        vLineColor: () => COLORS.border,
        hLineWidth: () => 0.75,
        vLineWidth: () => 0.75,
      },
      margin: [0, 2, 0, 12],
    },
    { text: 'QUESTION-BY-QUESTION REVIEW', bold: true, fontSize: 10, color: COLORS.ink, margin: [0, 2, 0, 6] },
  ];

  breakdown.forEach((item, idx) => {
    const opts = Array.isArray(item?.options) ? item.options : [];
    const selectedText = Number.isInteger(item?.selectedIndex) && opts[item.selectedIndex]
      ? `${letters[item.selectedIndex]} · ${normalizeMathAndUnicodeText(opts[item.selectedIndex])}`
      : 'Not answered';
    const correctText = Number.isInteger(item?.correctIndex) && opts[item.correctIndex]
      ? `${letters[item.correctIndex]} · ${normalizeMathAndUnicodeText(opts[item.correctIndex])}`
      : '—';

    const pageRange = item?.pageEnd && item.pageEnd !== item.pageStart
      ? `Pages ${item.pageStart}–${item.pageEnd}`
      : `Page ${item?.pageStart || 1}`;
    const refParts = [];
    if (item?.sourceChapter) refParts.push(item.sourceChapter);
    refParts.push(pageRange);
    if (Array.isArray(item?.sourceChunkIds) && item.sourceChunkIds.length) {
      refParts.push(`Chunks: ${item.sourceChunkIds.join(', ')}`);
    }

    content.push({
      unbreakable: true,
      stack: [
        {
          columns: [
            {
              width: '*',
              text: [
                { text: `Q${idx + 1}.  `, bold: true, color: COLORS.accent },
                { text: normalizeMathAndUnicodeText(item?.question || ''), bold: true, color: COLORS.ink },
              ],
              fontSize: 10.2,
              lineHeight: 1.35,
            },
            {
              width: 'auto',
              text: item?.isCorrect ? 'CORRECT' : 'INCORRECT',
              bold: true,
              fontSize: 8.5,
              color: item?.isCorrect ? COLORS.success : COLORS.error,
              margin: [8, 2, 0, 0],
            },
          ],
          margin: [0, 4, 0, 5],
        },
        {
          columns: [
            {
              width: '*',
              text: [
                { text: 'Your answer: ', bold: true, color: COLORS.muted },
                { text: selectedText, color: item?.isCorrect ? COLORS.ink : COLORS.error },
              ],
              fontSize: 9.5,
            },
            {
              width: '*',
              text: [
                { text: 'Correct answer: ', bold: true, color: COLORS.muted },
                { text: correctText, color: COLORS.success },
              ],
              fontSize: 9.5,
            },
          ],
          margin: [0, 0, 0, 4],
        },
        {
          text: [
            { text: 'Explanation: ', bold: true, color: COLORS.ink },
            { text: normalizeMathAndUnicodeText(item?.explanation || ''), color: COLORS.body },
          ],
          fontSize: 9.3,
          lineHeight: 1.35,
          margin: [0, 0, 0, 3],
        },
        {
          text: `Source: ${normalizeMathAndUnicodeText(refParts.join(' · '))}`,
          fontSize: 8.5,
          color: COLORS.accent,
          margin: [0, 0, 0, 2],
        },
        buildDivider([0, 6, 0, 6]),
      ],
    });
  });

  return {
    filename: sanitizeFileName(`${topic || 'Quiz'}_Results`, formatPdfDateSlug(completedAt || exportDate)),
    docDefinition: buildAcademicDocument({
      bookTitle,
      docKindLabel: 'Verified Quiz Results Report',
      title: `Quiz Results: ${topic || 'Textbook Assessment'}`,
      dateText: completedStr,
      metadataRows,
      content,
    }),
  };
}
