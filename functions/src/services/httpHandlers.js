/**
 * @fileoverview Shared HTTP request handlers for both local `scripts/localServer.js` and
 * Vercel Serverless Functions (`api/health.js`, `api/ai/analyze.js`).
 *
 * Supports both pre-parsed `req.body` (Vercel Node.js runtime) and raw
 * incoming JSON streams (local Node `http.Server` and `node:test`).
 */

import { runIntakeAnalysis } from '../agentOrchestrator.js';
import {
  isGeminiConfigured,
  resolveGeminiModel,
} from './geminiService.js';

export const MAX_REQUEST_BYTES = 3 * 1024 * 1024; // 3 MB limit for JSON + compressed base64 image

/**
 * Writes a JSON response with no-store caching headers using standard Node HTTP APIs.
 * @param {import('node:http').ServerResponse} res
 * @param {number} statusCode
 * @param {object} payload
 */
export function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  if (statusCode === 413) {
    headers.Connection = 'close';
  }
  res.writeHead(statusCode, headers);
  res.end(body);
}

/**
 * Parses and validates a JSON object body from either Vercel's pre-parsed `req.body`
 * or a raw Node `IncomingMessage` stream, enforcing a strict 3 MB byte cap.
 * @param {import('node:http').IncomingMessage & { body?: unknown }} req
 * @returns {Promise<object>}
 */
export async function readJsonBody(req) {
  let preParsedBody;
  if (req) {
    try {
      preParsedBody = req.body;
    } catch {
      const err = new Error('Invalid JSON request body.');
      err.statusCode = 400;
      throw err;
    }
  }

  if (preParsedBody !== undefined && preParsedBody !== null) {
    let parsed = preParsedBody;

    if (Buffer.isBuffer(parsed)) {
      if (parsed.length > MAX_REQUEST_BYTES) {
        const err = new Error('Request payload exceeds the 3 MB limit.');
        err.statusCode = 413;
        throw err;
      }
      const raw = parsed.toString('utf8');
      try {
        parsed = raw ? JSON.parse(raw) : {};
      } catch {
        const err = new Error('Invalid JSON request body.');
        err.statusCode = 400;
        throw err;
      }
    } else if (typeof parsed === 'string') {
      if (Buffer.byteLength(parsed, 'utf8') > MAX_REQUEST_BYTES) {
        const err = new Error('Request payload exceeds the 3 MB limit.');
        err.statusCode = 413;
        throw err;
      }
      try {
        parsed = parsed ? JSON.parse(parsed) : {};
      } catch {
        const err = new Error('Invalid JSON request body.');
        err.statusCode = 400;
        throw err;
      }
    } else if (typeof parsed === 'object' && !Array.isArray(parsed)) {
      const approxBytes = Buffer.byteLength(JSON.stringify(parsed), 'utf8');
      if (approxBytes > MAX_REQUEST_BYTES) {
        const err = new Error('Request payload exceeds the 3 MB limit.');
        err.statusCode = 413;
        throw err;
      }
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('Request body must be a JSON object.');
      err.statusCode = 400;
      throw err;
    }

    return parsed;
  }

  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let totalBytes = 0;
    let tooLarge = false;

    req.on('data', (chunk) => {
      if (tooLarge) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_REQUEST_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        req.resume();
        const err = new Error('Request payload exceeds the 3 MB limit.');
        err.statusCode = 413;
        rejectBody(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('Request body must be a JSON object.');
          err.statusCode = 400;
          rejectBody(err);
          return;
        }
        resolveBody(parsed);
      } catch {
        const err = new Error('Invalid JSON request body.');
        err.statusCode = 400;
        rejectBody(err);
      }
    });

    req.on('error', (err) => {
      if (!tooLarge) {
        rejectBody(err);
      }
    });
  });
}

/**
 * Handles `GET /api/health` (and `HEAD`) without exposing secrets.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 */
export function handleHealthRequest(req, res) {
  const method = req?.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    geminiConfigured: isGeminiConfigured(),
    model: resolveGeminiModel(),
  });
}

/**
 * Handles `POST /api/ai/analyze` for both local Node and Vercel serverless runtimes.
 * @param {import('node:http').IncomingMessage & { body?: unknown }} req
 * @param {import('node:http').ServerResponse} res
 * @param {{ intakeRunner?: Function, logger?: { info?: Function, warn?: Function } }} [options]
 * @returns {Promise<void>}
 */
export async function handleAnalyzeRequest(req, res, options = {}) {
  const method = req?.method || 'POST';
  if (method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
    return;
  }

  const intakeRunner = options.intakeRunner || runIntakeAnalysis;
  const logger = options.logger || console;
  const startedAt = Date.now();

  try {
    const body = await readJsonBody(req);
    logger?.info?.('[Findora API] POST /api/ai/analyze received', {
      reportType: body.reportType === 'FOUND' ? 'FOUND' : 'LOST',
      hasImage: Boolean(body.imageBase64),
      titleLength: typeof body.title === 'string' ? body.title.trim().length : 0,
      descriptionLength:
        typeof body.publicDescription === 'string'
          ? body.publicDescription.trim().length
          : 0,
    });

    const { analysis } = await intakeRunner(body, { logger });
    logger?.info?.('[Findora API] POST /api/ai/analyze completed', {
      aiSource: analysis.aiSource,
      modelUsed: analysis.modelUsed || null,
      suggestedCategory: analysis.suggestedCategory,
      fallbackReason: analysis.fallbackReason || null,
      durationMs: Date.now() - startedAt,
    });
    sendJson(res, 200, { ok: true, analysis });
  } catch (err) {
    const statusCode = err?.statusCode || 400;
    logger?.warn?.('[Findora API] POST /api/ai/analyze failed', {
      statusCode,
      error: err?.message || 'Unable to analyze item intake.',
    });
    sendJson(res, statusCode, {
      ok: false,
      error: err?.message || 'Unable to analyze item intake.',
    });
  }
}
