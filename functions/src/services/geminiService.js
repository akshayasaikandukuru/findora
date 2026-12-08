/**
 * @fileoverview Server-side Google Gemini multimodal Flash integration service.
 *
 * Security boundary:
 * - Runs strictly in Node.js (Cloud Functions / local trusted dev server).
 * - Reads GEMINI_API_KEY and GEMINI_MODEL from process.env (or local .env).
 * - Never logs or returns API keys in errors or responses.
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_TIMEOUT_MS = 25000;

/**
 * Loads key=value pairs from a local `.env` file into `process.env` without
 * overwriting variables already set in the environment.
 * @param {string} [envPath]
 */
export function loadLocalEnv(envPath = resolve(process.cwd(), '.env')) {
  if (!existsSync(envPath)) return;
  const raw = readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

/**
 * Checks whether a Gemini API key looks configured (non-empty, non-placeholder).
 * @param {string|undefined} apiKey
 * @returns {boolean}
 */
export function isGeminiConfigured(apiKey = process.env.GEMINI_API_KEY) {
  if (typeof apiKey !== 'string') return false;
  const trimmed = apiKey.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.includes('your_gemini') || lower.includes('replace_me')) return false;
  return true;
}

/**
 * Resolves the configured Gemini model identifier with safe fallback.
 * @param {string|undefined} model
 * @returns {string}
 */
export function resolveGeminiModel(model = process.env.GEMINI_MODEL) {
  if (typeof model !== 'string') return DEFAULT_GEMINI_MODEL;
  const trimmed = model.trim();
  if (!trimmed || trimmed.toLowerCase().includes('your_gemini')) {
    return DEFAULT_GEMINI_MODEL;
  }
  return trimmed;
}

/**
 * Extracts and parses JSON from Gemini text output, tolerating optional markdown code fences.
 * @param {string} rawText
 * @returns {object}
 */
export function parseGeminiJsonResponse(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Gemini returned an empty response.');
  }

  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  try {
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Parsed Gemini payload is not a JSON object.');
    }
    return parsed;
  } catch (err) {
    throw new Error(`Invalid JSON returned by Gemini: ${err.message}`);
  }
}

/**
 * Sanitizes diagnostic log/error text to ensure API keys or query secrets are never logged.
 * @param {unknown} text
 * @param {string} [apiKey]
 * @returns {string}
 */
export function sanitizeLogText(text, apiKey = '') {
  let output = typeof text === 'string' ? text : String(text || '');
  if (typeof apiKey === 'string' && apiKey.trim()) {
    output = output.split(apiKey.trim()).join('[REDACTED]');
  }
  output = output
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
  return output.slice(0, 200);
}

/**
 * Calls the Gemini multimodal Flash REST API and returns a validated JSON object.
 * @param {{
 *   prompt: string,
 *   imageBase64?: string,
 *   imageMimeType?: string,
 *   apiKey?: string,
 *   model?: string,
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 *   logger?: { info?: Function, warn?: Function }
 * }} params
 * @returns {Promise<{ data: object, model: string }>}
 */
export async function generateStructuredJson({
  prompt,
  imageBase64 = '',
  imageMimeType = '',
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
  if (!isGeminiConfigured(apiKey)) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    err.code = 'GEMINI_NOT_CONFIGURED';
    throw err;
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch implementation is unavailable in this runtime.');
  }

  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new Error('A non-empty prompt is required for Gemini.');
  }

  const resolvedModel = resolveGeminiModel(model);
  const hasImage = Boolean(imageBase64 && imageMimeType);
  const parts = [{ text: prompt }];

  if (hasImage) {
    parts.push({
      inlineData: {
        mimeType: imageMimeType,
        data: imageBase64,
      },
    });
  }

  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(resolvedModel)}:generateContent`;
  const startedAt = Date.now();
  logger?.info?.('[GeminiService] Invoking Gemini API', {
    model: resolvedModel,
    hasImage,
  });

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (networkError) {
    const safeMsg = sanitizeLogText(networkError?.message || 'network error', apiKey);
    const err = new Error(`Gemini request failed: ${safeMsg}`);
    err.code = 'GEMINI_NETWORK_ERROR';
    logger?.warn?.('[GeminiService] Gemini API failed', {
      model: resolvedModel,
      code: err.code,
      status: null,
      detail: safeMsg,
    });
    throw err;
  }

  if (!response.ok) {
    let errorDetail = `HTTP ${response.status}`;
    try {
      const errBody = await response.json();
      if (errBody?.error?.message) {
        errorDetail = sanitizeLogText(errBody.error.message, apiKey);
      }
    } catch {
      // Keep status code only
    }
    const err = new Error(`Gemini API returned an error: ${errorDetail}`);
    err.code = 'GEMINI_API_ERROR';
    err.status = response.status;
    logger?.warn?.('[GeminiService] Gemini API failed', {
      model: resolvedModel,
      code: err.code,
      status: response.status,
      detail: errorDetail,
    });
    throw err;
  }

  try {
    const payload = await response.json();
    const candidateText = payload?.candidates?.[0]?.content?.parts
      ?.map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('')
      .trim();

    const data = parseGeminiJsonResponse(candidateText);
    logger?.info?.('[GeminiService] Gemini API succeeded', {
      model: resolvedModel,
      durationMs: Date.now() - startedAt,
    });
    return { data, model: resolvedModel };
  } catch (parseError) {
    const safeMsg = sanitizeLogText(parseError?.message || 'invalid JSON response', apiKey);
    const err = new Error(safeMsg);
    err.code = 'GEMINI_PARSE_ERROR';
    logger?.warn?.('[GeminiService] Gemini response parse failed', {
      model: resolvedModel,
      code: err.code,
      status: response.status,
      detail: safeMsg,
    });
    throw err;
  }
}
