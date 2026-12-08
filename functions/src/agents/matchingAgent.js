/**
 * @fileoverview Detective Matching Agent (`functions/src/agents/matchingAgent.js`).
 *
 * Compares active LOST reports against active FOUND reports (and vice versa),
 * excluding RECOVERED items and returning transparent match scores, matched/mismatched
 * attributes, human-readable reasons, and uncertainty notes.
 *
 * Explainable AI Contract (AGENTS.md Rule 6):
 * - Never present `rankingScore` alone or as verified ownership.
 * - Always surface `matchedAttributes`, `mismatchedAttributes`, `reasons`, and `uncertaintyNote`.
 */

import {
  evaluatePotentialMatch,
  findPotentialMatches,
  MATCH_WEIGHTS,
} from '../../../src/services/matchingEngine.js';

export const DEFAULT_MATCH_WEIGHTS = MATCH_WEIGHTS;

/**
 * Computes explainable attribute overlap between two opposite-type reports.
 * @param {object} sourceReport
 * @param {object} candidateReport
 * @param {Record<string, number>} [weights]
 */
export function compareReportAttributes(
  sourceReport,
  candidateReport,
  weights = DEFAULT_MATCH_WEIGHTS
) {
  return evaluatePotentialMatch(sourceReport, candidateReport, weights);
}

/**
 * Ranks opposite-type active reports for a target report.
 * Supports optional Milestone 3+ semantic scorer with graceful deterministic fallback.
 * @param {object} targetReport
 * @param {Array<object>} candidateReports
 * @param {{ minScore?: number, limit?: number, semanticScorer?: Function }} [options]
 * @returns {Promise<Array<object>>}
 */
export async function rankCandidateMatches(targetReport, candidateReports = [], options = {}) {
  const topCandidates = findPotentialMatches(targetReport, candidateReports, options);

  if (typeof options.semanticScorer === 'function' && topCandidates.length > 0) {
    try {
      return await options.semanticScorer(targetReport, topCandidates);
    } catch {
      return topCandidates;
    }
  }

  return topCandidates;
}
