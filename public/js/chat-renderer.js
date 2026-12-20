/**
 * Safe DOM-based Markdown renderer, citation label formatter, follow-up retrieval query builder,
 * and structured chatbot error mapper for BOOKORA.
 * Zero innerHTML / raw HTML injection.
 */

export function parseInlineSpans(line) {
  const spans = [];
  const str = String(line || '');
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(str)) !== null) {
    if (match.index > lastIndex) {
      spans.push({ type: 'text', text: str.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      spans.push({ type: 'code', text: token.slice(1, -1) });
    } else if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      spans.push({ type: 'strong', text: token.slice(2, -2) });
    } else if (token.startsWith('*') && token.endsWith('*') && token.length >= 2) {
      spans.push({ type: 'em', text: token.slice(1, -1) });
    } else {
      spans.push({ type: 'text', text: token });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < str.length) {
    spans.push({ type: 'text', text: str.slice(lastIndex) });
  }
  return spans;
}

export function parseMarkdownBlocks(rawText) {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code / formula block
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

    // Markdown heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Paragraph (consume until blank line or structural block)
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

function appendInlineSpans(parent, text) {
  for (const span of parseInlineSpans(text)) {
    if (span.type === 'code') {
      const codeEl = document.createElement('code');
      codeEl.className = 'px-1 py-0.5 rounded bg-surface border border-border-subtle font-mono text-mono-sm text-on-primary-container';
      codeEl.textContent = span.text;
      parent.appendChild(codeEl);
    } else if (span.type === 'strong') {
      const strong = document.createElement('strong');
      strong.className = 'text-on-surface font-semibold';
      strong.textContent = span.text;
      parent.appendChild(strong);
    } else if (span.type === 'em') {
      const em = document.createElement('em');
      em.textContent = span.text;
      parent.appendChild(em);
    } else {
      parent.appendChild(document.createTextNode(span.text));
    }
  }
}

export function renderRichAnswerContent(text) {
  const container = document.createElement('div');
  container.className = 'flex flex-col gap-3 font-body text-body-md text-on-surface text-pretty';

  const blocks = parseMarkdownBlocks(text);
  if (blocks.length === 0) {
    const p = document.createElement('p');
    p.textContent = String(text || '');
    container.appendChild(p);
    return container;
  }

  for (const block of blocks) {
    if (block.type === 'heading') {
      const h = document.createElement(block.level <= 2 ? 'h3' : 'h4');
      h.className = block.level <= 2
        ? 'font-title text-title-md text-on-surface mt-1'
        : 'font-title text-title-sm text-on-surface mt-0.5';
      appendInlineSpans(h, block.text);
      container.appendChild(h);
    } else if (block.type === 'code') {
      const pre = document.createElement('pre');
      pre.className = 'p-3.5 rounded bg-surface border border-border-subtle font-mono text-mono-sm text-on-primary-container overflow-x-auto transition-colors duration-150 ease-out hover:border-border-strong';
      const code = document.createElement('code');
      code.textContent = block.code;
      pre.appendChild(code);
      container.appendChild(pre);
    } else if (block.type === 'ol') {
      const ol = document.createElement('ol');
      ol.className = 'list-decimal pl-5 flex flex-col gap-1.5 text-on-surface-variant';
      for (const item of block.items) {
        const li = document.createElement('li');
        appendInlineSpans(li, item);
        ol.appendChild(li);
      }
      container.appendChild(ol);
    } else if (block.type === 'ul') {
      const ul = document.createElement('ul');
      ul.className = 'list-disc pl-5 flex flex-col gap-1.5 text-on-surface-variant';
      for (const item of block.items) {
        const li = document.createElement('li');
        appendInlineSpans(li, item);
        ul.appendChild(li);
      }
      container.appendChild(ul);
    } else {
      const p = document.createElement('p');
      appendInlineSpans(p, block.text);
      container.appendChild(p);
    }
  }

  return container;
}

export function formatCitationLabel(citation) {
  const chapter = String(citation?.chapter || '').trim();
  const heading = String(citation?.heading || '').trim();
  const pageStart = Number(citation?.pageStart) || 1;
  const pageEnd = Number(citation?.pageEnd) || pageStart;

  const parts = [];
  if (chapter) parts.push(chapter);
  if (heading && heading.toLowerCase() !== chapter.toLowerCase()) {
    parts.push(heading);
  }
  const pageText = pageEnd > pageStart ? `Pages ${pageStart}–${pageEnd}` : `Page ${pageStart}`;
  parts.push(pageText);

  return `Source: ${parts.join(' · ')}`;
}

export function formatMessageTimestamp(createdAt) {
  let date = null;
  if (createdAt && typeof createdAt.toDate === 'function') {
    date = createdAt.toDate();
  } else if (createdAt && typeof createdAt.seconds === 'number') {
    date = new Date(createdAt.seconds * 1000);
  } else if (createdAt instanceof Date) {
    date = createdAt;
  } else if (typeof createdAt === 'string' || typeof createdAt === 'number') {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }
  if (!date) date = new Date();
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function buildFollowupRetrievalQuery(question, priorMessages = []) {
  const clean = String(question || '').trim();
  if (!clean) return '';

  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  const hasPronounRef = /\b(it|its|that|this|these|those|they|them|their|above|previous|same|more|example|elaborate|simplify|why|how so)\b/i.test(clean);
  if (!hasPronounRef && wordCount >= 7) {
    return clean;
  }

  const recentUsers = (priorMessages || [])
    .filter((m) => m && m.role === 'user' && typeof m.content === 'string' && m.content.trim())
    .slice(-2);

  if (recentUsers.length === 0) {
    return clean;
  }
  const prevQ = recentUsers[recentUsers.length - 1].content.trim().slice(0, 140);
  if (prevQ.toLowerCase() === clean.toLowerCase()) {
    return clean;
  }
  return `${prevQ} ${clean}`;
}

export function mapChatbotError(err) {
  const code = err?.code || '';
  const status = err?.status || 0;
  const rawMsg = String(err?.message || '');

  if (code === 'AUTH_EXPIRED' || status === 401) {
    return {
      code: 'AUTH_EXPIRED',
      title: 'Session Expired',
      message: 'Your sign-in session expired. Please sign in again to continue studying.',
      recoverable: false,
      requiresSignIn: true,
    };
  }
  if (code === 'EMPTY_QUESTION') {
    return {
      code,
      title: 'Question Required',
      message: 'Please enter a question about the selected textbook.',
      recoverable: true,
      requiresSignIn: false,
    };
  }
  if (code === 'MISSING_CHUNKS' || code === 'MISSING_INDEX') {
    return {
      code,
      title: 'Textbook Index Missing',
      message: 'Indexed passages for this textbook were not found. Please re-process or re-upload the PDF.',
      recoverable: false,
      requiresSignIn: false,
    };
  }
  if (code === 'EMBEDDING_FAILED') {
    return {
      code,
      title: 'Local Embedding Failed',
      message: rawMsg || 'Could not generate semantic embeddings in your browser. Please reload and try again.',
      recoverable: true,
      requiresSignIn: false,
    };
  }
  if (code === 'ACCESS_DENIED' || code === 'BOOK_NOT_FOUND') {
    return {
      code,
      title: 'Textbook Unavailable',
      message: rawMsg || 'You do not have access to this textbook.',
      recoverable: false,
      requiresSignIn: false,
    };
  }
  if (
    code === 'GEMINI_QUOTA_EXCEEDED' ||
    code === 'GEMINI_FREE_QUOTA_UNAVAILABLE' ||
    code === 'USER_RATE_LIMIT' ||
    code === 'USER_HOURLY_LIMIT' ||
    code === 'CONCURRENCY_LIMIT' ||
    code === 'REQUEST_DEBOUNCED' ||
    status === 429
  ) {
    return {
      code: code || 'GEMINI_QUOTA_EXCEEDED',
      title: 'Free-Tier Rate Limit Reached',
      message: rawMsg || 'Gemini free-tier quota or rate limit was reached. Please wait briefly and try again.',
      recoverable: true,
      requiresSignIn: false,
    };
  }
  if (code === 'GEMINI_API_KEY_MISSING' || code === 'GEMINI_API_KEY_INVALID') {
    return {
      code,
      title: 'Gemini API Key Required',
      message: rawMsg || 'Gemini AI generation is not configured yet. Configure GEMINI_API_KEY in Settings > Secrets.',
      recoverable: false,
      requiresSignIn: false,
    };
  }
  if (code.startsWith('GEMINI_') || status >= 500) {
    return {
      code: code || 'GEMINI_UPSTREAM_ERROR',
      title: 'AI Service Temporarily Unavailable',
      message: rawMsg || 'The AI tutor service encountered an error. Your textbook data is safe—please retry.',
      recoverable: true,
      requiresSignIn: false,
    };
  }

  if (/Missing or insufficient permissions|permission-denied/i.test(rawMsg)) {
    return {
      code: 'PERMISSION_DENIED',
      title: 'Session Needs Refresh',
      message: 'We could not save this message to cloud storage with your current session. Please retry or sign in again to continue.',
      recoverable: true,
      requiresSignIn: true,
    };
  }

  return {
    code: code || 'CHAT_ERROR',
    title: 'Unable to Answer Question',
    message: rawMsg || 'An unexpected error occurred while searching your textbook. Please retry.',
    recoverable: true,
    requiresSignIn: false,
  };
}

const GENERIC_SECTION_RE = /^(?:general|untitled|unknown|none|n\/a|table of contents|contents|preface|foreword|acknowledg?e?ments?|copyright|index|bibliography|references|appendix|glossary|cover|title page|page\s+\d+|\d+(?:\.\d+)*)$/i;
const EXERCISE_SECTION_RE = /\b(?:exercises?|practice\s+(?:questions?|problems?)|review\s+questions?|problem\s+set|end[- ]of[- ]chapter|quiz\s+yourself|test\s+your\s+knowledge|self[- ]assessment|short\s+questions?|long\s+questions?)\b/i;
const TOPIC_STOPWORDS = new Set([
  'about', 'above', 'across', 'after', 'again', 'against', 'along', 'among', 'another', 'answer',
  'around', 'because', 'before', 'below', 'between', 'chapter', 'could', 'different', 'during',
  'either', 'every', 'example', 'examples', 'exercise', 'exercises', 'figure', 'first', 'following',
  'found', 'general', 'given', 'however', 'important', 'including', 'inside', 'instead', 'into',
  'large', 'later', 'learn', 'learning', 'lesson', 'many', 'meaning', 'might', 'more', 'most',
  'never', 'number', 'other', 'others', 'overview', 'page', 'pages', 'part', 'people', 'point',
  'possible', 'practice', 'question', 'questions', 'rather', 'read', 'reading', 'review', 'right',
  'second', 'section', 'several', 'should', 'shown', 'since', 'small', 'something', 'sometimes',
  'still', 'study', 'such', 'summary', 'system', 'table', 'textbook', 'their', 'there', 'these',
  'thing', 'things', 'think', 'third', 'those', 'though', 'three', 'through', 'together', 'topic',
  'under', 'understanding', 'unit', 'until', 'using', 'usually', 'value', 'values', 'various',
  'very', 'where', 'whether', 'which', 'while', 'within', 'without', 'word', 'words', 'work',
  'working', 'world', 'would', 'write', 'years',
]);

function cleanLabel(raw, maxLen = 58) {
  let s = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\d.\-–—:•*#]+\s*/, '')
    .replace(/[\s.,;:!?–—-]+$/, '')
    .trim();
  if (!s || s.length < 3) return '';
  if (s.length > maxLen) {
    s = `${s.slice(0, maxLen - 1).replace(/\s+\S*$/, '').trim()}…`;
  }
  return s;
}

function isMeaningfulSection(label) {
  if (!label || label.length < 4 || label.length > 90) return false;
  if (GENERIC_SECTION_RE.test(label)) return false;
  if (/^[\d\s.\-–—:()]+$/.test(label)) return false;
  if (!/[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u3040-\u30FF\u4E00-\u9FFF]/.test(label)) return false;
  return true;
}

function cleanBookTitle(book) {
  const raw = book?.title || book?.originalFileName || '';
  const noExt = String(raw).replace(/\.[^/.]+$/, '').replace(/[_]+/g, ' ');
  return cleanLabel(noExt, 54) || 'this textbook';
}

function extractKeyTopicsFromChunks(chunks, excludeLowerSet) {
  const phraseCounts = new Map();
  const wordCounts = new Map();
  const sampleStep = Math.max(1, Math.floor(chunks.length / 40));

  for (let i = 0; i < chunks.length; i += sampleStep) {
    const text = String(chunks[i]?.content || '');
    if (!text) continue;

    // Score capitalized 2-3 word conceptual phrases (e.g., "Binary Search Tree", "Cell Division")
    const phrases = text.match(/\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){1,2}\b/g) || [];
    for (const p of phrases) {
      const cleaned = cleanLabel(p, 42);
      const lower = cleaned.toLowerCase();
      if (!cleaned || excludeLowerSet.has(lower)) continue;
      if (TOPIC_STOPWORDS.has(lower.split(' ')[0])) continue;
      phraseCounts.set(cleaned, (phraseCounts.get(cleaned) || 0) + 2);
    }

    // Also count recurring domain words across the textbook
    const words = text.match(/\b[A-Za-z][A-Za-z-]{4,24}\b/g) || [];
    for (const w of words) {
      const lower = w.toLowerCase();
      if (TOPIC_STOPWORDS.has(lower) || excludeLowerSet.has(lower)) continue;
      if (/^(?:chapter|section|figure|table|https?|www)$/i.test(lower)) continue;
      wordCounts.set(lower, (wordCounts.get(lower) || 0) + 1);
    }
  }

  const rankedPhrases = [...phraseCounts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([phrase]) => phrase);

  const rankedWords = [...wordCounts.entries()]
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1])
    .map(([word]) => word);

  return [...rankedPhrases, ...rankedWords];
}

