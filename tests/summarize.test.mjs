import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSummaryMarkdown, COMMENT_MARKER, formatCommentBody } from '../scripts/summarize.mjs';

test('buildSummaryMarkdown renders passing summary with Flow QA, skipped video, and Perf Median', () => {
  const md = buildSummaryMarkdown({
    passed: true,
    flow: {
      status: 'passed',
      suiteId: 'checkout-smoke',
      runId: '11111111-2222-4333-8444-555555555555',
      reportPath: '.ihyeon-qa-action/flow-qa/qa-report.json',
      counts: { total: 2, passed: 2, failed: 0, flaky: 0, blocked: 0, error: 0, skipped: 0 },
      cases: [
        { id: 'TC-001', title: 'Add item to cart', status: 'passed' },
        { id: 'TC-002', title: 'Apply coupon | VIP', status: 'passed' },
      ],
      errors: [],
    },
    video: {
      status: 'skipped',
      reason: 'Skipped (Flow QA passed; policy `on-failure`)',
    },
    perf: {
      status: 'passed',
      preset: 'desktop',
      runs: 3,
      score: 98,
      reportPath: '.ihyeon-qa-action/perf-median/perf-report.json',
      scores: { performance: 98, accessibility: 100, bestPractices: 100, seo: 95 },
      vitals: { fcpMs: 320, lcpMs: 540, tbtMs: 12, cls: 0.004, speedIndexMs: 410 },
      transferTotalBytes: 24576,
      hasBaseline: false,
      budgetViolations: [],
      environmentWarnings: [],
    },
  });

  assert.match(md, /## ✅ @ihyeon QA Action — Passed/);
  assert.match(md, /\*\*Flow QA\*\* \| ✅ Passed \| 2\/2 passed/);
  assert.match(md, /\*\*Demo Video\*\* \| ⏭️ Skipped/);
  assert.match(md, /\*\*Perf Median\*\* \| ✅ Passed \| Score 98\/100 · LCP 540 ms/);
  assert.match(md, /Apply coupon \\\| VIP/);
  assert.match(md, /\| Total Transfer \| 24\.0 KB \|/);
  assert.match(md, /@ihyeon\/flow-qa/);
  assert.match(md, /@ihyeon\/demo-video/);
  assert.match(md, /@ihyeon\/perf-median/);
  assert.match(md, /@ihyeon\/a11y-gate/);
});

test('buildSummaryMarkdown renders failure with WebM fallback video and Perf Median budget violations', () => {
  const md = buildSummaryMarkdown({
    passed: false,
    flow: {
      status: 'failed',
      suiteId: 'checkout-smoke',
      runId: '22222222-3333-4444-8555-666666666666',
      reportPath: '.ihyeon-qa-action/flow-qa/qa-report.json',
      counts: { total: 2, passed: 1, failed: 1, flaky: 0, blocked: 0, error: 0, skipped: 0 },
      cases: [
        { id: 'TC-001', title: 'Landing loads', status: 'passed' },
        { id: 'TC-002', title: 'Checkout confirms', status: 'failed', error: 'Expected "Paid"\nActual "Pending"' },
      ],
      errors: [],
    },
    video: {
      status: 'recorded',
      format: 'webm',
      caseId: 'TC-002',
      path: '.ihyeon-qa-action/video/replay-TC-002.webm',
      fallbackNote: 'FFmpeg/FFprobe unavailable; fell back to WebM',
    },
    perf: {
      status: 'failed',
      preset: 'mobile',
      runs: 5,
      score: 74,
      reportPath: '.ihyeon-qa-action/perf-median/perf-report.json',
      scores: { performance: 74, accessibility: 92, bestPractices: 100, seo: 90 },
      vitals: { fcpMs: 1400, lcpMs: 3100, tbtMs: 280, cls: 0.145, speedIndexMs: 2500 },
      transferTotalBytes: 312320,
      hasBaseline: true,
      deltas: { performance: -8, lcpMs: 420, cls: 0.05, totalTransferBytes: 65536 },
      budgetViolations: [
        { message: 'performance median 74 pts is below minimum 85 pts.' },
        { message: 'lcpMs regressed by +420 ms (allowed +250 ms).' },
      ],
      environmentWarnings: ['CPU core count mismatch: baseline=4 vs current=2.'],
    },
  });

  assert.match(md, /## ❌ @ihyeon QA Action — Failed/);
  assert.match(md, /1\/2 passed, 1 failed/);
  assert.match(md, /Expected "Paid" Actual "Pending"/);
  assert.match(md, /WEBM · `\.ihyeon-qa-action\/video\/replay-TC-002\.webm`/);
  assert.match(md, /FFmpeg\/FFprobe unavailable; fell back to WebM/);
  assert.match(md, /Replayed case:\*\* `TC-002`/);
  assert.match(md, /Score 74\/100 \(-8 pts\)/);
  assert.match(md, /\*\*Budget violations:\*\*/);
  assert.match(md, /performance median 74 pts is below minimum 85 pts\./);
  assert.match(md, /\*\*Environment warnings:\*\*/);
});

test('buildSummaryMarkdown handles skipped Flow QA and Perf-only mode cleanly', () => {
  const md = buildSummaryMarkdown({
    passed: true,
    flow: { status: 'skipped' },
    video: { status: 'skipped', reason: 'No Flow QA suite configured' },
    perf: {
      status: 'passed',
      preset: 'desktop',
      runs: 1,
      score: 100,
      scores: { performance: 100 },
      vitals: { fcpMs: 120, lcpMs: 180, tbtMs: 0, cls: 0, speedIndexMs: 180 },
      transferTotalBytes: 2048,
      budgetViolations: [],
      environmentWarnings: [],
    },
  });

  assert.match(md, /\*\*Flow QA\*\* \| ⏭️ Skipped \| Not configured/);
  assert.doesNotMatch(md, /### Flow QA/);
  assert.match(md, /### Perf Median/);
});

test('formatCommentBody prepends the idempotent hidden marker', () => {
  const body = formatCommentBody({
    passed: true,
    flow: { status: 'skipped' },
    video: { status: 'skipped' },
    perf: { status: 'skipped' },
  });

  assert.ok(body.startsWith(`${COMMENT_MARKER}\n`));
  assert.match(body, /## ✅ @ihyeon QA Action — Passed/);
});

test('buildSummaryMarkdown renders A11y Gate passing and failing sections with top failing rules', () => {
  const passMd = buildSummaryMarkdown({
    passed: true,
    flow: { status: 'skipped' },
    video: { status: 'skipped' },
    perf: { status: 'skipped' },
    a11y: {
      status: 'passed',
      routes: ['/', '/pricing'],
      themes: ['light', 'dark'],
      viewports: ['desktop', 'mobile'],
      failOn: 'moderate',
      reportPath: '.ihyeon-qa-action/a11y-report.json',
      totalViolations: 1,
      newViolations: 0,
      waivedViolations: 1,
      expiredWaivers: 0,
      topFailingRules: [],
    },
  });

  assert.match(passMd, /\*\*A11y Gate\*\* \| ✅ Passed \| 0 new · 1 total · 1 waived · fail-on: moderate/);
  assert.match(passMd, /### A11y Gate/);
  assert.match(passMd, /Routes: `\/`, `\/pricing` · Themes: `light`, `dark` · Viewports: `desktop`, `mobile`/);
  assert.match(passMd, /\| Total violations \| 1 \|/);
  assert.match(passMd, /\| Waived violations \| 1 \|/);
  assert.doesNotMatch(passMd, /\*\*Top failing rules:\*\*/);

  const failMd = buildSummaryMarkdown({
    passed: false,
    flow: { status: 'skipped' },
    video: { status: 'skipped' },
    perf: { status: 'skipped' },
    a11y: {
      status: 'failed',
      routes: ['/'],
      themes: ['light', 'dark'],
      viewports: ['desktop', 'mobile'],
      failOn: 'moderate',
      reportPath: '.ihyeon-qa-action/a11y-report.json',
      totalViolations: 4,
      newViolations: 2,
      waivedViolations: 1,
      expiredWaivers: 1,
      topFailingRules: [
        { ruleId: 'color-contrast', impact: 'serious', count: 2 },
        { ruleId: 'label', impact: 'critical', count: 1 },
      ],
    },
  });

  assert.match(failMd, /\*\*A11y Gate\*\* \| ❌ Failed \| 2 new · 4 total · 1 waived · 1 expired waiver\(s\) · fail-on: moderate/);
  assert.match(failMd, /\| New violations \| 2 \|/);
  assert.match(failMd, /\| Expired waivers \| 1 \|/);
  assert.match(failMd, /\*\*Top failing rules:\*\*/);
  assert.match(failMd, /- `color-contrast` \(serious, 2\)/);
  assert.match(failMd, /- `label` \(critical, 1\)/);
});
