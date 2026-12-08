/**
 * @fileoverview Vision & Intake Agent (`functions/src/agents/intakeAgent.js`).
 *
 * Responsibilities:
 * - Analyse item descriptions and optional compressed photographs via `geminiService.js`.
 * - Suggest an item category from the allowed Findora taxonomy.
 * - Generate a clear, privacy-safe public description draft.
 * - Extract structured identifying attributes: itemType, brand, primaryColor,
 *   secondaryColor, and distinctiveFeatures.
 * - Fall back gracefully to deterministic non-AI analysis when Gemini is
 *   unconfigured, offline, or returns invalid output.
 */

import { generateStructuredJson, sanitizeLogText } from '../services/geminiService.js';

export const INTAKE_CATEGORIES = Object.freeze([
  'Electronics',
  'Keys & Cards',
  'Bags & Wallets',
  'Clothing & Accessories',
  'Books & Stationery',
  'ID & Documents',
  'Water Bottles & Personal',
  'Other',
]);

const ALLOWED_IMAGE_MIME_TYPES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const CATEGORY_KEYWORDS = Object.freeze([
  {
    category: 'Water Bottles & Personal',
    keywords: [
      'water bottle', 'bottle', 'bottles', 'flask', 'hydro flask', 'hydroflask',
      'stanley', 'yeti', 'nalgene', 'thermos', 'tumbler', 'mug', 'lunchbox',
    ],
  },
  {
    category: 'Electronics',
    keywords: [
      'phone', 'phones', 'iphone', 'android', 'samsung', 'pixel', 'laptop', 'macbook',
      'ipad', 'tablet', 'airpods', 'earbuds', 'headphones', 'sony', 'bose',
      'charger', 'cable', 'usb', 'sd card', 'memory card', 'mouse', 'keyboard',
      'calculator', 'watch', 'smartwatch', 'camera', 'powerbank', 'power bank',
    ],
  },
  {
    category: 'Keys & Cards',
    keywords: [
      'key', 'keys', 'keychain', 'keycard', 'key card', 'lanyard', 'fob',
      'dorm key', 'car key', 'access card', 'swipe card', 'metrocard', 'transit card',
    ],
  },
  {
    category: 'Bags & Wallets',
    keywords: [
      'backpack', 'backpacks', 'bag', 'bags', 'tote', 'satchel', 'duffel',
      'purse', 'handbag', 'wallet', 'wallets', 'pouch', 'case', 'sleeve',
      'herschel', 'jansport', 'fjallraven',
    ],
  },
  {
    category: 'Clothing & Accessories',
    keywords: [
      'jacket', 'hoodie', 'coat', 'sweater', 'shirt', 'scarf', 'hat', 'cap',
      'beanie', 'gloves', 'glasses', 'sunglasses', 'umbrella', 'ring', 'bracelet',
      'necklace', 'shoe', 'shoes', 'sneakers',
    ],
  },
  {
    category: 'Books & Stationery',
    keywords: [
      'book', 'books', 'textbook', 'textbooks', 'notebook', 'notebooks',
      'binder', 'binders', 'planner', 'journal', 'pen', 'pens', 'pencil',
      'pencil case', 'sketchbook', 'notes',
    ],
  },
  {
    category: 'ID & Documents',
    keywords: [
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
  const pattern = new RegExp(`\\b${escapeRegex(keyword)}\\b`, 'i');
  return pattern.test(text);
}

/**
 * Classifies an item into an allowed category using word-boundary keyword scoring.
 * @param {string} title
 * @param {string} description
 * @param {string} brand
 * @returns {string}
 */
export function classifyCategoryByKeywords(title = '', description = '', brand = '') {
  const titleText = cleanString(title, 80);
  const bodyText = `${cleanString(description, 500)} ${cleanString(brand, 50)}`.trim();

  let bestCategory = 'Other';
  let bestScore = 0;

  for (const rule of CATEGORY_KEYWORDS) {
    let score = 0;
    for (const kw of rule.keywords) {
      const specificity = kw.includes(' ') ? 2 : 1;
      if (matchesKeyword(titleText, kw)) {
        score += 3 * specificity;
      } else if (matchesKeyword(bodyText, kw)) {
        score += 1 * specificity;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = rule.category;
    }
  }

  return bestCategory;
}

const KNOWN_COLORS = Object.freeze([
  'black', 'white', 'navy', 'blue', 'red', 'green', 'yellow', 'orange',
  'purple', 'pink', 'grey', 'gray', 'silver', 'gold', 'brown', 'beige',
  'tan', 'teal', 'maroon', 'turquoise', 'olive', 'cream',
]);

const KNOWN_BRANDS = Object.freeze([
  'Apple', 'Samsung', 'Sony', 'Bose', 'JBL', 'Dell', 'HP', 'Lenovo', 'Asus',
  'Logitech', 'Anker', 'Hydro Flask', 'Stanley', 'Yeti', 'Nalgene', 'Nike',
  'Adidas', 'North Face', 'Patagonia', 'Herschel', 'JanSport', 'Fjallraven',
  'Casio', 'Texas Instruments', 'Canon', 'Nikon', 'Ray-Ban', 'Moleskine',
]);

function cleanString(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

/**
 * Estimates decoded byte size of a base64 string and validates image constraints.
 * @param {string} imageBase64
 * @param {string} imageMimeType
 */
export function validateIntakeImage(imageBase64, imageMimeType) {
  if (!imageBase64 && !imageMimeType) {
    return { hasImage: false, mimeType: '', base64: '' };
  }

  const mime = cleanString(imageMimeType, 40).toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(mime)) {
    throw new Error('Only JPEG, PNG, and WebP images are supported for intake analysis.');
  }

  if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
    throw new Error('Image payload is empty.');
  }

  const stripped = imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
  const estimatedBytes = Math.floor((stripped.length * 3) / 4);
  if (estimatedBytes <= 0 || estimatedBytes >= MAX_IMAGE_BYTES) {
    throw new Error('Image payload must be non-empty and strictly under 2 MB.');
  }

  return { hasImage: true, mimeType: mime, base64: stripped };
}

/**
 * Deterministic non-AI fallback analyzer used when Gemini is unconfigured or fails.
 * @param {object} rawInput
 * @returns {object}
 */
export function fallbackAnalyzeItem(rawInput = {}) {
  const title = cleanString(rawInput.title, 80);
  const description = cleanString(rawInput.publicDescription, 500);
  const reportType = cleanString(rawInput.reportType, 10).toUpperCase() === 'FOUND' ? 'FOUND' : 'LOST';
  const location = cleanString(rawInput.location, 100);
  const userColor = cleanString(rawInput.color, 40);
  const userBrand = cleanString(rawInput.brand, 50);
  const hasPhoto = Boolean(rawInput.imageBase64 || rawInput.hasPhoto);
  const combined = `${title} ${description} ${userBrand}`.toLowerCase();

  // 1. Category suggestion
  let suggestedCategory = INTAKE_CATEGORIES.includes(rawInput.category)
    ? rawInput.category
    : 'Other';
  if (!rawInput.category || rawInput.category === 'Other') {
    suggestedCategory = classifyCategoryByKeywords(title, description, userBrand);
  }

  // 2. Color extraction
  const detectedColors = [];
  if (userColor) detectedColors.push(userColor);
  for (const colorWord of KNOWN_COLORS) {
    const regex = new RegExp(`\\b${colorWord}\\b`, 'i');
    if (regex.test(combined)) {
      const normalized = colorWord.charAt(0).toUpperCase() + colorWord.slice(1);
      if (!detectedColors.some((c) => c.toLowerCase() === normalized.toLowerCase())) {
        detectedColors.push(normalized);
      }
    }
  }

  // 3. Brand extraction
  let detectedBrand = userBrand;
  if (!detectedBrand) {
    for (const brandName of KNOWN_BRANDS) {
      if (matchesKeyword(combined, brandName)) {
        detectedBrand = brandName;
        break;
      }
    }
  }

  // 4. Item type & distinctive features
  const itemType = title || (suggestedCategory !== 'Other' ? suggestedCategory : '');
  const featureMatches = [];
  const featurePatterns = [
    /(?:with|has)\s+([^.,;]{4,45})/gi,
    /\b(scratch(?:ed|es)?|dent(?:ed)?|crack(?:ed)?|sticker(?:s)?|engraved|initials|case|lanyard|strap|keychain|cover|tag)\b[^.,;]{0,25}/gi,
  ];

  for (const pattern of featurePatterns) {
    let match;
    while ((match = pattern.exec(description)) !== null) {
      const candidate = cleanString(match[1] || match[0], 60);
      if (
        candidate.length >= 4 &&
        !featureMatches.some((f) => f.toLowerCase() === candidate.toLowerCase())
      ) {
        featureMatches.push(candidate);
      }
      if (featureMatches.length >= 4) break;
    }
    if (featureMatches.length >= 4) break;
  }

  // 5. Public description draft
  const actionVerb = reportType === 'FOUND' ? 'Found' : 'Lost';
  const colorPrefix = detectedColors[0] ? `${detectedColors[0].toLowerCase()} ` : '';
  const brandPrefix = detectedBrand ? `${detectedBrand} ` : '';
  const subject = title || (suggestedCategory !== 'Other' ? `${suggestedCategory.toLowerCase()} item` : 'item');
  const locationClause = location ? ` near ${location}` : '';
  const photoClause = !title && !description && hasPhoto ? ' (photo attached)' : '';
  const featureClause =
    featureMatches.length > 0
      ? ` Notable features: ${featureMatches.slice(0, 2).join(', ')}.`
      : '';

  const draftText = !title && !description
    ? `${actionVerb} ${colorPrefix}${brandPrefix}${subject}${locationClause}${photoClause}. Please add an item name and review public details before submitting.`
    : `${actionVerb} ${colorPrefix}${brandPrefix}${subject}${locationClause}.${featureClause} Please review public details before sharing any private proof.`;

  const suggestedDescription =
    description.length >= 25
      ? description
      : cleanString(draftText, 500);

  return {
    suggestedCategory,
    suggestedDescription,
    extractedAttributes: {
      itemType: cleanString(itemType, 60),
      brand: cleanString(detectedBrand, 50),
      primaryColor: cleanString(detectedColors[0] || '', 40),
      secondaryColor: cleanString(detectedColors[1] || '', 40),
      distinctiveFeatures: featureMatches,
    },
    aiSource: 'fallback',
    modelUsed: null,
    uncertaintyNote:
      'Generated using non-AI keyword heuristics (Gemini unavailable or unconfigured). Please verify category and details.',
  };
}

/**
 * Normalizes and validates raw Gemini JSON output into the strict intake schema.
 * @param {object} geminiData
 * @param {object} rawInput
 * @param {string} modelUsed
 * @returns {object}
 */
export function normalizeGeminiIntakeResult(geminiData, rawInput, modelUsed) {
  const category = INTAKE_CATEGORIES.includes(geminiData.suggestedCategory)
    ? geminiData.suggestedCategory
    : fallbackAnalyzeItem(rawInput).suggestedCategory;

  const suggestedDescription = cleanString(geminiData.suggestedDescription, 500);
  const attrs =
    geminiData.extractedAttributes && typeof geminiData.extractedAttributes === 'object'
      ? geminiData.extractedAttributes
      : {};

  const rawFeatures = Array.isArray(attrs.distinctiveFeatures)
    ? attrs.distinctiveFeatures
    : [];
  const distinctiveFeatures = rawFeatures
    .map((item) => cleanString(item, 60))
    .filter(Boolean)
    .slice(0, 5);

  return {
    suggestedCategory: category,
    suggestedDescription:
      suggestedDescription || fallbackAnalyzeItem(rawInput).suggestedDescription,
    extractedAttributes: {
      itemType: cleanString(attrs.itemType || rawInput.title || category, 60),
      brand: cleanString(attrs.brand || rawInput.brand || '', 50),
      primaryColor: cleanString(attrs.primaryColor || rawInput.color || '', 40),
      secondaryColor: cleanString(attrs.secondaryColor || '', 40),
      distinctiveFeatures,
    },
    aiSource: 'gemini',
    modelUsed,
    uncertaintyNote: cleanString(
      geminiData.uncertaintyNote ||
        'AI suggestions are assistive drafts only. Review before submitting.',
      200
    ),
  };
}

/**
 * Builds the structured prompt for Gemini multimodal intake analysis.
 * @param {object} input
 * @param {boolean} hasImage
 * @returns {string}
 */
function buildIntakePrompt(input, hasImage) {
  return [
    'You are the Vision & Intake Assistant for Findora, a campus Lost & Found platform.',
    'Analyze the item details' + (hasImage ? ' and attached photograph' : '') + ' and return ONLY valid JSON.',
    `Allowed categories: ${JSON.stringify(INTAKE_CATEGORIES)}`,
    'Rules:',
    '- Never invent personal contact info, email addresses, phone numbers, or secret ownership answers.',
    '- Keep suggestedDescription concise (1-2 sentences, 20-260 chars), factual, and safe for public listing.',
    '- If a field is unknown, use an empty string "" or empty array [].',
    'Required JSON shape:',
    JSON.stringify({
      suggestedCategory: 'One string from Allowed categories',
      suggestedDescription: 'Privacy-safe public description draft',
      extractedAttributes: {
        itemType: 'Specific object type e.g. Insulated Water Bottle',
        brand: 'Brand name if visible or stated, else ""',
        primaryColor: 'Primary color if visible or stated, else ""',
        secondaryColor: 'Secondary color if visible or stated, else ""',
        distinctiveFeatures: ['Up to 5 short visual or physical distinguishing features'],
      },
      uncertaintyNote: 'Brief note if image/text is ambiguous, else ""',
    }),
    'User input:',
    JSON.stringify({
      reportType: cleanString(input.reportType, 10) || 'LOST',
      title: cleanString(input.title, 80),
      category: cleanString(input.category, 50),
      color: cleanString(input.color, 40),
      brand: cleanString(input.brand, 50),
      location: cleanString(input.location, 100),
      publicDescription: cleanString(input.publicDescription, 500),
    }),
  ].join('\n');
}

/**
 * Runs intake analysis using Gemini Flash with automatic non-AI fallback.
 * @param {object} rawInput
 * @param {{
 *   geminiClient?: { generateStructuredJson: Function },
 *   apiKey?: string,
 *   model?: string,
 *   fetchImpl?: typeof fetch,
 *   logger?: { info?: Function, warn?: Function }
 * }} [options]
 * @returns {Promise<object>}
 */
export async function analyzeItemIntake(rawInput = {}, options = {}) {
  const title = cleanString(rawInput.title, 80);
  const description = cleanString(rawInput.publicDescription, 500);

  if (!title && !description && !rawInput.imageBase64) {
    throw new Error('Provide an item name, description, or photo before running intake analysis.');
  }

  const imageCheck = validateIntakeImage(rawInput.imageBase64, rawInput.imageMimeType);
  const client = options.geminiClient || { generateStructuredJson };
  const logger = options.logger || console;

  try {
    const prompt = buildIntakePrompt(rawInput, imageCheck.hasImage);
    const { data, model } = await client.generateStructuredJson({
      prompt,
      imageBase64: imageCheck.base64,
      imageMimeType: imageCheck.mimeType,
      apiKey: options.apiKey,
      model: options.model,
      fetchImpl: options.fetchImpl,
      logger,
    });

    return normalizeGeminiIntakeResult(data, rawInput, model);
  } catch (error) {
    logger?.warn?.('[IntakeAgent] Falling back to non-AI heuristics', {
      reason: error?.code || 'AI_UNAVAILABLE',
      status: error?.status || null,
      detail: sanitizeLogText(error?.message || 'Unknown error', options.apiKey),
    });
    const fallback = fallbackAnalyzeItem(rawInput);
    fallback.fallbackReason = error?.code || 'AI_UNAVAILABLE';
    if (error?.code === 'GEMINI_NOT_CONFIGURED') {
      fallback.uncertaintyNote =
        'Server GEMINI_API_KEY is not configured yet. Showing non-AI local keyword suggestions.';
    } else {
      fallback.uncertaintyNote =
        'Gemini analysis was unavailable; showing non-AI fallback suggestions instead.';
    }
    return fallback;
  }
}
