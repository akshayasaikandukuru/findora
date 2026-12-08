/**
 * @fileoverview Vercel serverless function for POST /api/ai/analyze.
 */

import { handleAnalyzeRequest } from '../../functions/src/services/httpHandlers.js';

/**
 * Handles AI intake analysis requests on Vercel serverless runtime.
 * @param {import('node:http').IncomingMessage & { body?: unknown }} req - Incoming request.
 * @param {import('node:http').ServerResponse & { status?: Function, json?: Function }} res - HTTP response.
 */
export default async function handler(req, res) {
  return handleAnalyzeRequest(req, res);
}
