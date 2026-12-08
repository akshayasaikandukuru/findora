/**
 * @fileoverview Client-side API bridge to Findora's trusted AI intake endpoint
 * (`/api/ai/analyze`) with a graceful non-AI fallback when running on static-only
 * hosting or when the backend AI service is unavailable.
 *
 * Security: Never stores or sends `GEMINI_API_KEY` from the browser.
 */

import { ITEM_CATEGORIES, normalizeText } from './validation.js';

const CATEGORY_HINTS = Object.freeze([
  {
    category: 'Water Bottles & Personal',
    words: [
      'water bottle', 'bottle', 'bottles', 'flask', 'hydro flask', 'hydroflask',
      'stanley', 'yeti', 'nalgene', 'thermos', 'tumbler', 'mug', 'lunchbox',
    ],
  },
  {
    category: 'Electronics',
    words: [
      'phone', 'phones', 'iphone', 'android', 'samsung', 'pixel', 'laptop', 'macbook',
      'ipad', 'tablet', 'airpods', 'earbuds', 'headphones', 'sony', 'bose',
      'charger', 'cable', 'usb', 'sd card', 'memory card', 'mouse', 'keyboard',
      'calculator', 'watch', 'smartwatch', 'camera', 'powerbank', 'power bank',
    ],
  },
  {
    category: 'Keys & Cards',
    words: [
      'key', 'keys', 'keychain', 'keycard', 'key card', 'lanyard', 'fob',
      'dorm key', 'car key', 'access card', 'swipe card', 'metrocard', 'transit card',
    ],
  },
  {
    category: 'Bags & Wallets',
    words: [
      'backpack', 'backpacks', 'bag', 'bags', 'tote', 'satchel', 'duffel',
      'purse', 'handbag', 'wallet', 'wallets', 'pouch', 'case', 'sleeve',
      'herschel', 'jansport', 'fjallraven',
    ],
  },
  {
    category: 'Clothing & Accessories',
    words: [
      'jacket', 'hoodie', 'coat', 'sweater', 'shirt', 'scarf', 'hat', 'cap',
      'beanie', 'gloves', 'glasses', 'sunglasses', 'umbrella', 'ring', 'bracelet',
      'necklace', 'shoe', 'shoes', 'sneakers',
    ],
  },
  {
    category: 'Books & Stationery',
    words: [
      'book', 'books', 'textbook', 'textbooks', 'notebook', 'notebooks',
      'binder', 'binders', 'planner', 'journal', 'pen', 'pens', 'pencil',
      'pencil case', 'sketchbook', 'notes',
    ],
  },
  {
    category: 'ID & Documents',
    words: [
      'id card', 'student id', 'campus id', 'national id', 'id', 'passport',
      'driver license', 'drivers license', 'license', 'licence', 'permit',
      'certificate', 'folder', 'document', 'documents', 'transcript',
    ],
  },
]);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesKeyword(text, keyword) {
  if (!text || !keyword) return false;
  return new RegExp(`\\b${escapeRegex(keyword)}\\b`, 'i').test(text);
}

