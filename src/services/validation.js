/**
 * @fileoverview Pure validation, normalization, payload-separation, and filtering
 * helpers for Findora reports and image uploads.
 * Runs identically in browser ES modules and Node.js (`node --test`).
 */

export const REPORT_TYPES = Object.freeze(['LOST', 'FOUND']);
export const REPORT_STATUSES = Object.freeze(['LOST', 'FOUND', 'RECOVERED']);

export const ITEM_CATEGORIES = Object.freeze([
  'Electronics',
  'Keys & Cards',
  'Bags & Wallets',
  'Clothing & Accessories',
  'Books & Stationery',
  'ID & Documents',
  'Water Bottles & Personal',
  'Other',
]);

export const ALLOWED_IMAGE_MIME_TYPES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB strict upper bound
export const TARGET_COMPRESSED_IMAGE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB target

export const FIELD_LIMITS = Object.freeze({
  titleMin: 3,
  titleMax: 80,
  colorMin: 2,
  colorMax: 40,
  brandMax: 50,
  publicDescriptionMin: 10,
  publicDescriptionMax: 500,
  locationMin: 2,
  locationMax: 100,
  hiddenDetailsMin: 5,
  hiddenDetailsMax: 500,
  privateCluesMax: 300,
  contactInfoMin: 5,
  contactInfoMax: 120,
});

/**
 * Normalizes a single-line text input by trimming and collapsing repeated whitespace.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeText(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Inspects initial file bytes to verify whether a binary payload matches JPEG, PNG, or WebP.
 * Prevents spoofed file extensions or MIME headers.
 * @param {Uint8Array} bytes
 * @returns {'image/jpeg'|'image/png'|'image/webp'|null}
 */
export function detectImageSignature(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" .... "WEBP"
  const isRiff =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46;
  const isWebp =
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;

  if (isRiff && isWebp) {
    return 'image/webp';
  }

  return null;
}

/**
 * Validates raw selected image metadata and binary signature before processing.
 * @param {{ name?: string, type?: string, size?: number, headerBytes?: Uint8Array }} fileInfo
 * @returns {{ valid: boolean, detectedMime: string|null, error: string|null }}
 */
export function validateSelectedImage(fileInfo) {
  if (!fileInfo || typeof fileInfo !== 'object') {
    return { valid: false, detectedMime: null, error: 'No image file provided.' };
  }

  const declaredType = typeof fileInfo.type === 'string' ? fileInfo.type.toLowerCase() : '';
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(declaredType)) {
    return {
      valid: false,
      detectedMime: null,
      error: 'Only JPEG, PNG, and WebP images are supported.',
    };
  }

  if (typeof fileInfo.size !== 'number' || fileInfo.size <= 0) {
    return {
      valid: false,
      detectedMime: null,
      error: 'The selected image file appears to be empty.',
    };
  }

  // Reject absurdly huge raw files (> 25 MB) before attempting canvas decoding.
  if (fileInfo.size > 25 * 1024 * 1024) {
    return {
      valid: false,
      detectedMime: null,
      error: 'Please choose an image smaller than 25 MB before compression.',
    };
  }

  if (fileInfo.headerBytes) {
    const detected = detectImageSignature(fileInfo.headerBytes);
    if (!detected) {
      return {
        valid: false,
        detectedMime: null,
        error: 'The file content does not match a valid JPEG, PNG, or WebP image.',
      };
    }
    if (detected !== declaredType) {
      return {
        valid: false,
        detectedMime: detected,
        error: `Image file content (${detected}) does not match its declared type (${declaredType}).`,
      };
    }
    return { valid: true, detectedMime: detected, error: null };
  }

  return { valid: true, detectedMime: declaredType, error: null };
}

/**
 * Validates all user-supplied fields for creating a Lost or Found report.
 * @param {Record<string, unknown>} rawInput
 * @returns {{ valid: boolean, errors: Record<string, string>, sanitized: object }}
 */
