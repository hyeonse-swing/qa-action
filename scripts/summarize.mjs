export const COMMENT_MARKER = '<!-- ihyeon-qa-action -->';

const STATUS_BADGES = {
  passed: '✅ Passed',
  failed: '❌ Failed',
  blocked: '⛔ Blocked',
  error: '💥 Error',
  interrupted: '⚠️ Interrupted',
  recorded: '🎬 Recorded',
  skipped: '⏭️ Skipped',
};

function escapeTableCell(value) {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function badge(status) {
  return STATUS_BADGES[status] ?? `ℹ️ ${String(status ?? 'unknown')}`;
}

function formatScore(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return String(Math.round(value * 10) / 10);
}

function formatMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${Math.round(value)} ms`;
}

function formatCls(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toFixed(3);
}

function formatKb(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—';
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatSignedDelta(value, unit = '', decimals = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  const rounded = Number(value.toFixed(decimals));
  if (rounded === 0) return ` (0${unit})`;
  const sign = rounded > 0 ? '+' : '';
  return ` (${sign}${rounded}${unit})`;
}

function summarizeFlowHighlight(flow) {
  if (!flow || flow.status === 'skipped') return 'Not configured';
  const counts = flow.counts ?? {};
  const total = counts.total ?? (Array.isArray(flow.cases) ? flow.cases.length : 0);
  const passed = counts.passed ?? 0;
  const failed = (counts.failed ?? 0) + (counts.error ?? 0);
  const blocked = counts.blocked ?? 0;
  const parts = [`${passed}/${total} passed`];
  if (failed > 0) parts.push(`${failed} failed`);
  if (counts.flaky > 0) parts.push(`${counts.flaky} flaky`);
  if (blocked > 0) parts.push(`${blocked} blocked`);
  return parts.join(', ');
}

function summarizeVideoHighlight(video) {
  if (!video || video.status === 'skipped') {
    return video?.reason || 'Not recorded';
  }
  if (video.status === 'error') {
    return video.error || 'Recording failed';
  }
  const fmt = video.format ? video.format.toUpperCase() : 'VIDEO';
  const suffix = video.fallbackNote ? ` (${video.fallbackNote})` : '';
  return `${fmt} · \`${video.path}\`${suffix}`;
}

function summarizePerfHighlight(perf) {
  if (!perf || perf.status === 'skipped') return 'Disabled (`perf-runs: 0`)';
  if (perf.status === 'error') return perf.error || 'Measurement failed';
  const parts = [];
  if (typeof perf.score === 'number' && Number.isFinite(perf.score)) {
    const delta = perf.hasBaseline && perf.deltas ? formatSignedDelta(perf.deltas.performance, ' pts', 1) : '';
    parts.push(`Score ${formatScore(perf.score)}/100${delta}`);
  }
  if (perf.vitals && typeof perf.vitals.lcpMs === 'number') {
    parts.push(`LCP ${formatMs(perf.vitals.lcpMs)}`);
  }
  if (Array.isArray(perf.budgetViolations) && perf.budgetViolations.length > 0) {
    parts.push(`${perf.budgetViolations.length} budget violation(s)`);
  }
  return parts.join(' · ') || `${perf.runs ?? 0} run(s)`;
}

function summarizeA11yHighlight(a11y) {
  if (!a11y || a11y.status === 'skipped') return 'Disabled (`a11y-routes` empty)';
  if (a11y.status === 'error') return a11y.error || 'Audit failed';
  const parts = [];
  const newCount = typeof a11y.newViolations === 'number' ? a11y.newViolations : 0;
  const totalCount = typeof a11y.totalViolations === 'number' ? a11y.totalViolations : 0;
  parts.push(`${newCount} new`);
  parts.push(`${totalCount} total`);
  if (typeof a11y.waivedViolations === 'number' && a11y.waivedViolations > 0) {
    parts.push(`${a11y.waivedViolations} waived`);
  }
  if (typeof a11y.expiredWaivers === 'number' && a11y.expiredWaivers > 0) {
    parts.push(`${a11y.expiredWaivers} expired waiver(s)`);
  }
  if (a11y.failOn) {
    parts.push(`fail-on: ${a11y.failOn}`);
  }
  return parts.join(' · ');
}

/**
 * Render a concise GitHub-Flavored Markdown summary for $GITHUB_STEP_SUMMARY and PR comments.
 * Pure function with zero side effects.
 */
