import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  prepareMatchCandidates,
  runIntakeAnalysis,
} from '../../functions/src/agentOrchestrator.js';
import { createRequestHandler, resolveStaticPath } from '../../scripts/localServer.js';

test('agentOrchestrator runs intake and matching preparation with audit logs', async () => {
  const auditLog = [];

  const { analysis, auditEntry } = await runIntakeAnalysis(
    {
      reportType: 'LOST',
      title: 'Apple AirPods Case',
      publicDescription: 'White Apple AirPods charging case lost near gym.',
    },
    {
      auditLog,
      geminiClient: {
        async generateStructuredJson() {
          return {
            model: 'gemini-2.5-flash',
            data: {
              suggestedCategory: 'Electronics',
              suggestedDescription: 'Lost white Apple AirPods charging case near the campus gym.',
              extractedAttributes: {
                itemType: 'Wireless Earbuds Case',
                brand: 'Apple',
                primaryColor: 'White',
                secondaryColor: '',
                distinctiveFeatures: ['charging case'],
              },
            },
          };
        },
      },
    }
  );

  assert.equal(analysis.aiSource, 'gemini');
  assert.equal(auditEntry.status, 'AI_COMPLETED');

  const matchPrep = await prepareMatchCandidates(
    {
      id: 'lost-1',
      reportType: 'LOST',
      status: 'LOST',
      title: 'Apple AirPods Case',
      category: 'Electronics',
      color: 'White',
      brand: 'Apple',
      location: 'Campus Gym',
      aiAttributes: analysis.extractedAttributes,
    },
    [
      {
        id: 'found-1',
        reportType: 'FOUND',
        status: 'FOUND',
        title: 'White Apple AirPods Case',
        category: 'Electronics',
        color: 'White',
        brand: 'Apple',
        location: 'Gym Front Desk',
      },
    ],
    { auditLog }
  );

  assert.equal(matchPrep.candidates.length, 1);
  assert.equal(auditLog.length, 2);
});

test('local dev server blocks sensitive paths and handles /api/health and /api/ai/analyze', async () => {
  assert.equal(resolveStaticPath(process.cwd(), '/.env'), null);
  assert.equal(resolveStaticPath(process.cwd(), '/functions/src/services/geminiService.js'), null);
  assert.ok(resolveStaticPath(process.cwd(), '/index.html'));
  assert.ok(resolveStaticPath(process.cwd(), '/src/main.js'));

  const serverLogs = [];
  const server = http.createServer(
    createRequestHandler({
      logger: {
        info: (msg, meta) => serverLogs.push({ level: 'info', msg, meta }),
        warn: (msg, meta) => serverLogs.push({ level: 'warn', msg, meta }),
      },
      intakeRunner: async (input) => ({
        analysis: {
          suggestedCategory: 'Keys & Cards',
          suggestedDescription: `Draft for ${input.title}`,
          extractedAttributes: {
            itemType: 'Keys',
            brand: '',
            primaryColor: 'Silver',
            secondaryColor: '',
            distinctiveFeatures: ['blue lanyard'],
          },
          aiSource: 'fallback',
          modelUsed: null,
          uncertaintyNote: 'Mocked fallback',
        },
      }),
    })
  );

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal('apiKey' in healthJson, false);

    const analyzeRes = await fetch(`http://127.0.0.1:${port}/api/ai/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Dorm Keys',
        publicDescription: 'Keys on blue lanyard',
        hiddenDetails: 'SECRET_HIDDEN_DETAIL',
        contactInfo: 'SECRET_CONTACT_EMAIL',
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const analyzeJson = await analyzeRes.json();
    assert.equal(analyzeJson.ok, true);
    assert.equal(analyzeJson.analysis.suggestedCategory, 'Keys & Cards');

    const logText = JSON.stringify(serverLogs);
    assert.match(logText, /POST \/api\/ai\/analyze received/);
    assert.match(logText, /POST \/api\/ai\/analyze completed/);
    assert.doesNotMatch(logText, /Dorm Keys/);
    assert.doesNotMatch(logText, /Keys on blue lanyard/);
    assert.doesNotMatch(logText, /SECRET_HIDDEN_DETAIL/);
    assert.doesNotMatch(logText, /SECRET_CONTACT_EMAIL/);

    const forbiddenRes = await fetch(`http://127.0.0.1:${port}/.env`);
    assert.equal(forbiddenRes.status, 403);

    // Oversized (> 3 MB) request must return proper HTTP 413 JSON without resetting the socket
    const oversizedPayload = JSON.stringify({
      title: 'Large payload test',
      imageBase64: 'A'.repeat(3.2 * 1024 * 1024),
      imageMimeType: 'image/jpeg',
    });
    const tooLargeRes = await fetch(`http://127.0.0.1:${port}/api/ai/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedPayload,
    });
    assert.equal(tooLargeRes.status, 413);
    const tooLargeJson = await tooLargeRes.json();
    assert.equal(tooLargeJson.ok, false);
    assert.match(tooLargeJson.error, /exceeds the 3 MB limit/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