export function validateReportInput(rawInput) {
  const input = rawInput && typeof rawInput === 'object' ? rawInput : {};
  const errors = {};

  const reportType = typeof input.reportType === 'string' ? input.reportType.trim().toUpperCase() : '';
  if (!REPORT_TYPES.includes(reportType)) {
    errors.reportType = 'Please choose whether this item is LOST or FOUND.';
  }

  const title = normalizeText(input.title);
  if (title.length < FIELD_LIMITS.titleMin || title.length > FIELD_LIMITS.titleMax) {
    errors.title = `Item name must be between ${FIELD_LIMITS.titleMin} and ${FIELD_LIMITS.titleMax} characters.`;
  }

  const category = normalizeText(input.category);
  if (!ITEM_CATEGORIES.includes(category)) {
    errors.category = 'Please select a valid item category.';
  }

  const color = normalizeText(input.color);
  if (color.length < FIELD_LIMITS.colorMin || color.length > FIELD_LIMITS.colorMax) {
    errors.color = `Colour must be between ${FIELD_LIMITS.colorMin} and ${FIELD_LIMITS.colorMax} characters.`;
  }

  const brand = normalizeText(input.brand);
  if (brand.length > FIELD_LIMITS.brandMax) {
    errors.brand = `Brand must be ${FIELD_LIMITS.brandMax} characters or fewer.`;
  }

  const publicDescription = normalizeText(input.publicDescription);
  if (
    publicDescription.length < FIELD_LIMITS.publicDescriptionMin ||
    publicDescription.length > FIELD_LIMITS.publicDescriptionMax
  ) {
    errors.publicDescription = `Public description must be between ${FIELD_LIMITS.publicDescriptionMin} and ${FIELD_LIMITS.publicDescriptionMax} characters.`;
  }

  const location = normalizeText(input.location);
  if (location.length < FIELD_LIMITS.locationMin || location.length > FIELD_LIMITS.locationMax) {
    errors.location = `Location must be between ${FIELD_LIMITS.locationMin} and ${FIELD_LIMITS.locationMax} characters.`;
  }

  const occurredAtRaw = typeof input.occurredAt === 'string' ? input.occurredAt.trim() : '';
  const parsedDate = occurredAtRaw ? new Date(occurredAtRaw) : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime())) {
    errors.occurredAt = 'Please enter a valid date and time.';
  } else if (parsedDate.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
    errors.occurredAt = 'Date and time cannot be more than 24 hours in the future.';
  }

  const hiddenDetails = normalizeText(input.hiddenDetails);
  if (
    hiddenDetails.length < FIELD_LIMITS.hiddenDetailsMin ||
    hiddenDetails.length > FIELD_LIMITS.hiddenDetailsMax
  ) {
    errors.hiddenDetails = `Private identifying details must be between ${FIELD_LIMITS.hiddenDetailsMin} and ${FIELD_LIMITS.hiddenDetailsMax} characters.`;
  }

  const privateClues = normalizeText(input.privateClues);
  if (privateClues.length > FIELD_LIMITS.privateCluesMax) {
    errors.privateClues = `Private verification clues must be ${FIELD_LIMITS.privateCluesMax} characters or fewer.`;
  }

  const contactInfo = normalizeText(input.contactInfo);
  if (
    contactInfo.length < FIELD_LIMITS.contactInfoMin ||
    contactInfo.length > FIELD_LIMITS.contactInfoMax
  ) {
    errors.contactInfo = `Contact information must be between ${FIELD_LIMITS.contactInfoMin} and ${FIELD_LIMITS.contactInfoMax} characters.`;
  }

  const hasPhoto = Boolean(input.hasPhoto);
  const aiAttributes = sanitizeAiAttributes(input.aiAttributes);

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    sanitized: {
      reportType,
      title,
      category,
      color,
      brand,
      publicDescription,
      location,
      occurredAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : '',
      hiddenDetails,
      privateClues,
      contactInfo,
      hasPhoto,
      aiAttributes,
    },
  };
}

/**
 * Sanitizes optional non-sensitive AI intake attributes for public storage and Milestone 3 matching.
 * @param {unknown} rawAttrs
 * @returns {object|null}
 */
