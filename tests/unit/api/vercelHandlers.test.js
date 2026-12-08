import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import healthHandler from '../../../api/health.js';
import analyzeHandler from '../../../api/ai/analyze.js';
import {
  MAX_REQUEST_BYTES,
  handleAnalyzeRequest,
  readJsonBody,
} from '../../../functions/src/services/httpHandlers.js';

const ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
);

function createMockResponse() {
  let statusCode = 200;
  let headers = {};
  let rawBody = '';

  return {
    writeHead(code, nextHeaders = {}) {
      statusCode = code;
      headers = { ...headers, ...nextHeaders };
    },
    end(chunk = '') {
      rawBody += chunk ? String(chunk) : '';
    },
    get statusCode() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
    json() {
      return JSON.parse(rawBody || '{}');
    },
    get rawBody() {
      return rawBody;
    },
  };
}

test('api/health default handler responds 200 without leaking secrets and rejects POST', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'super-secret-test-key';

  try {
    const resGet = createMockResponse();
    await healthHandler({ method: 'GET' }, resGet);
    assert.equal(resGet.statusCode, 200);
    assert.equal(resGet.headers['Cache-Control'], 'no-store');
    const payload = resGet.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.geminiConfigured, true);
    assert.equal(typeof payload.model, 'string');
    assert.ok(!resGet.rawBody.includes('super-secret-test-key'));

    const resPost = createMockResponse();
    await healthHandler({ method: 'POST' }, resPost);
    assert.equal(resPost.statusCode, 405);
    assert.equal(resPost.json().ok, false);
  } finally {
    if (prevKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }
});

test('api/ai/analyze default handler accepts Vercel pre-parsed object body and falls back safely without API key', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    const res = createMockResponse();
    await analyzeHandler(
      {
        method: 'POST',
        body: {
          reportType: 'LOST',
          title: 'Black Laptop Backpack',
          publicDescription: 'Left black Dell laptop bag near Library quiet zone',
          location: 'Central Library',
        },
      },
      res,
    );

    assert.equal(res.statusCode, 200);
    const data = res.json();
    assert.equal(data.ok, true);
    assert.equal(data.analysis.aiSource, 'fallback');
    assert.equal(data.analysis.suggestedCategory, 'Bags & Wallets');
    assert.equal(typeof data.analysis.extractedAttributes, 'object');
    assert.equal(data.analysis.extractedAttributes.primaryColor, 'Black');
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }
});

test('readJsonBody handles pre-parsed string and Buffer bodies and rejects malformed or oversized inputs', async () => {
  const fromString = await readJsonBody({
    body: JSON.stringify({ title: 'Silver Keychain', reportType: 'FOUND' }),
  });
  assert.equal(fromString.title, 'Silver Keychain');

  const fromBuffer = await readJsonBody({
    body: Buffer.from(JSON.stringify({ title: 'Blue Bottle', reportType: 'LOST' })),
  });
  assert.equal(fromBuffer.title, 'Blue Bottle');

  await assert.rejects(
    () => readJsonBody({ body: '{"broken":' }),
    (err) => err.statusCode === 400,
  );

  await assert.rejects(
    () => readJsonBody({ body: ['not-an-object'] }),
    (err) => err.statusCode === 400,
  );

  await assert.rejects(
    () =>
      readJsonBody({
        body: { title: 'Big', imageBase64: 'a'.repeat(MAX_REQUEST_BYTES + 128) },
      }),
    (err) => err.statusCode === 413,
  );
});

test('handleAnalyzeRequest rejects non-POST methods and oversized pre-parsed Vercel requests cleanly', async () => {
  const getRes = createMockResponse();
  await handleAnalyzeRequest({ method: 'GET' }, getRes, { logger: null });
  assert.equal(getRes.statusCode, 405);
  assert.equal(getRes.json().ok, false);

  const largeRes = createMockResponse();
  await handleAnalyzeRequest(
    {
      method: 'POST',
      body: { publicDescription: 'x'.repeat(MAX_REQUEST_BYTES + 64) },
    },
    largeRes,
    { logger: null },
  );
  assert.equal(largeRes.statusCode, 413);
  assert.equal(largeRes.headers.Connection, 'close');
  assert.equal(largeRes.json().ok, false);

  const getterErrReq = {
    method: 'POST',
    get body() {
      throw new Error('Malformed JSON in Vercel getter');
    },
  };
  const malformedRes = createMockResponse();
  await handleAnalyzeRequest(getterErrReq, malformedRes, { logger: null });
  assert.equal(malformedRes.statusCode, 400);
  assert.equal(malformedRes.json().ok, false);
});

test('vercel.json, .vercelignore, and absence of root server.js prevent Vercel entrypoint hijacking', async () => {
  let rootServerExists = true;
  try {
    await fs.access(path.join(ROOT_DIR, 'server.js'));
  } catch {
    rootServerExists = false;
  }
  assert.equal(rootServerExists, false, 'Root server.js must not exist so Vercel serves static CDN + api/*');
  await fs.access(path.join(ROOT_DIR, 'scripts', 'localServer.js'));

  const vercelJson = JSON.parse(
    await fs.readFile(path.join(ROOT_DIR, 'vercel.json'), 'utf8'),
  );
  assert.equal(vercelJson.framework, null);
  assert.equal(vercelJson.functions['api/ai/analyze.js'].maxDuration, 30);

  const blockMatchers = vercelJson.routes
    .filter((route) => route.status === 403 && route.src)
    .map((route) => new RegExp(route.src));

  const mustBlock = [
    '/scripts/localServer.js',
    '/functions/src/services/geminiService.js',
    '/tests/unit/api/vercelHandlers.test.js',
    '/package.json',
    '/firestore.rules',
    '/AGENTS.md',
    '/README.md',
    '/.env',
    '/.gitignore',
  ];
  for (const target of mustBlock) {
    assert.ok(
      blockMatchers.some((regex) => regex.test(target)),
      `Expected vercel.json routes to block ${target}`,
    );
  }

  const mustAllow = [
    '/',
    '/index.html',
    '/src/main.js',
    '/src/services/apiClient.js',
    '/api/health',
    '/api/ai/analyze',
  ];
  for (const target of mustAllow) {
    assert.ok(
      !blockMatchers.some((regex) => regex.test(target)),
      `Expected vercel.json routes NOT to block ${target}`,
    );
  }

  const vercelIgnoreRaw = await fs.readFile(
    path.join(ROOT_DIR, '.vercelignore'),
    'utf8',
  );
  const ignoreLines = vercelIgnoreRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  assert.ok(ignoreLines.includes('scripts/'));
  assert.ok(ignoreLines.includes('.env'));
  assert.ok(ignoreLines.includes('tests/'));
  assert.ok(!ignoreLines.includes('functions/'));
  assert.ok(!ignoreLines.includes('api/'));
});
