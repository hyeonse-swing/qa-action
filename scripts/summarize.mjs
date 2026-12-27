export const COMMENT_MARKER = '<!-- ihyeon-qa-action -->';

const STATUS_BADGES = Object.freeze({
  passed: '✅ Passed',
  failed: '❌ Failed',
  blocked: '⛔ Blocked',
  error: '💥 Error',
  interrupted: '⚠️ Interrupted',
  recorded: '🎬 Recorded',
  skipped: '⏭️ Skipped',
});

function status(value) {
  return typeof value === 'string' && Object.hasOwn(STATUS_BADGES, value) ? value : 'skipped';
}

function number(value) {
  return Number.isFinite(value) ? value : null;
}

function metrics(record, keys) {
  return Object.fromEntries(keys.map((key) => [key, number(record?.[key])]));
}

/** Project the result onto shareable values. Report text and file names stay out of GitHub. */
export function buildShareableSummary(result) {
  const flow = result?.flow;
  const video = result?.video;
  const perf = result?.perf;
  const a11y = result?.a11y;

  return {
    schemaVersion: 'qa-action/shareable-summary-1',
    passed: result?.passed === true,
    flow: {
      status: status(flow?.status),
      counts: metrics(flow?.counts, ['total', 'passed', 'failed', 'flaky', 'blocked', 'error', 'skipped']),
    },
    video: {
      status: status(video?.status),
      format: video?.format === 'mp4' || video?.format === 'webm' ? video.format : null,
    },
    perf: {
      status: status(perf?.status),
      preset: perf?.preset === 'desktop' || perf?.preset === 'mobile' ? perf.preset : null,
      ...metrics(perf, ['runs', 'score', 'transferTotalBytes']),
      scores: metrics(perf?.scores, ['performance', 'accessibility', 'bestPractices', 'seo']),
      vitals: metrics(perf?.vitals, ['fcpMs', 'lcpMs', 'tbtMs', 'cls', 'speedIndexMs']),
      deltas: metrics(perf?.deltas, ['performance', 'lcpMs', 'cls', 'totalTransferBytes']),
      budgetViolationCount: Array.isArray(perf?.budgetViolations)
        ? perf.budgetViolations.length : number(perf?.budgetViolationCount) ?? 0,
      environmentWarningCount: Array.isArray(perf?.environmentWarnings)
        ? perf.environmentWarnings.length : number(perf?.environmentWarningCount) ?? 0,
    },
    a11y: {
      status: status(a11y?.status),
      ...metrics(a11y, [
        'totalViolations', 'newViolations', 'failingNewViolations', 'waivedViolations',
        'expiredWaivers', 'resolvedViolations', 'persistedViolations',
      ]),
    },
  };
}

export function buildSummaryMarkdown(result) {
  const { passed, flow, video, perf, a11y } = buildShareableSummary(result);
  const lines = [
    `## ${passed ? '✅' : '❌'} @ihyeon QA Action — ${passed ? 'Passed' : 'Failed'}`,
    '',
    '| Gate | Status | Details |',
    '| --- | --- | --- |',
  ];
  const flowCounts = flow.counts;
  const flowDetails = flow.status === 'skipped' ? 'Not configured' :
    `${flowCounts.passed ?? 0}/${flowCounts.total ?? 0} passed, ${(flowCounts.failed ?? 0) + (flowCounts.error ?? 0)} failed`;
  const videoDetails = video.status === 'recorded' ? video.format?.toUpperCase() ?? 'Video recorded' :
    video.status === 'error' ? 'Recording failed' : 'Not recorded';
  const perfDetails = perf.score === null ? '—' :
    `Score ${Math.round(perf.score * 10) / 10}/100 · ${perf.budgetViolationCount} budget violation(s)`;
  const a11yDetails = a11y.newViolations === null ? '—' :
    `${a11y.newViolations} new · ${a11y.totalViolations ?? 0} total · ${a11y.waivedViolations ?? 0} waived`;

  lines.push(
    `| **Flow QA** | ${STATUS_BADGES[flow.status]} | ${flowDetails} |`,
    `| **Demo Video** | ${STATUS_BADGES[video.status]} | ${videoDetails} |`,
    `| **Perf Median** | ${STATUS_BADGES[perf.status]} | ${perfDetails} |`,
    `| **A11y Gate** | ${STATUS_BADGES[a11y.status]} | ${a11yDetails} |`,
    '',
    'This summary contains statuses and aggregate metrics. Review local artifacts before sharing.',
    '',
  );

  return lines.join('\n');
}

export function formatCommentBody(result) {
  return `${COMMENT_MARKER}\n${buildSummaryMarkdown(result)}`;
}
