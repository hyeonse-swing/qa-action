import assert from 'node:assert/strict';
import test from 'node:test';
import { buildShareableSummary, buildSummaryMarkdown, COMMENT_MARKER, formatCommentBody } from '../scripts/summarize.mjs';

test('a public summary omits originating data while retaining QA statuses and numeric metrics', () => {
  const privateMarker = 'SYNTHETIC_PRIVATE_MARKER';
  const result = {
    passed: false,
    target: { url: 'https://example.test/?data=' + privateMarker },
    flow: {
      status: 'failed',
      suiteId: privateMarker,
      reportPath: privateMarker,
      counts: { total: 2, passed: 1, failed: 1 },
      cases: [{ title: privateMarker, error: privateMarker }],
    },
    video: { status: 'recorded', format: 'webm', path: privateMarker, caseId: privateMarker },
    perf: {
      status: 'failed',
      score: 74,
      preset: 'mobile',
      scores: { performance: 74, accessibility: privateMarker },
      budgetViolations: [{ message: privateMarker }],
      environmentWarnings: [privateMarker],
    },
    a11y: {
      status: 'failed',
      routes: [privateMarker],
      reportPath: privateMarker,
      newViolations: 1,
      totalViolations: 3,
      waivedViolations: 1,
      topFailingRules: [{ ruleId: privateMarker }],
    },
  };

  const summary = buildShareableSummary(result);
  assert.deepEqual(buildShareableSummary(summary), summary);
  assert.equal(summary.perf.environmentWarningCount, 1);
  assert.equal(summary.perf.scores.accessibility, null);
  assert.ok(!JSON.stringify(summary).includes(privateMarker));

  const md = buildSummaryMarkdown(result);
  assert.match(md, /@ihyeon QA Action — Failed/);
  assert.match(md, /1\/2 passed, 1 failed/);
  assert.match(md, /🎬 Recorded \| WEBM/);
  assert.match(md, /Score 74\/100 · 1 budget violation/);
  assert.match(md, /1 new · 3 total · 1 waived/);
  assert.ok(!md.includes(privateMarker));

  const comment = formatCommentBody(result);
  assert.equal(comment, `${COMMENT_MARKER}\n${md}`);
  assert.ok(!comment.includes(privateMarker));
});

test('unknown or invalid status and format strings never reach shared output', () => {
  const md = buildSummaryMarkdown({
    passed: true,
    flow: { status: 'SYNTHETIC_UNKNOWN' },
    video: { status: 'recorded', format: 'SYNTHETIC_UNKNOWN' },
    perf: { status: 'passed', score: 100 },
  });
  assert.match(md, /⏭️ Skipped \| Not configured/);
  assert.match(md, /Score 100\/100/);
  assert.ok(!md.includes('SYNTHETIC_UNKNOWN'));
});