export function buildBookSuggestions(book, chunks = []) {
  if (!book) {
    return [
      'Upload a textbook to ask grounded questions about it.',
      'Summarize the core concepts once your book is ready.',
      'Request a short answer or detailed explanation from any chapter.',
    ];
  }

  const bookTitle = cleanBookTitle(book);
  const safeChunks = Array.isArray(chunks) ? chunks : [];

  const chapters = [];
  const chapterSeen = new Set();
  const headings = [];
  const headingSeen = new Set();
  let exerciseLocation = null;

  for (const ch of safeChunks) {
    const rawChapter = String(ch?.chapter || '').replace(/\s+/g, ' ').trim();
    const rawHeading = String(ch?.heading || '').replace(/\s+/g, ' ').trim();
    const rawContent = String(ch?.content || '');

    if (isMeaningfulSection(rawChapter)) {
      const key = rawChapter.toLowerCase();
      if (!chapterSeen.has(key)) {
        chapterSeen.add(key);
        chapters.push(cleanLabel(rawChapter, 52));
      }
    }

    if (isMeaningfulSection(rawHeading)) {
      const key = rawHeading.toLowerCase();
      if (!headingSeen.has(key) && !chapterSeen.has(key)) {
        headingSeen.add(key);
        headings.push(cleanLabel(rawHeading, 52));
      }
    }

    if (!exerciseLocation && (EXERCISE_SECTION_RE.test(rawHeading) || EXERCISE_SECTION_RE.test(rawContent.slice(0, 1400)))) {
      exerciseLocation = isMeaningfulSection(rawChapter)
        ? cleanLabel(rawChapter, 46)
        : (isMeaningfulSection(rawHeading) ? cleanLabel(rawHeading, 46) : null);
    }
  }

  const usedTopics = new Set([bookTitle.toLowerCase()]);
  chapters.forEach((c) => usedTopics.add(c.toLowerCase()));
  headings.forEach((h) => usedTopics.add(h.toLowerCase()));

  const extractedTopics = safeChunks.length > 0 ? extractKeyTopicsFromChunks(safeChunks, usedTopics) : [];

  const suggestions = [];
  const seenPrompts = new Set();
  const pushUnique = (text) => {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    const key = clean.toLowerCase();
    if (!clean || seenPrompts.has(key) || suggestions.length >= 3) return;
    seenPrompts.add(key);
    suggestions.push(clean);
  };

  // Slot 1: First meaningful chapter/heading, or overview of active book title
  if (chapters.length > 0) {
    pushUnique(`Explain the main concepts of ${chapters[0]}.`);
  } else if (headings.length > 0) {
    pushUnique(`Explain the main concepts of "${headings[0]}".`);
  } else {
    pushUnique(`Summarize the main concepts covered in "${bookTitle}".`);
  }

  // Slot 2: Distinct heading, second chapter, or top recurring key term from this book
  const slot2Heading = headings.find((h) => !chapters[0] || h.toLowerCase() !== chapters[0].toLowerCase());
  const slot2Chapter = chapters.length > 1 ? chapters[1] : null;
  if (slot2Heading) {
    pushUnique(`Give me a short answer about ${slot2Heading}.`);
  } else if (slot2Chapter) {
    pushUnique(`Give me a short answer summarizing ${slot2Chapter}.`);
  } else if (extractedTopics.length > 0) {
    pushUnique(`Give me a short answer about ${extractedTopics[0]}.`);
  } else {
    pushUnique(`What are the key definitions introduced in "${bookTitle}"?`);
  }

  // Slot 3: Real exercise question from the book (if detected), or another distinct chapter/topic
  if (exerciseLocation) {
    pushUnique(`Explain an exercise question from ${exerciseLocation}.`);
  } else if (chapters.length > 2) {
    pushUnique(`Give me key takeaways from ${chapters[2]}.`);
  } else if (headings.length > 1) {
    pushUnique(`Explain ${headings[1]} in detail with examples from this book.`);
  } else if (extractedTopics.length > 1) {
    pushUnique(`Explain ${extractedTopics[1]} as covered in "${bookTitle}".`);
  } else if (slot2Chapter) {
    pushUnique(`Compare key ideas from ${chapters[0]} and ${slot2Chapter}.`);
  } else {
    pushUnique(`What are the most important exam takeaways from "${bookTitle}"?`);
  }

  // Safety guarantee: always fill 3 unique active-book prompts
  const fallbacks = [
    `Summarize the key takeaways from "${bookTitle}".`,
    `Explain an important example from "${bookTitle}".`,
    `List the core concepts covered in "${bookTitle}".`,
  ];
  for (const fb of fallbacks) {
    if (suggestions.length >= 3) break;
    pushUnique(fb);
  }

  return suggestions;
}
