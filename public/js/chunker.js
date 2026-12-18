import { MAX_CHUNKS_PER_BOOK } from './local-storage.js';

export const ENGLISH_EMBEDDING_MODEL = 'Xenova/all-MiniLM-L6-v2';
export const MULTILINGUAL_EMBEDDING_MODEL = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
export const EMBEDDING_MODEL = ENGLISH_EMBEDDING_MODEL;
export const EMBEDDING_DIMENSION = 384;
export const INDEX_VERSION = 2;

export class ChunkingLimitError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ChunkingLimitError';
    this.code = code;
  }
}

export function estimateTokenCount(text) {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  const words = clean.split(/\s+/).filter(Boolean).length;
  const charEstimate = Math.ceil(clean.length / 4);
  return Math.max(1, Math.round(words * 1.28 + charEstimate * 0.12));
}

/**
 * Inspect extracted pages to determine whether the textbook is English or non-English.
 * Never silently forces an English-only embedding model onto non-English textbooks.
 */
export function detectTextbookLanguage(orderedPages) {
  const sample = (orderedPages || [])
    .slice(0, 25)
    .map((p) => p.text || '')
    .join('\n')
    .slice(0, 25000);

  if (!sample.trim()) {
    return { language: 'en', isEnglish: true, model: ENGLISH_EMBEDDING_MODEL, dimension: EMBEDDING_DIMENSION };
  }

  // Non-Latin scripts (Arabic, Devanagari, CJK, Cyrillic, Greek, Hebrew, Korean, Thai, etc.)
  const nonAsciiLetters = (sample.match(/[\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/g) || []).length;
  const asciiLetters = (sample.match(/[A-Za-z]/g) || []).length;
  const totalLetters = asciiLetters + nonAsciiLetters;

  if (totalLetters > 0 && nonAsciiLetters / totalLetters > 0.08) {
    return { language: 'multilingual', isEnglish: false, model: MULTILINGUAL_EMBEDDING_MODEL, dimension: EMBEDDING_DIMENSION };
  }

  // Check common non-English Latin stopword ratio vs English stopwords
  const lowerWords = sample.toLowerCase().match(/\b[a-z\u00C0-\u024F]{2,}\b/g) || [];
  if (lowerWords.length >= 25) {
    const enStop = new Set(['the', 'and', 'of', 'to', 'in', 'is', 'that', 'for', 'with', 'are', 'as', 'from', 'by', 'on', 'this', 'which']);
    const nonEnStop = new Set(['el', 'la', 'los', 'las', 'de', 'del', 'que', 'con', 'para', 'por', 'una', 'est', 'les', 'des', 'une', 'dans', 'pour', 'der', 'die', 'das', 'und', 'mit', 'auf', 'ist', 'che', 'per', 'non']);
    let enHits = 0;
    let nonEnHits = 0;
    for (const w of lowerWords) {
      if (enStop.has(w)) enHits += 1;
      if (nonEnStop.has(w)) nonEnHits += 1;
    }
    if (nonEnHits > enHits * 1.4 && nonEnHits >= 4) {
      return { language: 'multilingual', isEnglish: false, model: MULTILINGUAL_EMBEDDING_MODEL, dimension: EMBEDDING_DIMENSION };
    }
  }

  return { language: 'en', isEnglish: true, model: ENGLISH_EMBEDDING_MODEL, dimension: EMBEDDING_DIMENSION };
}

export function organizePagesIntoSections(orderedPages) {
  const sections = [];
  let current = null;

  for (const page of orderedPages) {
    const cleanText = (page.text || '').trim();
    if (!cleanText) continue;

    const chapter = (page.chapter || current?.chapter || 'General').slice(0, 200);
    const heading = (page.heading || current?.heading || '').slice(0, 200);

    const sameChapter = current && current.chapter === chapter;
    const newMajorHeading = page.heading && current && current.heading && page.heading !== current.heading;

    if (!current || !sameChapter || newMajorHeading) {
      current = {
        chapter,
        heading,
        pageStart: page.pageNumber,
        pageEnd: page.pageNumber,
        blocks: [{ pageNumber: page.pageNumber, text: cleanText }],
      };
      sections.push(current);
    } else {
      current.pageEnd = page.pageNumber;
      if (!current.heading && heading) current.heading = heading;
      current.blocks.push({ pageNumber: page.pageNumber, text: cleanText });
    }
  }
  return sections;
}

function isExerciseStarter(block) {
  return /^(exercise|exercises|problem|problems|review\s+questions?|question\s+\d+|q\d+[.):]|\d+\.\s+(what|why|how|explain|prove|show|calculate|find|determine|derive|compare|define|write|design))/i.test(block.trim());
}

function isContinuationPart(block) {
  return /^(\([a-z0-9]+\)|[a-d][.)]\s+|\|\s*|\-\s+|•\s+|steps?:|solution:|answer:|where\s+)/i.test(block.trim())
    || /[=∑∫√≤≥≠≈→←∀∃∂∇∈∉∪∩⊂⊆±×÷]/.test(block.trim());
}