export function buildSummaryMarkdown(result) {
  const passed = Boolean(result?.passed);
  const flow = result?.flow ?? { status: 'skipped' };
  const video = result?.video ?? { status: 'skipped' };
  const perf = result?.perf ?? { status: 'skipped' };
  const a11y = result?.a11y ?? { status: 'skipped' };

  const lines = [];
  lines.push(`## ${passed ? '✅' : '❌'} @ihyeon QA Action — ${passed ? 'Passed' : 'Failed'}`);
  lines.push('');

  lines.push('| Gate | Status | Details |');
  lines.push('| --- | --- | --- |');
  lines.push(`| **Flow QA** | ${badge(flow.status)} | ${escapeTableCell(summarizeFlowHighlight(flow))} |`);
  lines.push(`| **Demo Video** | ${badge(video.status)} | ${escapeTableCell(summarizeVideoHighlight(video))} |`);
  lines.push(`| **Perf Median** | ${badge(perf.status)} | ${escapeTableCell(summarizePerfHighlight(perf))} |`);
  lines.push(`| **A11y Gate** | ${badge(a11y.status)} | ${escapeTableCell(summarizeA11yHighlight(a11y))} |`);
  lines.push('');

  if (flow.status !== 'skipped') {
    lines.push('### Flow QA');
    lines.push('');
    const meta = [];
    if (flow.suiteId) meta.push(`Suite: \`${flow.suiteId}\``);
    if (flow.runId) meta.push(`Run: \`${flow.runId}\``);
    if (flow.reportPath) meta.push(`Report: \`${flow.reportPath}\``);
    if (meta.length > 0) {
      lines.push(meta.join(' · '));
      lines.push('');
    }

    if (Array.isArray(flow.cases) && flow.cases.length > 0) {
      lines.push('| Case | Title | Status | Notes |');
      lines.push('| --- | --- | --- | --- |');
      for (const item of flow.cases) {
        const note = item.error || item.reason || '—';
        lines.push(
          `| \`${escapeTableCell(item.id)}\` | ${escapeTableCell(item.title)} | ${badge(item.status)} | ${escapeTableCell(note)} |`,
        );
      }
      lines.push('');
    }

    if (Array.isArray(flow.errors) && flow.errors.length > 0) {
      lines.push('**Errors:**');
      for (const err of flow.errors) {
        lines.push(`- ${escapeTableCell(err)}`);
      }
      lines.push('');
    }
  }

  if (video.status === 'recorded' || video.status === 'error') {
    lines.push('### Demo Video');
    lines.push('');
    if (video.status === 'recorded') {
      lines.push(`- **File:** \`${video.path}\``);
      lines.push(`- **Format:** \`${video.format}\`${video.fallbackNote ? ` — ${video.fallbackNote}` : ''}`);
      if (video.caseId) {
        lines.push(`- **Replayed case:** \`${video.caseId}\``);
      }
    } else {
      lines.push(`- **Recording error:** ${escapeTableCell(video.error || 'Unknown error')}`);
    }
    lines.push('');
  }

  if (perf.status !== 'skipped') {
    lines.push('### Perf Median');
    lines.push('');
    const perfMeta = [];
    if (perf.preset) perfMeta.push(`Preset: \`${perf.preset}\``);
    if (perf.runs) perfMeta.push(`Runs: \`${perf.runs}\``);
    if (perf.reportPath) perfMeta.push(`Report: \`${perf.reportPath}\``);
    if (perfMeta.length > 0) {
      lines.push(perfMeta.join(' · '));
      lines.push('');
    }

    if (perf.scores || perf.vitals) {
      const perfDelta = perf.hasBaseline && perf.deltas ? formatSignedDelta(perf.deltas.performance, ' pts', 1) : '';
      const lcpDelta = perf.hasBaseline && perf.deltas ? formatSignedDelta(perf.deltas.lcpMs, ' ms', 0) : '';
      const clsDelta = perf.hasBaseline && perf.deltas ? formatSignedDelta(perf.deltas.cls, '', 3) : '';
      const transferDelta =
        perf.hasBaseline && perf.deltas && typeof perf.deltas.totalTransferBytes === 'number'
          ? formatSignedDelta(perf.deltas.totalTransferBytes / 1024, ' KB', 1)
          : '';

      lines.push('| Metric | Median |');
      lines.push('| --- | --- |');
      lines.push(`| Performance | ${formatScore(perf.scores?.performance ?? perf.score)}/100${perfDelta} |`);
      if (typeof perf.scores?.accessibility === 'number') {
        lines.push(`| Accessibility | ${formatScore(perf.scores.accessibility)}/100 |`);
      }
      if (typeof perf.scores?.bestPractices === 'number') {
        lines.push(`| Best Practices | ${formatScore(perf.scores.bestPractices)}/100 |`);
      }
      if (typeof perf.scores?.seo === 'number') {
        lines.push(`| SEO | ${formatScore(perf.scores.seo)}/100 |`);
      }
      if (perf.vitals) {
        lines.push(`| FCP | ${formatMs(perf.vitals.fcpMs)} |`);
        lines.push(`| LCP | ${formatMs(perf.vitals.lcpMs)}${lcpDelta} |`);
        lines.push(`| TBT | ${formatMs(perf.vitals.tbtMs)} |`);
        lines.push(`| CLS | ${formatCls(perf.vitals.cls)}${clsDelta} |`);
        lines.push(`| Speed Index | ${formatMs(perf.vitals.speedIndexMs)} |`);
      }
      if (typeof perf.transferTotalBytes === 'number') {
        lines.push(`| Total Transfer | ${formatKb(perf.transferTotalBytes)}${transferDelta} |`);
      }
      lines.push('');
    }

    if (Array.isArray(perf.budgetViolations) && perf.budgetViolations.length > 0) {
      lines.push('**Budget violations:**');
      for (const violation of perf.budgetViolations) {
        const text = typeof violation === 'string' ? violation : violation.message || JSON.stringify(violation);
        lines.push(`- ${escapeTableCell(text)}`);
      }
      lines.push('');
    }

    if (Array.isArray(perf.environmentWarnings) && perf.environmentWarnings.length > 0) {
      lines.push('**Environment warnings:**');
      for (const warning of perf.environmentWarnings) {
        lines.push(`- ${escapeTableCell(warning)}`);
      }
      lines.push('');
    }

    if (perf.error) {
      lines.push(`**Error:** ${escapeTableCell(perf.error)}`);
      lines.push('');
    }
  }

  if (a11y.status !== 'skipped') {
    lines.push('### A11y Gate');
    lines.push('');
    const a11yMeta = [];
    if (Array.isArray(a11y.routes) && a11y.routes.length > 0) {
      a11yMeta.push(`Routes: ${a11y.routes.map((route) => `\`${escapeTableCell(route)}\``).join(', ')}`);
    }
    if (Array.isArray(a11y.themes) && a11y.themes.length > 0) {
      a11yMeta.push(`Themes: ${a11y.themes.map((theme) => `\`${escapeTableCell(theme)}\``).join(', ')}`);
    }
    if (Array.isArray(a11y.viewports) && a11y.viewports.length > 0) {
      a11yMeta.push(`Viewports: ${a11y.viewports.map((vp) => `\`${escapeTableCell(vp)}\``).join(', ')}`);
    }
    if (a11y.failOn) {
      a11yMeta.push(`Fail on: \`${escapeTableCell(a11y.failOn)}\``);
    }
    if (a11y.reportPath) {
      a11yMeta.push(`Report: \`${escapeTableCell(a11y.reportPath)}\``);
    }
    if (a11yMeta.length > 0) {
      lines.push(a11yMeta.join(' · '));
      lines.push('');
    }

    if (a11y.status !== 'error') {
      lines.push('| Metric | Count |');
      lines.push('| --- | --- |');
      lines.push(`| Total violations | ${a11y.totalViolations ?? 0} |`);
      lines.push(`| New violations | ${a11y.newViolations ?? 0} |`);
      lines.push(`| Waived violations | ${a11y.waivedViolations ?? 0} |`);
      lines.push(`| Expired waivers | ${a11y.expiredWaivers ?? 0} |`);
      lines.push('');
    }

    if (Array.isArray(a11y.topFailingRules) && a11y.topFailingRules.length > 0) {
      lines.push('**Top failing rules:**');
      for (const rule of a11y.topFailingRules) {
        if (typeof rule === 'string') {
          lines.push(`- \`${escapeTableCell(rule)}\``);
        } else if (rule && typeof rule === 'object') {
          const id = escapeTableCell(rule.ruleId || rule.id || 'unknown');
          const detailParts = [];
          if (rule.impact) detailParts.push(escapeTableCell(rule.impact));
          if (typeof rule.count === 'number') detailParts.push(`${rule.count}`);
          const detail = detailParts.length > 0 ? ` (${detailParts.join(', ')})` : '';
          lines.push(`- \`${id}\`${detail}`);
        }
      }
      lines.push('');
    }

    if (a11y.error) {
      lines.push(`**Error:** ${escapeTableCell(a11y.error)}`);
      lines.push('');
    }
  }

  lines.push(
    '<sub>Powered by <a href="https://github.com/hyeonse-swing/qa-action">hyeonse-swing/qa-action</a> · <a href="https://www.npmjs.com/package/@ihyeon/flow-qa">@ihyeon/flow-qa</a> · <a href="https://www.npmjs.com/package/@ihyeon/demo-video">@ihyeon/demo-video</a> · <a href="https://www.npmjs.com/package/@ihyeon/perf-median">@ihyeon/perf-median</a> · <a href="https://www.npmjs.com/package/@ihyeon/a11y-gate">@ihyeon/a11y-gate</a></sub>',
  );

  return `${lines.join('\n')}\n`;
}

/**
 * Format the idempotent PR comment body with the hidden marker tag.
 */
export function formatCommentBody(result) {
  return `${COMMENT_MARKER}\n${buildSummaryMarkdown(result)}`;
}
