/**
 * @fileoverview Zero-dependency local development & AI API bridge server.
 *
 * Serves Findora's static frontend (`index.html`, `src/`) and exposes trusted
 * local endpoints (`/api/health`, `/api/ai/analyze`) using the exact same
 * shared HTTP handlers deployed to Vercel (`api/health.js`, `api/ai/analyze.js`).
 */

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, normalize, resolve } from 'node:path';

import {
  isGeminiConfigured,
  loadLocalEnv,
  resolveGeminiModel,
} from '../functions/src/services/geminiService.js';
import {
  handleAnalyzeRequest,
  handleHealthRequest,
  sendJson,
} from '../functions/src/services/httpHandlers.js';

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
 * @param {{ rootDir?: string, intakeRunner?: Function, logger?: object }} [options]
 * @returns {http.RequestListener}
 */
export function createRequestHandler(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const intakeRunner = options.intakeRunner;
  const logger = options.logger || console;

  return async (req, res) => {
    const method = req.method || 'GET';
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/api/health') {
      handleHealthRequest(req, res);
      return;
    }

    if (urlPath === '/api/ai/analyze') {
      await handleAnalyzeRequest(req, res, { intakeRunner, logger });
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
  process.argv[1] &&
  resolve(process.argv[1]) ===
    resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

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