function classifyClientCategory(title, desc, brand) {
  const titleText = normalizeText(title);
  const bodyText = `${normalizeText(desc)} ${normalizeText(brand)}`.trim();

  let bestCategory = 'Other';
  let bestScore = 0;

  for (const hint of CATEGORY_HINTS) {
    let score = 0;
    for (const word of hint.words) {
      const specificity = word.includes(' ') ? 2 : 1;
      if (matchesKeyword(titleText, word)) {
        score += 3 * specificity;
      } else if (matchesKeyword(bodyText, word)) {
        score += 1 * specificity;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = hint.category;
    }
  }

  return bestCategory;
}

const COLOR_WORDS = [
  'black', 'white', 'navy', 'blue', 'red', 'green', 'yellow', 'orange',
  'purple', 'pink', 'grey', 'gray', 'silver', 'gold', 'brown', 'teal',
];

const BRAND_WORDS = [
  'Apple', 'Samsung', 'Sony', 'Bose', 'JBL', 'Dell', 'HP', 'Lenovo',
  'Anker', 'Hydro Flask', 'Stanley', 'Yeti', 'Herschel', 'JanSport', 'Nike', 'Casio',
];

/**
 * Converts a compressed Blob to raw base64 (without data-URL prefix) for transient
 * AI intake analysis only. Never persisted to Firestore.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Unable to read image bytes for analysis.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Client-side non-AI heuristic fallback used only if the `/api/ai/analyze` server
 * endpoint is unreachable (e.g., static-only file server without `npm start`).
 * @param {object} input
 * @returns {object}
 */
export function buildLocalClientFallback(input = {}) {
  const title = normalizeText(input.title);
  const desc = normalizeText(input.publicDescription);
  const color = normalizeText(input.color);
  const brand = normalizeText(input.brand);
  const location = normalizeText(input.location);
  const reportType = input.reportType === 'FOUND' ? 'FOUND' : 'LOST';
  const hasPhoto = Boolean(input.hasPhoto || input.imageBase64);
  const haystack = `${title} ${desc} ${brand}`.toLowerCase();

  let suggestedCategory = ITEM_CATEGORIES.includes(input.category) ? input.category : 'Other';
  if (!input.category || input.category === 'Other') {
    suggestedCategory = classifyClientCategory(title, desc, brand);
  }

  const detectedColor =
    color ||
    COLOR_WORDS.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(haystack)) ||
    '';
  const normalizedColor = detectedColor
    ? detectedColor.charAt(0).toUpperCase() + detectedColor.slice(1)
    : '';

  const detectedBrand =
    brand || BRAND_WORDS.find((b) => matchesKeyword(haystack, b)) || '';

  const verb = reportType === 'FOUND' ? 'Found' : 'Lost';
  const subject = title || (suggestedCategory !== 'Other' ? `${suggestedCategory.toLowerCase()} item` : 'item');
  const photoClause = !title && !desc && hasPhoto ? ' (photo attached)' : '';
  const descDraft =
    desc.length >= 25
      ? desc
      : !title && !desc
        ? normalizeText(
            `${verb} ${normalizedColor ? `${normalizedColor.toLowerCase()} ` : ''}${
              detectedBrand ? `${detectedBrand} ` : ''
            }${subject}${location ? ` near ${location}` : ''}${photoClause}. Please add an item name and review details before posting.`
          )
        : normalizeText(
            `${verb} ${normalizedColor ? `${normalizedColor.toLowerCase()} ` : ''}${
              detectedBrand ? `${detectedBrand} ` : ''
            }${subject}${
              location ? ` near ${location}` : ''
            }. Please review details before posting.`
          );

  return {
    suggestedCategory,
    suggestedDescription: descDraft,
    extractedAttributes: {
      itemType: title || (suggestedCategory !== 'Other' ? suggestedCategory : ''),
      brand: detectedBrand,
      primaryColor: normalizedColor,
      secondaryColor: '',
      distinctiveFeatures: [],
    },
    aiSource: 'fallback',
    modelUsed: null,
    uncertaintyNote:
      'Local AI server endpoint unreachable (run `npm start` for server-side Gemini). Showing non-AI keyword suggestions.',
  };
}

/**
 * Requests AI-assisted intake analysis from the trusted local/backend endpoint,
 * gracefully falling back to non-AI heuristics if unavailable.
 * @param {object} draftInput
 * @param {{ blob: Blob, mimeType: string }|null} [compressedPhoto]
 * @param {{ fetchImpl?: typeof fetch, logger?: { warn?: Function } }} [options]
 * @returns {Promise<object>}
 */
export async function analyzeReportIntake(
  draftInput,
  compressedPhoto = null,
  options = {}
) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const logger = options.logger || console;

  const payload = {
    reportType: draftInput.reportType,
    title: draftInput.title,
    category: draftInput.category,
    color: draftInput.color,
    brand: draftInput.brand,
    location: draftInput.location,
    publicDescription: draftInput.publicDescription,
  };

  if (compressedPhoto?.blob) {
    payload.imageBase64 = await blobToBase64(compressedPhoto.blob);
    payload.imageMimeType = compressedPhoto.mimeType || compressedPhoto.blob.type;
  }

  const runClientFallback = (reason, status = null) => {
    logger?.warn?.('[Findora AI] Using local non-AI fallback.', {
      reason,
      status,
    });
    return buildLocalClientFallback({
      ...draftInput,
      hasPhoto: Boolean(compressedPhoto?.blob),
    });
  };

  try {
    const response = await fetchImpl('/api/ai/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });

    const contentType = response.headers?.get('content-type') || '';
    if (!response.ok || !contentType.includes('application/json')) {
      return runClientFallback('BACKEND_HTTP_OR_CONTENT_TYPE_ERROR', response.status || null);
    }

    const result = await response.json();
    if (!result?.ok || !result?.analysis) {
      return runClientFallback('BACKEND_INVALID_PAYLOAD', response.status || null);
    }

    if (result.analysis.aiSource !== 'gemini') {
      logger?.warn?.('[Findora AI] Backend returned non-AI fallback.', {
        reason: result.analysis.fallbackReason || 'AI_UNAVAILABLE',
      });
    }

    return result.analysis;
  } catch (err) {
    return runClientFallback(err?.name || 'BACKEND_UNREACHABLE');
  }
}
