import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analyzeReportIntake,
  buildLocalClientFallback,
} from '../../../src/services/apiClient.js';

test('buildLocalClientFallback suggests category, brand, color, and draft description', () => {
  const result = buildLocalClientFallback({
    reportType: 'LOST',
    title: 'Sony headphones',
    publicDescription: 'Black wireless headphones lost near library.',
    location: 'Main Library',
  });

  assert.equal(result.aiSource, 'fallback');
  assert.equal(result.suggestedCategory, 'Electronics');
  assert.equal(result.extractedAttributes.brand, 'Sony');
  assert.equal(result.extractedAttributes.primaryColor, 'Black');
  assert.match(result.uncertaintyNote, /non-AI/i);
});

test('analyzeReportIntake uses server response when available and falls back on 404/network error', async () => {
  const serverResult = await analyzeReportIntake(
    {
      reportType: 'FOUND',
      title: 'Blue Bottle',
      publicDescription: 'Found a blue bottle near gym.',
    },
    null,
    {
      fetchImpl: async () => ({
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({
          ok: true,
          analysis: {
            suggestedCategory: 'Water Bottles & Personal',
            suggestedDescription: 'Found blue water bottle near the campus gym.',
            extractedAttributes: {
              itemType: 'Water Bottle',
              brand: '',
              primaryColor: 'Blue',
              secondaryColor: '',
              distinctiveFeatures: [],
            },
            aiSource: 'gemini',
            modelUsed: 'gemini-2.5-flash',
            uncertaintyNote: '',
          },
        }),
      }),
    }
  );

  assert.equal(serverResult.aiSource, 'gemini');
  assert.equal(serverResult.suggestedCategory, 'Water Bottles & Personal');

  const warnings = [];
  const fallbackResult = await analyzeReportIntake(
    {
      reportType: 'LOST',
      title: 'Dorm keys',
      publicDescription: 'Keys on a red lanyard.',
      hiddenDetails: 'PRIVATE_KEY_TAG',
      contactInfo: 'secret@campus.edu',
    },
    null,
    {
      logger: { warn: (msg, meta) => warnings.push({ msg, meta }) },
      fetchImpl: async () => ({
        ok: false,
        status: 404,
        headers: { get: () => 'text/html' },
      }),
    }
  );

  assert.equal(fallbackResult.aiSource, 'fallback');
  assert.equal(fallbackResult.suggestedCategory, 'Keys & Cards');
  assert.equal(warnings.length, 1);
  const serializedWarnings = JSON.stringify(warnings);
  assert.doesNotMatch(serializedWarnings, /PRIVATE_KEY_TAG/);
  assert.doesNotMatch(serializedWarnings, /secret@campus\.edu/);
  assert.doesNotMatch(serializedWarnings, /Dorm keys/);
});

test('buildLocalClientFallback classifies items accurately with word boundaries and handles photo-only', () => {
  assert.equal(
    buildLocalClientFallback({
      reportType: 'LOST',
      title: 'Water bottle',
      publicDescription: 'Blue bottle left inside the library',
    }).suggestedCategory,
    'Water Bottles & Personal'
  );

  assert.equal(
    buildLocalClientFallback({
      reportType: 'LOST',
      title: 'Physics Textbook',
      publicDescription: 'Solid green book with notes inside',
    }).suggestedCategory,
    'Books & Stationery'
  );

  assert.equal(
    buildLocalClientFallback({
      reportType: 'FOUND',
      title: 'Canvas Tote Bag',
      publicDescription: 'Beige bag with side pocket',
    }).suggestedCategory,
    'Bags & Wallets'
  );

  assert.equal(
    buildLocalClientFallback({
      reportType: 'FOUND',
      title: 'Denim Jacket',
      publicDescription: 'Blue jacket found on side chair',
    }).suggestedCategory,
    'Clothing & Accessories'
  );

  assert.equal(
    buildLocalClientFallback({
      reportType: 'FOUND',
      title: 'Student ID Card',
      publicDescription: 'Campus ID found near cafeteria',
    }).suggestedCategory,
    'ID & Documents'
  );

  assert.equal(
    buildLocalClientFallback({
      reportType: 'LOST',
      title: 'Birthday Card',
      publicDescription: 'Handwritten greeting card in envelope',
    }).suggestedCategory,
    'Other'
  );

  const photoOnly = buildLocalClientFallback({
    reportType: 'LOST',
    title: '',
    publicDescription: '',
    location: 'Main Quad',
    hasPhoto: true,
  });
  assert.doesNotMatch(photoOnly.suggestedDescription, /\bother\b/i);
  assert.match(photoOnly.suggestedDescription, /Lost item near Main Quad \(photo attached\)/);
});