export function sanitizeAiAttributes(rawAttrs) {
  if (!rawAttrs || typeof rawAttrs !== 'object' || Array.isArray(rawAttrs)) {
    return null;
  }

  const features = Array.isArray(rawAttrs.distinctiveFeatures)
    ? rawAttrs.distinctiveFeatures
        .map((item) => normalizeText(item).slice(0, 60))
        .filter(Boolean)
        .slice(0, 5)
    : [];

  const analysisSource = rawAttrs.analysisSource === 'gemini' ? 'gemini' : 'fallback';

  return {
    itemType: normalizeText(rawAttrs.itemType).slice(0, 60),
    brand: normalizeText(rawAttrs.brand).slice(0, 50),
    primaryColor: normalizeText(rawAttrs.primaryColor).slice(0, 40),
    secondaryColor: normalizeText(rawAttrs.secondaryColor).slice(0, 40),
    distinctiveFeatures: features,
    analysisSource,
  };
}

/**
 * Splits validated report data into strictly separated public and private payloads.
 * Guarantees sensitive details and contact info never enter `publicReports`.
 * @param {object} sanitized
 * @param {string} uid
 * @param {string} timestamp
 * @returns {{ publicReport: object, privateReport: object }}
 */
export function buildReportPayloads(sanitized, uid, timestamp) {
  if (typeof uid !== 'string' || !uid.trim()) {
    throw new Error('An authenticated user ID is required to build report payloads.');
  }

  const publicReport = {
    reportType: sanitized.reportType,
    title: sanitized.title,
    category: sanitized.category,
    color: sanitized.color,
    brand: sanitized.brand || '',
    publicDescription: sanitized.publicDescription,
    location: sanitized.location,
    occurredAt: sanitized.occurredAt,
    status: sanitized.reportType, // Initial status is LOST or FOUND
    creatorUid: uid,
    createdAt: timestamp,
    updatedAt: timestamp,
    hasPhoto: Boolean(sanitized.hasPhoto),
  };

  if (sanitized.aiAttributes) {
    publicReport.aiAttributes = sanitized.aiAttributes;
  }

  const privateReport = {
    ownerUid: uid,
    contactInfo: sanitized.contactInfo,
    hiddenDetails: sanitized.hiddenDetails,
    privateClues: sanitized.privateClues || '',
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  return { publicReport, privateReport };
}

/**
 * Filters public reports by search query, category, and report type/status.
 * @param {Array<object>} reports
 * @param {{ query?: string, category?: string, type?: string }} filters
 * @returns {Array<object>}
 */
export function filterReports(reports, filters = {}) {
  if (!Array.isArray(reports)) {
    return [];
  }

  const queryText = normalizeText(filters.query || '').toLowerCase();
  const category = filters.category && filters.category !== 'ALL' ? filters.category : null;
  const type = filters.type && filters.type !== 'ALL' ? filters.type : null;

  return reports.filter((report) => {
    if (!report || typeof report !== 'object') {
      return false;
    }

    if (type) {
      if (type === 'RECOVERED') {
        if (report.status !== 'RECOVERED') return false;
      } else if (report.reportType !== type) {
        return false;
      }
    }

    if (category && report.category !== category) {
      return false;
    }

    if (queryText) {
      const searchable = [
        report.title,
        report.publicDescription,
        report.brand,
        report.color,
        report.location,
        report.category,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      if (!searchable.includes(queryText)) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Computes dashboard summary counts across all public reports.
 * @param {Array<object>} reports
 * @returns {{ lostCount: number, foundCount: number, recoveredCount: number }}
 */
export function computeSummaryCounts(reports) {
  const counts = { lostCount: 0, foundCount: 0, recoveredCount: 0 };
  if (!Array.isArray(reports)) {
    return counts;
  }

  for (const report of reports) {
    if (!report || typeof report !== 'object') continue;
    if (report.status === 'RECOVERED') {
      counts.recoveredCount += 1;
    } else if (report.status === 'LOST' || report.reportType === 'LOST') {
      counts.lostCount += 1;
    } else if (report.status === 'FOUND' || report.reportType === 'FOUND') {
      counts.foundCount += 1;
    }
  }

  return counts;
}
