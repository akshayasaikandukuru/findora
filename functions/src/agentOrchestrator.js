/**
 * @fileoverview Lightweight orchestrator coordinating Findora's server-side modules.
 *
 * Milestone 2 coordinates:
 * - `intakeAgent.js` (Gemini Vision & Intake analysis + non-AI fallback)
 * - `matchingAgent.js` (Milestone 3 matching preparation & pre-ranking)
 *
 * Milestone 3+ will activate `verificationAgent.js` and `recoveryService.js`.
 */

import { analyzeItemIntake } from './agents/intakeAgent.js';
import { rankCandidateMatches } from './agents/matchingAgent.js';

/**
 * Creates a structured audit log entry for an agent orchestration action.
 * @param {string} agentName
 * @param {string} action
 * @param {string} status
 * @param {Record<string, unknown>} [details]
 * @returns {object}
 */
export function createAuditEntry(agentName, action, status, details = {}) {
  return {
    agentName,
    action,
    status,
    details,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Coordinates Vision & Intake analysis for a draft or submitted report.
 * @param {object} input
 * @param {{ geminiClient?: object, apiKey?: string, model?: string, auditLog?: Array<object> }} [options]
 * @returns {Promise<{ analysis: object, auditEntry: object }>}
 */
export async function runIntakeAnalysis(input, options = {}) {
  const analysis = await analyzeItemIntake(input, options);
  const auditEntry = createAuditEntry(
    'intakeAgent',
    'ANALYZE_ITEM_INTAKE',
    analysis.aiSource === 'gemini' ? 'AI_COMPLETED' : 'FALLBACK_USED',
    {
      suggestedCategory: analysis.suggestedCategory,
      aiSource: analysis.aiSource,
      modelUsed: analysis.modelUsed || null,
      fallbackReason: analysis.fallbackReason || null,
    }
  );

  if (Array.isArray(options.auditLog)) {
    options.auditLog.push(auditEntry);
  }

  return { analysis, auditEntry };
}

/**
 * Prepares ranked candidate matches for Milestone 3 integration.
 * @param {object} targetReport
 * @param {Array<object>} candidateReports
 * @param {{ minScore?: number, limit?: number, semanticScorer?: Function, auditLog?: Array<object> }} [options]
 * @returns {Promise<{ candidates: Array<object>, auditEntry: object }>}
 */
export async function prepareMatchCandidates(targetReport, candidateReports, options = {}) {
  const candidates = await rankCandidateMatches(targetReport, candidateReports, options);
  const auditEntry = createAuditEntry(
    'matchingAgent',
    'PREPARE_CANDIDATE_MATCHES',
    'COMPLETED',
    {
      targetReportId: targetReport?.id || null,
      candidateCount: candidates.length,
    }
  );

  if (Array.isArray(options.auditLog)) {
    options.auditLog.push(auditEntry);
  }

  return { candidates, auditEntry };
}
