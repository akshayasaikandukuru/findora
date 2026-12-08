/**
 * @fileoverview Vercel serverless function for GET /api/health.
 */

import { handleHealthRequest } from '../functions/src/services/httpHandlers.js';

/**
 * Handles health check requests on Vercel serverless runtime.
 * @param {import('node:http').IncomingMessage & { body?: unknown }} req - Incoming request.
 * @param {import('node:http').ServerResponse & { status?: Function, json?: Function }} res - HTTP response.
 */
export default async function handler(req, res) {
  return handleHealthRequest(req, res);
}
