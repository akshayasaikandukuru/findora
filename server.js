/**
 * @fileoverview Zero-dependency local development & AI API bridge server.
 *
 * Serves Findora's static frontend (`index.html`, `src/`) and exposes trusted
 * local endpoints (`/api/health`, `/api/ai/analyze`) that execute server-side
 * Gemini calls using environment variables from `.env` without ever exposing
 * `GEMINI_API_KEY` to browser code or requiring Blaze Cloud Functions.
 */

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, normalize, resolve } from 'node:path';

import { runIntakeAnalysis } from './functions/src/agentOrchestrator.js';
import {
  isGeminiConfigured,
  loadLocalEnv,
  resolveGeminiModel,
} from './functions/src/services/geminiService.js';

const MAX_REQUEST_BYTES = 3 * 1024 * 1024; // 3 MB limit for JSON + compressed base64 image

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
});

function sendJson(res, statusCode, payload) {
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
 * Reads and parses a JSON request body with strict byte-size enforcement.
 * @param {http.IncomingMessage} req
 * @returns {Promise<object>}
 */
function readJsonBody(req) {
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
 * Resolves a safe static asset path strictly restricted to `index.html` and `src/`.
 * @param {string} rootDir
 * @param {string} urlPath
 * @returns {string|null}
 */
export function resolveStaticPath(rootDir, urlPath) {
  const cleanUrl = (urlPath || '/').split('?')[0];
  const relative = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
  const normalized = normalize(relative).replace(/^(\.\.[/\\])+/, '');

  const isAllowed =
    normalized === 'index.html' ||
    normalized.startsWith('src\\') ||
    normalized.startsWith('src/');

  if (!isAllowed) return null;

  const fullPath = resolve(rootDir, normalized);
  if (!fullPath.startsWith(resolve(rootDir))) {
    return null;
  }
  return fullPath;
}

/**
 * Creates the HTTP request handler (exported for unit/integration testing).
 * @param {{ rootDir?: string, intakeRunner?: Function }} [options]
 * @returns {http.RequestListener}
 */
export function createRequestHandler(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const intakeRunner = options.intakeRunner || runIntakeAnalysis;
  const logger = options.logger || console;

  return async (req, res) => {
    const method = req.method || 'GET';
    const urlPath = (req.url || '/').split('?')[0];

    if (method === 'GET' && urlPath === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        geminiConfigured: isGeminiConfigured(),
        model: resolveGeminiModel(),
      });
      return;
    }

    if (method === 'POST' && urlPath === '/api/ai/analyze') {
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
      return;
    }

    if (urlPath.startsWith('/api/')) {
      sendJson(res, 404, { ok: false, error: 'API endpoint not found.' });
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
      return;
    }

    const filePath = resolveStaticPath(rootDir, urlPath);
    if (!filePath) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    try {
      const info = await stat(filePath);
      if (!info.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const content = await readFile(filePath);
      const ext = extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      });
      res.end(method === 'HEAD' ? undefined : content);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
  };
}

// Start server only when executed directly as main entrypoint
const isMainModule =
  process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

if (isMainModule) {
  loadLocalEnv();
  const port = Number(process.env.PORT) || 5173;
  const server = http.createServer(createRequestHandler());
  server.listen(port, '127.0.0.1', () => {
    const aiStatus = isGeminiConfigured()
      ? `Gemini enabled (${resolveGeminiModel()})`
      : 'GEMINI_API_KEY not set (non-AI fallback active)';
    console.log(`Findora local server running at http://127.0.0.1:${port} — ${aiStatus}`);
  });
}
