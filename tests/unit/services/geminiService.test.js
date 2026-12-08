import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_GEMINI_MODEL,
  generateStructuredJson,
  isGeminiConfigured,
  parseGeminiJsonResponse,
  resolveGeminiModel,
  sanitizeLogText,
} from '../../../functions/src/services/geminiService.js';

test('isGeminiConfigured and resolveGeminiModel handle placeholders safely', () => {
  assert.equal(isGeminiConfigured(undefined), false);
  assert.equal(isGeminiConfigured(''), false);
  assert.equal(isGeminiConfigured('your_gemini_api_key_here'), false);
  assert.equal(isGeminiConfigured('AIzaRealLookingTestKey12345'), true);

  assert.equal(resolveGeminiModel(undefined), DEFAULT_GEMINI_MODEL);
  assert.equal(resolveGeminiModel('your_gemini_flash_model_id_here'), DEFAULT_GEMINI_MODEL);
  assert.equal(resolveGeminiModel('gemini-2.5-flash-lite'), 'gemini-2.5-flash-lite');
});

test('parseGeminiJsonResponse parses fenced and raw JSON objects and rejects invalid output', () => {
  const fenced = '```json\n{"suggestedCategory":"Electronics","brand":"Sony"}\n```';
  assert.deepEqual(parseGeminiJsonResponse(fenced), {
    suggestedCategory: 'Electronics',
    brand: 'Sony',
  });

  assert.throws(() => parseGeminiJsonResponse(''), /empty response/i);
  assert.throws(() => parseGeminiJsonResponse('[1,2,3]'), /not a JSON object/i);
  assert.throws(() => parseGeminiJsonResponse('{bad json'), /Invalid JSON/i);
});

test('generateStructuredJson calls Gemini endpoint with header key and parses response', async () => {
  let capturedUrl = '';
  let capturedHeaders = null;
  let capturedBody = null;

  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: '{"suggestedCategory":"Electronics"}' }],
            },
          },
        ],
      }),
    };
  };

  const result = await generateStructuredJson({
    prompt: 'Analyze lost Sony headphones',
    imageBase64: 'ZmFrZV9iYXNlNjQ=',
    imageMimeType: 'image/jpeg',
    apiKey: 'secret-test-key',
    model: 'gemini-2.5-flash',
    fetchImpl: mockFetch,
  });

  assert.match(capturedUrl, /models\/gemini-2\.5-flash:generateContent$/);
  assert.equal(capturedHeaders['x-goog-api-key'], 'secret-test-key');
  assert.equal(capturedBody.generationConfig.responseMimeType, 'application/json');
  assert.equal(capturedBody.contents[0].parts.length, 2);
  assert.deepEqual(result, {
    data: { suggestedCategory: 'Electronics' },
    model: 'gemini-2.5-flash',
  });
});

test('generateStructuredJson rejects unconfigured key without calling fetch and masks errors', async () => {
  let fetchCalled = false;
  await assert.rejects(
    () =>
      generateStructuredJson({
        prompt: 'Analyze',
        apiKey: 'your_gemini_api_key_here',
        fetchImpl: async () => {
          fetchCalled = true;
        },
      }),
    (err) => err.code === 'GEMINI_NOT_CONFIGURED'
  );
  assert.equal(fetchCalled, false);

  await assert.rejects(
    () =>
      generateStructuredJson({
        prompt: 'Analyze',
        apiKey: 'secret-key-should-not-leak',
        fetchImpl: async () => ({
          ok: false,
          status: 429,
          json: async () => ({ error: { message: 'Quota exceeded' } }),
        }),
      }),
    (err) => {
      assert.equal(err.code, 'GEMINI_API_ERROR');
      assert.doesNotMatch(err.message, /secret-key-should-not-leak/);
      return true;
    }
  );
});

test('generateStructuredJson diagnostic logs never leak API keys or prompt text', async () => {
  const logs = [];
  const logger = {
    info: (msg, meta) => logs.push({ level: 'info', msg, meta }),
    warn: (msg, meta) => logs.push({ level: 'warn', msg, meta }),
  };

  assert.equal(
    sanitizeLogText('Error for AIzaSyDummySecretKey1234567890?key=abc', 'my-key'),
    'Error for [REDACTED]?key=[REDACTED]'
  );

  await generateStructuredJson({
    prompt: 'Analyze secret prompt text PRIVATE_SECRET_TEXT',
    apiKey: 'AIzaTestSecretKey987654321',
    model: 'gemini-2.5-flash',
    logger,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"suggestedCategory":"Electronics"}' }] } }],
      }),
    }),
  });

  await assert.rejects(() =>
    generateStructuredJson({
      prompt: 'Analyze PRIVATE_PROMPT_DATA',
      apiKey: 'AIzaTestSecretKey987654321',
      model: 'gemini-2.5-flash',
      logger,
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        json: async () => ({
          error: { message: 'API key AIzaTestSecretKey987654321 invalid' },
        }),
      }),
    })
  );

  const serialized = JSON.stringify(logs);
  assert.equal(logs.some((l) => l.msg.includes('Invoking Gemini API')), true);
  assert.equal(logs.some((l) => l.msg.includes('Gemini API succeeded')), true);
  assert.equal(logs.some((l) => l.msg.includes('Gemini API failed')), true);
  assert.doesNotMatch(serialized, /AIzaTestSecretKey987654321/);
  assert.doesNotMatch(serialized, /PRIVATE_SECRET_TEXT/);
  assert.doesNotMatch(serialized, /PRIVATE_PROMPT_DATA/);
});
