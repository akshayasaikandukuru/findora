import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analyzeItemIntake,
  classifyCategoryByKeywords,
  fallbackAnalyzeItem,
  validateIntakeImage,
} from '../../../functions/src/agents/intakeAgent.js';

test('analyzeItemIntake returns validated Gemini suggestions and extracted attributes', async () => {
  const mockGeminiClient = {
    async generateStructuredJson() {
      return {
        model: 'gemini-2.5-flash',
        data: {
          suggestedCategory: 'Water Bottles & Personal',
          suggestedDescription:
            'Lost navy Hydro Flask insulated water bottle near the Main Library.',
          extractedAttributes: {
            itemType: 'Insulated Water Bottle',
            brand: 'Hydro Flask',
            primaryColor: 'Navy Blue',
            secondaryColor: 'Silver',
            distinctiveFeatures: ['matte finish', 'dented base'],
          },
          uncertaintyNote: '',
        },
      };
    },
  };

  const result = await analyzeItemIntake(
    {
      reportType: 'LOST',
      title: 'Water bottle',
      location: 'Main Library',
      publicDescription: 'Left my navy Hydro Flask with a dented base on table 4.',
    },
    { geminiClient: mockGeminiClient }
  );

  assert.equal(result.aiSource, 'gemini');
  assert.equal(result.modelUsed, 'gemini-2.5-flash');
  assert.equal(result.suggestedCategory, 'Water Bottles & Personal');
  assert.equal(result.extractedAttributes.brand, 'Hydro Flask');
  assert.deepEqual(result.extractedAttributes.distinctiveFeatures, [
    'matte finish',
    'dented base',
  ]);
});

test('analyzeItemIntake falls back gracefully when Gemini fails or is unconfigured', async () => {
  const failingClient = {
    async generateStructuredJson() {
      const err = new Error('GEMINI_API_KEY missing');
      err.code = 'GEMINI_NOT_CONFIGURED';
      throw err;
    },
  };

  const result = await analyzeItemIntake(
    {
      reportType: 'FOUND',
      title: 'Black Sony headphones',
      location: 'Science Hall',
      publicDescription: 'Found black Sony headphones with scratched earcup.',
    },
    { geminiClient: failingClient }
  );

  assert.equal(result.aiSource, 'fallback');
  assert.equal(result.suggestedCategory, 'Electronics');
  assert.equal(result.extractedAttributes.brand, 'Sony');
  assert.equal(result.extractedAttributes.primaryColor, 'Black');
  assert.match(result.uncertaintyNote, /non-AI/i);
});

test('validateIntakeImage rejects invalid MIME types and oversized base64 images', () => {
  assert.throws(
    () => validateIntakeImage('abc123', 'image/svg+xml'),
    /Only JPEG, PNG, and WebP/
  );

  const oversizedBase64 = 'A'.repeat(3 * 1024 * 1024);
  assert.throws(
    () => validateIntakeImage(oversizedBase64, 'image/jpeg'),
    /under 2 MB/
  );
});

test('fallbackAnalyzeItem extracts category, color, brand, and distinguishing cues', () => {
  const fallback = fallbackAnalyzeItem({
    reportType: 'LOST',
    title: 'Herschel backpack',
    publicDescription: 'Navy backpack with a small sticker on the front pocket.',
    location: 'Student Union',
  });

  assert.equal(fallback.aiSource, 'fallback');
  assert.equal(fallback.suggestedCategory, 'Bags & Wallets');
  assert.equal(fallback.extractedAttributes.brand, 'Herschel');
  assert.equal(fallback.extractedAttributes.primaryColor, 'Navy');
  assert.ok(fallback.extractedAttributes.distinctiveFeatures.length >= 1);
});

test('classifyCategoryByKeywords enforces word boundaries and avoids false id/card matches', () => {
  assert.equal(
    classifyCategoryByKeywords('Water bottle', 'Blue bottle left inside the library'),
    'Water Bottles & Personal'
  );
  assert.equal(
    classifyCategoryByKeywords('Calculus Textbook', 'Solid blue hardcover book with notes inside'),
    'Books & Stationery'
  );
  assert.equal(
    classifyCategoryByKeywords('Herschel Backpack', 'Navy bag with a broken zipper on the side'),
    'Bags & Wallets'
  );
  assert.equal(
    classifyCategoryByKeywords('Red Hoodie', 'Warm cotton hoodie left on the side bench'),
    'Clothing & Accessories'
  );
  assert.equal(
    classifyCategoryByKeywords('Student ID', 'Campus ID card found near main gate'),
    'ID & Documents'
  );
  assert.equal(
    classifyCategoryByKeywords('Passport', 'Official travel document inside clear sleeve'),
    'ID & Documents'
  );
  assert.equal(
    classifyCategoryByKeywords('Birthday Card', 'Greeting card in a white envelope'),
    'Other'
  );
  assert.equal(
    classifyCategoryByKeywords('64GB SD Card', 'Camera memory card left near lab'),
    'Electronics'
  );
});

test('fallbackAnalyzeItem handles photo-only submission without awkward "Lost other"', async () => {
  const result = await analyzeItemIntake(
    {
      reportType: 'FOUND',
      title: '',
      publicDescription: '',
      location: 'Science Atrium',
      imageBase64: 'ZmFrZV9pbWFnZV9ieXRlcw==',
      imageMimeType: 'image/jpeg',
    },
    {
      geminiClient: {
        async generateStructuredJson() {
          const err = new Error('Missing key');
          err.code = 'GEMINI_NOT_CONFIGURED';
          throw err;
        },
      },
    }
  );

  assert.equal(result.aiSource, 'fallback');
  assert.equal(result.suggestedCategory, 'Other');
  assert.doesNotMatch(result.suggestedDescription, /\bother\b/i);
  assert.match(result.suggestedDescription, /Found item near Science Atrium \(photo attached\)/);
});