function splitIntoAtomicUnits(text) {
  const rawParas = String(text || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Merge structural siblings so questions stay paired with sub-parts/formulas/tables when possible
  const units = [];
  for (const para of rawParas) {
    const prev = units[units.length - 1];
    if (prev && (isContinuationPart(para) || isExerciseStarter(prev))) {
      const merged = `${prev}\n\n${para}`;
      if (estimateTokenCount(merged) <= 450 && merged.length <= 2800) {
        units[units.length - 1] = merged;
        continue;
      }
    }
    units.push(para);
  }
  return units;
}

function splitOversizedUnit(unit, maxTokens) {
  if (estimateTokenCount(unit) <= maxTokens && unit.length <= 7200) {
    return [unit];
  }
  const parts = [];
  const sentences = unit.split(/(?<=[.!?])\s+|\n/);
  let buf = '';
  for (const s of sentences) {
    const candidate = buf ? `${buf} ${s}` : s;
    if (estimateTokenCount(candidate) <= maxTokens && candidate.length <= 7200) {
      buf = candidate;
    } else {
      if (buf) parts.push(buf);
      if (estimateTokenCount(s) <= maxTokens && s.length <= 7200) {
        buf = s;
      } else {
        const approxChars = Math.max(400, maxTokens * 3);
        for (let i = 0; i < s.length; i += approxChars - 120) {
          parts.push(s.slice(i, i + approxChars));
        }
        buf = '';
      }
    }
  }
  if (buf) parts.push(buf);
  return parts;
}

function takeOverlapTail(text, overlapTokens) {
  if (!text || overlapTokens <= 0) return '';
  const words = text.trim().split(/\s+/);
  const keepWords = Math.max(20, Math.min(words.length, Math.round(overlapTokens * 0.78)));
  return words.slice(-keepWords).join(' ').trim();
}

/**
 * Structure-aware chunker targeting 600-800 tokens with 80-100 token overlap.
 */
export function buildChunksFromSections(
  sections,
  { targetTokens = 700, overlapTokens = 90, maxTokens = 880 } = {}
) {
  const chunks = [];
  let chunkIndex = 0;

  for (const section of sections) {
    let buffer = '';
    let bufferPageStart = section.pageStart;
    let bufferPageEnd = section.pageStart;

    const flush = () => {
      const content = buffer.trim();
      if (!content) return;
      const tokenCount = Math.min(10000, Math.max(1, estimateTokenCount(content)));
      chunks.push({
        chunkIndex,
        content: content.slice(0, 7800),
        chapter: (section.chapter || '').slice(0, 200),
        heading: (section.heading || '').slice(0, 200),
        pageStart: Math.max(1, bufferPageStart),
        pageEnd: Math.max(bufferPageStart, bufferPageEnd),
        tokenCount,
      });
      chunkIndex += 1;
      if (chunks.length > MAX_CHUNKS_PER_BOOK) {
        throw new ChunkingLimitError(
          'MAX_CHUNKS_EXCEEDED',
          `This textbook produced more than ${MAX_CHUNKS_PER_BOOK} chunks. Textbooks are never silently truncated—please upload a smaller volume.`
        );
      }
    };

    for (const block of section.blocks) {
      const units = splitIntoAtomicUnits(block.text)
        .flatMap((u) => splitOversizedUnit(u, maxTokens));

      for (const unit of units) {
        const candidate = buffer ? `${buffer}\n\n${unit}` : unit;
        const candTokens = estimateTokenCount(candidate);
        if ((candTokens > targetTokens || candidate.length > 7200) && buffer.length > 0) {
          const prevBuffer = buffer;
          flush();
          const tail = takeOverlapTail(prevBuffer, overlapTokens);
          const withOverlap = tail ? `${tail}\n\n${unit}` : unit;
          buffer = estimateTokenCount(withOverlap) <= maxTokens && withOverlap.length <= 7200
            ? withOverlap
            : unit;
          bufferPageStart = block.pageNumber;
          bufferPageEnd = block.pageNumber;
        } else {
          if (!buffer) bufferPageStart = block.pageNumber;
          buffer = candidate;
          bufferPageEnd = block.pageNumber;
        }
      }
    }
    flush();
  }

  return chunks;
}

export async function sha256Text(text) {
  const bytes = new TextEncoder().encode(text);
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return `h_${(h >>> 0).toString(16)}`;
}

// Legacy deterministic fallback helper retained for utility tests only
export function generateDeterministicEmbedding(text, dim = EMBEDDING_DIMENSION) {
  const vec = new Float32Array(dim);
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) {
    vec[0] = 1;
    return Array.from(vec);
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    let h1 = 2166136261;
    let h2 = 5381;
    for (let c = 0; c < tok.length; c += 1) {
      const code = tok.charCodeAt(c);
      h1 ^= code;
      h1 = Math.imul(h1, 16777619);
      h2 = Math.imul(h2, 33) ^ code;
    }
    vec[(h1 >>> 0) % dim] += (h2 & 1) === 0 ? 1 : -1;
  }

  let norm = 0;
  for (let i = 0; i < dim; i += 1) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Math.round((v / norm) * 1e6) / 1e6);
}
