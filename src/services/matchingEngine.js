/**
 * @fileoverview Explainable Lost & Found Matching Engine (`src/services/matchingEngine.js`).
 *
 * Compares active `LOST` reports strictly against active `FOUND` reports (and vice versa),
 * excluding `RECOVERED` items and reading ONLY `publicReports` fields.
 * Never exposes private clues, hidden details, or contact info, and always presents
 * results as potential (unverified) match suggestions with human-readable reasons.
 */

export const MATCH_WEIGHTS = Object.freeze({
  category: 0.2,
  itemType: 0.2,
  primaryColor: 0.15,
  secondaryColor: 0.05,
  brand: 0.15,
  distinctiveFeatures: 0.1,
  description: 0.08,
  location: 0.07,
});

export const MIN_MATCH_SCORE = 0.35;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'near', 'from', 'that', 'this', 'have',
  'has', 'was', 'were', 'lost', 'found', 'item', 'please', 'left', 'around',
]);

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function tokenize(text) {
  return norm(text)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

function colorsCompatible(a, b) {
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

/**
 * Extracts normalized public attributes safely, tolerating missing fields.
 * @param {object} report
 * @returns {object}
 */
function extractPublicAttributes(report = {}) {
  const ai =
    report && report.aiAttributes && typeof report.aiAttributes === 'object'
      ? report.aiAttributes
      : {};

  return {
    category: norm(report.category),
    title: norm(report.title),
    itemType: norm(ai.itemType || report.title),
    primaryColor: norm(ai.primaryColor || report.color),
    secondaryColor: norm(ai.secondaryColor),
    brand: norm(ai.brand || report.brand),
    description: norm(report.publicDescription),
    location: norm(report.location),
    distinctiveFeatures: Array.isArray(ai.distinctiveFeatures)
      ? ai.distinctiveFeatures.map(norm).filter(Boolean)
      : [],
  };
}

/**
 * Compares two opposite-type public reports and produces a transparent, explainable
 * match assessment.
 * @param {object} sourceReport
 * @param {object} candidateReport
 * @param {Record<string, number>} [weights]
 * @returns {{
 *   rankingScore: number,
 *   matchPercentage: number,
 *   confidenceLabel: string,
 *   matchedAttributes: string[],
 *   mismatchedAttributes: string[],
 *   reasons: string[],
 *   uncertaintyNote: string
 * }}
 */
export function evaluatePotentialMatch(
  sourceReport,
  candidateReport,
  weights = MATCH_WEIGHTS
) {
  const src = extractPublicAttributes(sourceReport);
  const cand = extractPublicAttributes(candidateReport);

  let score = 0;
  const matchedAttributes = [];
  const mismatchedAttributes = [];
  const reasons = [];

  // 1. Category
  if (src.category && cand.category) {
    if (src.category === cand.category) {
      score += weights.category;
      matchedAttributes.push('category');
      reasons.push(`Same category (${candidateReport.category}).`);
    } else {
      mismatchedAttributes.push('category');
    }
  }

  // 2. Item name & extracted itemType overlap
  const srcTypeTokens = new Set([...tokenize(src.title), ...tokenize(src.itemType)]);
  const candTypeTokens = new Set([...tokenize(cand.title), ...tokenize(cand.itemType)]);
  const sharedTypeTokens = [...srcTypeTokens].filter((t) => candTypeTokens.has(t));
  if (sharedTypeTokens.length > 0) {
    const ratio = Math.min(1, sharedTypeTokens.length / Math.max(1, Math.min(srcTypeTokens.size, candTypeTokens.size)));
    score += weights.itemType * ratio;
    matchedAttributes.push('itemType');
    reasons.push(`Similar item name/type (${sharedTypeTokens.slice(0, 3).join(', ')}).`);
  }

  // 3. Primary colour (also check cross-match against secondary colour)
  if (src.primaryColor && cand.primaryColor) {
    if (colorsCompatible(src.primaryColor, cand.primaryColor)) {
      score += weights.primaryColor;
      matchedAttributes.push('primaryColor');
      reasons.push(`Matching colour (${candidateReport.color || cand.primaryColor}).`);
    } else if (
      (cand.secondaryColor && colorsCompatible(src.primaryColor, cand.secondaryColor)) ||
      (src.secondaryColor && colorsCompatible(src.secondaryColor, cand.primaryColor))
    ) {
      score += weights.secondaryColor;
      matchedAttributes.push('secondaryColor');
      reasons.push('Overlapping primary/secondary colours.');
    } else {
      mismatchedAttributes.push('color');
    }
  }

  // 4. Secondary colour
  if (src.secondaryColor && cand.secondaryColor) {
    if (colorsCompatible(src.secondaryColor, cand.secondaryColor)) {
      score += weights.secondaryColor;
      if (!matchedAttributes.includes('secondaryColor')) {
        matchedAttributes.push('secondaryColor');
      }
      reasons.push(`Matching secondary colour (${cand.secondaryColor}).`);
    }
  }

  // 5. Brand (when available on both)
  if (src.brand && cand.brand) {
    if (src.brand === cand.brand) {
      score += weights.brand;
      matchedAttributes.push('brand');
      reasons.push(`Matching brand (${candidateReport.brand || cand.brand}).`);
    } else {
      mismatchedAttributes.push('brand');
    }
  }

  // 6. Distinctive features (symmetrical check between AI cues and descriptions)
  const srcFeatureTokens = new Set(src.distinctiveFeatures.flatMap(tokenize));
  const candFeatureTokens = new Set(cand.distinctiveFeatures.flatMap(tokenize));
  const srcDescTokenSet = new Set(tokenize(src.description));
  const candDescTokenSet = new Set(tokenize(cand.description));

  const sharedFeatures = [
    ...new Set([
      ...[...srcFeatureTokens].filter((t) => candFeatureTokens.has(t) || candDescTokenSet.has(t)),
      ...[...candFeatureTokens].filter((t) => srcFeatureTokens.has(t) || srcDescTokenSet.has(t)),
    ]),
  ];
  if (sharedFeatures.length > 0) {
    score += weights.distinctiveFeatures;
    matchedAttributes.push('distinctiveFeatures');
    reasons.push(`Shared distinguishing cues (${sharedFeatures.slice(0, 3).join(', ')}).`);
  }

  // 7. Public description keyword overlap
  const sharedDesc = [...srcDescTokenSet].filter((t) => candDescTokenSet.has(t));
  if (sharedDesc.length > 0) {
    const descRatio = Math.min(1, sharedDesc.length / 3);
    score += weights.description * descRatio;
    matchedAttributes.push('description');
    reasons.push(`Similar description details (${sharedDesc.slice(0, 3).join(', ')}).`);
  }

  // 8. Campus location overlap
  const srcLocTokens = new Set(tokenize(src.location));
  const candLocTokens = tokenize(cand.location);
  if (candLocTokens.some((t) => srcLocTokens.has(t))) {
    score += weights.location;
    matchedAttributes.push('location');
    reasons.push(`Nearby campus location (${candidateReport.location}).`);
  }

  const rankingScore = Number(Math.min(1, score).toFixed(2));
  const matchPercentage = Math.round(rankingScore * 100);
  const confidenceLabel =
    rankingScore >= 0.65
      ? 'Strong Potential Match'
      : rankingScore >= 0.45
        ? 'Moderate Potential Match'
        : 'Possible Match';

  return {
    rankingScore,
    matchPercentage,
    confidenceLabel,
    matchedAttributes,
    mismatchedAttributes,
    reasons:
      reasons.length > 0
        ? reasons
        : ['Limited public attribute overlap.'],
    uncertaintyNote:
      'Suggested from public report attributes only. Not confirmed by AI or verified ownership.',
  };
}

/**
 * Finds ranked potential matches for an active LOST or FOUND report.
 * Only compares LOST <-> FOUND, excludes RECOVERED reports, and prevents weak
 * single-category-only matches from appearing as false positives.
 *
 * @param {object} targetReport
 * @param {Array<object>} allReports
 * @param {{ minScore?: number, limit?: number }} [options]
 * @returns {Array<object>}
 */
export function findPotentialMatches(targetReport, allReports = [], options = {}) {
  if (!targetReport || !Array.isArray(allReports)) {
    return [];
  }

  if (targetReport.status === 'RECOVERED') {
    return [];
  }

  const oppositeType =
    targetReport.reportType === 'LOST'
      ? 'FOUND'
      : targetReport.reportType === 'FOUND'
        ? 'LOST'
        : null;

  if (!oppositeType) {
    return [];
  }

  const minScore = typeof options.minScore === 'number' ? options.minScore : MIN_MATCH_SCORE;
  const limit = typeof options.limit === 'number' ? options.limit : 5;

  const matches = [];
  for (const candidate of allReports) {
    if (!candidate || typeof candidate !== 'object') continue;
    if (candidate.id && targetReport.id && candidate.id === targetReport.id) continue;
    if (candidate.reportType !== oppositeType) continue;
    if (candidate.status === 'RECOVERED') continue;

    const evaluation = evaluatePotentialMatch(targetReport, candidate);
    if (evaluation.rankingScore < minScore) continue;
    // Require at least two matching signals (avoid matching purely on broad category alone)
    if (evaluation.matchedAttributes.length < 2) continue;

    matches.push({
      candidateId: candidate.id,
      candidateTitle: candidate.title,
      candidateType: candidate.reportType,
      candidateLocation: candidate.location || '',
      candidateReport: candidate,
      ...evaluation,
      matchStatus: 'MATCH_PENDING',
    });
  }

  matches.sort((a, b) => b.rankingScore - a.rankingScore);
  return matches.slice(0, limit);
}
