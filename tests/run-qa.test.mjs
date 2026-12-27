import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseAndValidateConfig, runQaAction, startStaticServer } from '../scripts/run-qa.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN_QA_SCRIPT = path.join(REPO_ROOT, 'scripts', 'run-qa.mjs');

function rawHttpGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: rawPath, method: 'GET' },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.once('error', reject);
    req.end();
  });
}

test('parseAndValidateConfig rejects invalid inputs and missing gates/targets', () => {
  assert.throws(
    () => parseAndValidateConfig({ INPUT_SERVE_DIR: 'fixtures/demo-site', INPUT_SUITE: 'fixtures/demo-suite.json', INPUT_RECORD_VIDEO: 'sometimes' }, REPO_ROOT),
    /Invalid record-video/,
  );

  assert.throws(
    () => parseAndValidateConfig({ INPUT_SERVE_DIR: 'fixtures/demo-site', INPUT_SUITE: 'fixtures/demo-suite.json', INPUT_VIDEO_FORMAT: 'avi' }, REPO_ROOT),
    /Invalid video-format/,
  );

  assert.throws(
    () => parseAndValidateConfig({ INPUT_SERVE_DIR: 'fixtures/demo-site', INPUT_PERF_RUNS: '1', INPUT_PERF_PRESET: 'tablet' }, REPO_ROOT),
    /Invalid perf-preset/,
  );

  assert.throws(
    () => parseAndValidateConfig({ INPUT_SERVE_DIR: 'fixtures/demo-site', INPUT_PERF_RUNS: '-2' }, REPO_ROOT),
    /Invalid perf-runs/,
  );

  assert.throws(
    () => parseAndValidateConfig({ INPUT_SERVE_DIR: 'fixtures/demo-site', INPUT_PERF_RUNS: '0' }, REPO_ROOT),
    /At least one gate must be enabled/,
  );

  assert.throws(
    () => parseAndValidateConfig({ INPUT_SUITE: 'fixtures/demo-suite.json' }, REPO_ROOT),
    /Set target-url, the caller env QA_ACTION_TARGET_URL, or serve-dir/,
  );

  assert.throws(
    () => parseAndValidateConfig({ INPUT_SUITE: 'fixtures/demo-suite.json', INPUT_TARGET_URL: 'ftp://example.com' }, REPO_ROOT),
    /Invalid target-url protocol/,
  );

  assert.throws(
    () =>
      parseAndValidateConfig(
        { INPUT_SERVE_DIR: 'fixtures/demo-site', INPUT_A11Y_ROUTES: '/', INPUT_A11Y_FAIL_ON: 'extreme' },
        REPO_ROOT,
      ),
    /Invalid a11y-fail-on/,
  );

  const a11yOnly = parseAndValidateConfig(
    { INPUT_SERVE_DIR: 'fixtures/demo-site', INPUT_A11Y_ROUTES: '/,/about' },
    REPO_ROOT,
  );
  assert.equal(a11yOnly.suite, null);
  assert.equal(a11yOnly.perfRuns, 0);
  assert.equal(a11yOnly.a11yRoutes, '/,/about');
  assert.equal(a11yOnly.a11yThemes, 'light,dark');
  assert.equal(a11yOnly.a11yViewports, 'desktop,mobile');
  assert.equal(a11yOnly.a11yFailOn, 'moderate');
});

test('public and secret-backed target URLs follow distinct inputs', () => {
  const suite = { INPUT_SUITE: 'fixtures/demo-suite.json' };
  const fixtureUrl = 'https://example.test/?synthetic=PRIVATE_MARKER';
  const config = parseAndValidateConfig({ ...suite, QA_ACTION_TARGET_URL: fixtureUrl }, REPO_ROOT);
  assert.equal(config.targetUrl, fixtureUrl);
  assert.equal(config.recordVideo, 'never');
  assert.equal(config.includeRawArtifacts, false);
  assert.deepEqual(config.versions, {
    flowQa: '0.16.5', demoVideo: '0.5.3', perfMedian: '0.1.7', a11yGate: '0.1.5',
  });
  assert.throws(() => parseAndValidateConfig({ ...suite, INPUT_FLOW_QA_VERSION: 'latest',
    INPUT_TARGET_URL: 'https://example.test/' }, REPO_ROOT), /exact stable npm versions/);
  assert.throws(() => parseAndValidateConfig({ ...suite, INPUT_TARGET_URL: fixtureUrl }, REPO_ROOT),
    { message: /Public target-url must omit queries and fragments/ });
  assert.throws(() => parseAndValidateConfig({ ...suite, INPUT_TARGET_URL: 'https://user:pass@example.test/' }, REPO_ROOT),
    /Do not embed credentials/);
  assert.throws(() => parseAndValidateConfig({ ...suite, INPUT_TARGET_URL: 'https://example.test/',
    QA_ACTION_TARGET_URL: fixtureUrl }, REPO_ROOT), /Choose either a public target-url/);
});

test('startStaticServer serves files on 127.0.0.1 and blocks path traversal and symlink escapes', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qa-action-static-'));
  const siteDir = path.join(tmpDir, 'site');
  const outsideSecret = path.join(tmpDir, 'secret.txt');
  await mkdir(siteDir, { recursive: true });
  await writeFile(path.join(siteDir, 'index.html'), '<h1>Hello Static</h1>', 'utf8');
  await writeFile(outsideSecret, 'TOP-SECRET-VALUE', 'utf8');

  let symlinkCreated = false;
  try {
    await symlink(outsideSecret, path.join(siteDir, 'escape.txt'));
    symlinkCreated = true;
  } catch {
    // Symlink creation may require elevated permissions on Windows.
  }

  const server = await startStaticServer(siteDir);
  try {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/);

    const okRes = await rawHttpGet(server.port, '/');
    assert.equal(okRes.status, 200);
    assert.match(okRes.body, /Hello Static/);

    const dotDotRes = await rawHttpGet(server.port, '/../secret.txt');
    assert.equal(dotDotRes.status, 403);
    assert.doesNotMatch(dotDotRes.body, /TOP-SECRET/);

    const encodedTraversalRes = await rawHttpGet(server.port, '/%2e%2e/secret.txt');
    assert.equal(encodedTraversalRes.status, 403);
    assert.doesNotMatch(encodedTraversalRes.body, /TOP-SECRET/);

    const backslashRes = await rawHttpGet(server.port, '/..\\secret.txt');
    assert.equal(backslashRes.status, 403);

    if (symlinkCreated) {
      const symlinkRes = await rawHttpGet(server.port, '/escape.txt');
      assert.equal(symlinkRes.status, 403);
      assert.doesNotMatch(symlinkRes.body, /TOP-SECRET/);
    }
  } finally {
    await server.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});

async function writeMockBins(
  binDir,
  { flowShouldFail = false, perfShouldFailBudget = false, a11yShouldFail = false, a11yWithWaivers = false } = {},
) {
  const flowBin = path.join(binDir, 'mock-flow-qa.mjs');
  const videoBin = path.join(binDir, 'mock-demo-video.mjs');
  const perfBin = path.join(binDir, 'mock-perf-median.mjs');
  const a11yBin = path.join(binDir, 'mock-a11y-gate.mjs');

  await writeFile(
    flowBin,
    `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const cmd = args[0];
const wsIndex = args.indexOf('--workspace');
const workspace = wsIndex >= 0 ? args[wsIndex + 1] : args[1];

if (cmd === 'init') {
  mkdirSync(path.join(workspace, '.flowqa', 'runs'), { recursive: true });
  process.exit(0);
}

if (cmd === 'connect') {
  const url = args[args.indexOf('--url') + 1];
  // Verify the ephemeral static server is actually reachable!
  const res = await fetch(url);
  if (!res.ok) throw new Error('Target URL unreachable: ' + res.status);
  writeFileSync(path.join(workspace, 'target.txt'), url, 'utf8');
  process.exit(0);
}

if (cmd === 'run') {
  const suitePath = args[1];
  const suiteRaw = readFileSync(suitePath, 'utf8');
  const targetUrl = readFileSync(path.join(workspace, 'target.txt'), 'utf8').trim();
  const runId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const runDir = path.join(workspace, '.flowqa', 'runs', runId);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(path.join(runDir, 'suite.json'), suiteRaw, 'utf8');

  const failed = ${JSON.stringify(flowShouldFail)};
  const report = {
    schemaVersion: 'flow-qa/report-1',
    runId,
    suiteId: 'qa-action-demo',
    suiteHash: 'mock-hash',
    target: { name: 'target', url: targetUrl },
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    status: failed ? 'failed' : 'passed',
    cases: [
      {
        id: 'TC-001',
        title: 'Submit greeting form and verify confirmation',
        status: failed ? 'failed' : 'passed',
        attempts: [
          {
            index: 1,
            status: failed ? 'failed' : 'passed',
            error: failed ? { code: 'ASSERT_TEXT', message: 'Expected Ready, got Idle' } : undefined,
          },
        ],
      },
    ],
    errors: [],
  };
  const jsonPath = path.join(runDir, 'qa-report.json');
  const mdPath = path.join(runDir, 'qa-report.md');
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  writeFileSync(mdPath, '# Mock QA Report\\n', 'utf8');
  console.log('Run result: ' + report.status);
  console.log('QA report: ' + mdPath);
  console.log('Raw result: ' + jsonPath);
  process.exit(failed ? 1 : 0);
}

process.exit(0);
`,
    'utf8',
  );

  await writeFile(
    videoBin,
    `import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args[0] !== 'replay') process.exit(0);
const runDir = args[1];
const caseId = args[args.indexOf('--case') + 1];
const outPath = args[args.indexOf('--out') + 1];
const format = args[args.indexOf('--format') + 1];

if (!existsSync(path.join(runDir, 'qa-report.json'))) {
  console.error('Missing qa-report.json in ' + runDir);
  process.exit(1);
}
if (!outPath.endsWith('.' + format)) {
  console.error('Extension mismatch for format ' + format);
  process.exit(1);
}

writeFileSync(outPath, 'MOCK-VIDEO-' + format + '-' + caseId, 'utf8');
// Simulate demo-video exit code 2 when replaying a failing case while still producing video.
const failed = ${JSON.stringify(flowShouldFail)};
process.exit(failed ? 2 : 0);
`,
    'utf8',
  );

  await writeFile(
    perfBin,
    `import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const cmd = args[0];

if (cmd === 'measure') {
  const url = args[args.indexOf('--url') + 1];
  const preset = args[args.indexOf('--preset') + 1];
  const runs = Number(args[args.indexOf('--runs') + 1]);
  const outPath = args[args.indexOf('--out') + 1];

  // Confirm served URL is live during perf measurement too!
  const res = await fetch(url);
  if (!res.ok) throw new Error('Perf URL unreachable: ' + res.status);

  const score = ${perfShouldFailBudget ? 68 : 97};
  const report = {
    schemaVersion: 'perf-median/report-1',
    toolVersion: '0.1.2',
    measuredAt: new Date().toISOString(),
    url,
    path: new URL(url).pathname,
    preset,
    runsRequested: runs,
    warmupRuns: 0,
    environment: { fingerprint: 'mock-fp' },
    runs: [{ index: 1 }],
    summary: {
      scores: {
        performance: { median: score },
        accessibility: { median: 100 },
        bestPractices: { median: 100 },
        seo: { median: 100 },
      },
      vitals: {
        fcpMs: { median: 280 },
        lcpMs: { median: 450 },
        tbtMs: { median: 5 },
        cls: { median: 0.001 },
        speedIndexMs: { median: 320 },
      },
      transferBytes: { total: { median: 12288 } },
    },
  };
  writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  process.exit(0);
}

if (cmd === 'compare') {
  const outPath = args[args.indexOf('--out') + 1];
  const failBudget = ${JSON.stringify(perfShouldFailBudget)};
  const comparison = {
    schemaVersion: 'perf-median/comparison-1',
    passed: !failBudget,
    environmentMatch: true,
    environmentWarnings: [],
    scores: [{ metric: 'performance', delta: failBudget ? -18 : 1 }],
    vitals: [
      { metric: 'lcpMs', delta: failBudget ? 300 : -20 },
      { metric: 'cls', delta: 0 },
    ],
    transfer: [{ metric: 'total', delta: 0 }],
    budgetViolations: failBudget
      ? [{ metric: 'performance', kind: 'absolute', limit: 90, actual: 68, unit: ' pts', message: 'performance median 68 pts is below minimum 90 pts.' }]
      : [],
  };
  writeFileSync(outPath, JSON.stringify(comparison, null, 2), 'utf8');
  process.exit(failBudget ? 1 : 0);
}

process.exit(0);
`,
    'utf8',
  );

  await writeFile(
    a11yBin,
    `import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const cmd = args[0];

if (cmd === 'scan') {
  const url = args[args.indexOf('--url') + 1];
  const routes = args[args.indexOf('--routes') + 1].split(',').map((r) => r.trim()).filter(Boolean);
  const themes = args[args.indexOf('--themes') + 1].split(',').map((t) => t.trim()).filter(Boolean);
  const viewports = args[args.indexOf('--viewports') + 1].split(',').map((v) => v.trim()).filter(Boolean);
  const outPath = args[args.indexOf('--out') + 1];
  const reportOutPath = args[args.indexOf('--report-out') + 1];

  const res = await fetch(url);
  if (!res.ok) throw new Error('A11y URL unreachable: ' + res.status);

  const shouldFail = ${JSON.stringify(a11yShouldFail)};
  const violations = shouldFail
    ? [
        {
          fingerprint: 'fp-1',
          route: routes[0] || '/',
          theme: themes[0] || 'light',
          viewport: viewports[0] || 'desktop',
          ruleId: 'color-contrast',
          impact: 'serious',
          target: ['button.submit'],
        },
        {
          fingerprint: 'fp-2',
          route: routes[0] || '/',
          theme: themes[1] || 'dark',
          viewport: viewports[0] || 'desktop',
          ruleId: 'color-contrast',
          impact: 'serious',
          target: ['button.submit'],
        },
        {
          fingerprint: 'fp-3',
          route: routes[0] || '/',
          theme: themes[0] || 'light',
          viewport: viewports[0] || 'desktop',
          ruleId: 'label',
          impact: 'critical',
          target: ['input#email'],
        },
      ]
    : [];

  const report = {
    schemaVersion: 'a11y-gate/report-1',
    generatedAt: new Date().toISOString(),
    toolVersion: '0.1.0',
    origin: new URL(url).origin,
    routes,
    themes,
    viewports: viewports.map((name) => ({ name, width: name === 'mobile' ? 390 : 1280, height: name === 'mobile' ? 844 : 800 })),
    tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    axeVersion: '4.14.1',
    targets: [],
    summary: {
      totalTargets: routes.length * themes.length * viewports.length,
      totalViolations: violations.length,
      byImpact: { unknown: 0, minor: 0, moderate: 0, serious: shouldFail ? 2 : 0, critical: shouldFail ? 1 : 0 },
      byTheme: { light: shouldFail ? 2 : 0, dark: shouldFail ? 1 : 0 },
    },
    violations,
  };

  writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  if (reportOutPath) {
    writeFileSync(reportOutPath, '# Mock A11y Gate Report\\n', 'utf8');
  }
  process.exit(shouldFail ? 1 : 0);
}

if (cmd === 'compare') {
  const outPath = args[args.indexOf('--out') + 1];
  const shouldFail = ${JSON.stringify(a11yShouldFail)};
  const withWaivers = ${JSON.stringify(a11yWithWaivers)};
  const newViolations = shouldFail
    ? [
        { fingerprint: 'fp-1', route: '/', theme: 'light', viewport: 'desktop', ruleId: 'color-contrast', impact: 'serious', target: ['button.submit'] },
        { fingerprint: 'fp-3', route: '/', theme: 'light', viewport: 'desktop', ruleId: 'label', impact: 'critical', target: ['input#email'] },
      ]
    : [];
  const comparison = {
    schemaVersion: 'a11y-gate/comparison-1',
    comparedAt: new Date().toISOString(),
    passed: !shouldFail,
    failOn: args[args.indexOf('--fail-on') + 1] || 'moderate',
    failOnExpiredWaivers: true,
    hasBaseline: true,
    origin: 'http://127.0.0.1',
    routes: ['/'],
    themes: ['light', 'dark'],
    viewports: ['desktop', 'mobile'],
    tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    summary: {
      totalCurrent: shouldFail ? 3 : withWaivers ? 1 : 0,
      newCount: newViolations.length,
      resolvedCount: 0,
      persistedCount: 0,
      waivedCount: withWaivers ? 1 : 0,
      expiredWaiverCount: shouldFail && withWaivers ? 1 : 0,
      failingNewCount: newViolations.length,
    },
    newViolations,
    resolvedViolations: [],
    persistedViolations: [],
    waivedViolations: [],
    expiredWaivers: [],
  };
  writeFileSync(outPath, JSON.stringify(comparison, null, 2), 'utf8');
  process.exit(shouldFail ? 1 : 0);
}

process.exit(0);
`,
    'utf8',
  );

  return { flowBin, videoBin, perfBin, a11yBin };
}

test('run-qa.mjs CLI executes failure -> on-failure WebM video replay -> perf budget fail -> writes outputs & exits 1', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qa-action-e2e-fail-'));
  try {
    const binDir = path.join(tmpDir, 'bins');
    await mkdir(binDir, { recursive: true });
    const { flowBin, videoBin, perfBin } = await writeMockBins(binDir, {
      flowShouldFail: true,
      perfShouldFailBudget: true,
    });

    const budgetPath = path.join(tmpDir, 'budget.json');
    await writeFile(budgetPath, JSON.stringify({ schemaVersion: 'perf-median/budget-1', minPerformanceScore: 90 }), 'utf8');

    const stepSummaryPath = path.join(tmpDir, 'step-summary.md');
    const githubOutputPath = path.join(tmpDir, 'github-output.txt');
    const artifactDir = path.join(tmpDir, 'out-artifacts');

    const proc = spawnSync(process.execPath, [RUN_QA_SCRIPT], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        INPUT_SERVE_DIR: 'fixtures/demo-site',
        INPUT_SERVE_PATH: '/',
        INPUT_SUITE: 'fixtures/demo-suite.json',
        INPUT_RECORD_VIDEO: 'on-failure',
        INPUT_VIDEO_FORMAT: 'auto',
        INPUT_PERF_RUNS: '2',
        INPUT_PERF_PRESET: 'desktop',
        INPUT_PERF_BUDGET: budgetPath,
        INPUT_ARTIFACT_DIR: artifactDir,
        INPUT_INCLUDE_RAW_ARTIFACTS: 'true',
        QA_ACTION_FLOW_BIN: flowBin,
        QA_ACTION_VIDEO_BIN: videoBin,
        QA_ACTION_PERF_BIN: perfBin,
        QA_ACTION_HAS_FFMPEG: 'false',
        GITHUB_STEP_SUMMARY: stepSummaryPath,
        GITHUB_OUTPUT: githubOutputPath,
      },
    });

    assert.equal(proc.status, 1, `Expected exit 1, got ${proc.status}\nstderr: ${proc.stderr}`);

    // Verify all artifacts were saved BEFORE exiting 1
    assert.ok(existsSync(path.join(artifactDir, 'summary.json')));
    assert.ok(existsSync(path.join(artifactDir, 'summary.md')));
    assert.ok(existsSync(path.join(artifactDir, 'flow-qa', 'qa-report.json')));
    assert.ok(existsSync(path.join(artifactDir, 'video', 'replay.webm')));
    assert.ok(existsSync(path.join(artifactDir, 'perf-median', 'perf-report.json')));

    const summary = JSON.parse(await readFile(path.join(artifactDir, 'summary.json'), 'utf8'));
    assert.equal(summary.passed, false);
    assert.equal(summary.flow.status, 'failed');
    assert.equal(summary.video.status, 'recorded');
    assert.equal(summary.video.format, 'webm');
    const details = JSON.parse(await readFile(path.join(artifactDir, 'summary-details.json'), 'utf8'));
    assert.match(details.video.fallbackNote, /WebM/);
    assert.equal(summary.perf.status, 'failed');
    assert.equal(summary.perf.score, 68);
    assert.equal(summary.perf.budgetViolationCount, 1);

    const stepSummary = await readFile(stepSummaryPath, 'utf8');
    assert.match(stepSummary, /@ihyeon QA Action — Failed/);
    assert.match(stepSummary, /Score 68\/100 · 1 budget violation/);
    assert.doesNotMatch(stepSummary, /performance median|replay\.webm|TC-001/);

    const ghOutputs = await readFile(githubOutputPath, 'utf8');
    assert.match(ghOutputs, /passed<<ghadelimiter_[0-9a-f]+\nfalse\nghadelimiter_/);
    assert.match(ghOutputs, /flow-status<<ghadelimiter_[0-9a-f]+\nfailed\nghadelimiter_/);
    assert.match(ghOutputs, /perf-status<<ghadelimiter_[0-9a-f]+\nfailed\nghadelimiter_/);
    assert.match(ghOutputs, /perf-score<<ghadelimiter_[0-9a-f]+\n68\nghadelimiter_/);
    assert.match(ghOutputs, /a11y-status<<ghadelimiter_[0-9a-f]+\nskipped\nghadelimiter_/);
    assert.match(ghOutputs, /a11y-new-violations<<ghadelimiter_[0-9a-f]+\n\nghadelimiter_/);
    assert.match(ghOutputs, /video-path<<ghadelimiter_[0-9a-f]+\n.*replay\.webm\nghadelimiter_/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('runQaAction passes with the default privacy settings and keeps reports temporary', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qa-action-e2e-pass-'));
  try {
    const binDir = path.join(tmpDir, 'bins');
    await mkdir(binDir, { recursive: true });
    const { flowBin, videoBin, perfBin } = await writeMockBins(binDir, {
      flowShouldFail: false,
      perfShouldFailBudget: false,
    });

    const artifactDir = path.join(tmpDir, 'out-pass');
    const options = {
      cwd: REPO_ROOT,
      logger: { log: () => {} },
      env: {
        ...process.env,
        INPUT_SERVE_DIR: 'fixtures/demo-site',
        INPUT_SUITE: 'fixtures/demo-suite.json',
        INPUT_PERF_RUNS: '1',
        INPUT_ARTIFACT_DIR: artifactDir,
        QA_ACTION_FLOW_BIN: flowBin,
        QA_ACTION_VIDEO_BIN: videoBin,
        QA_ACTION_PERF_BIN: perfBin,
      },
    };
    const result = await runQaAction(options);

    assert.equal(result.passed, true);
    assert.equal(result.flow.status, 'passed');
    assert.equal(result.video.status, 'skipped');
    assert.equal(result.video.path, null);
    assert.equal(result.perf.status, 'passed');
    assert.equal(result.perf.score, 97);
    assert.equal(result.flow.reportPath, null);
    assert.equal(result.perf.reportPath, null);
    assert.ok(!existsSync(path.join(artifactDir, 'summary-details.json')));
    assert.ok(!existsSync(path.join(artifactDir, 'flow-qa')));
    assert.ok(!existsSync(path.join(artifactDir, 'perf-median')));
    assert.ok(existsSync(path.join(artifactDir, 'summary.md')));
    const repeated = await runQaAction(options);
    assert.equal(repeated.passed, true);
    const raw = await runQaAction({
      ...options, env: { ...options.env, INPUT_INCLUDE_RAW_ARTIFACTS: 'true' },
    });
    assert.equal(raw.passed, true);
    const detailsPath = path.join(artifactDir, 'summary-details.json');
    const before = await readFile(detailsPath, 'utf8');
    await assert.rejects(runQaAction(options), /artifact-dir contains existing data/);
    assert.equal(await readFile(detailsPath, 'utf8'), before);

    const legacyDir = path.join(tmpDir, 'legacy-artifacts');
    await mkdir(legacyDir);
    const legacySummary = '{"schemaVersion":"qa-action/summary-1","target":"SYNTHETIC_PRIVATE"}';
    await writeFile(path.join(legacyDir, 'summary.json'), legacySummary);
    await writeFile(path.join(legacyDir, 'summary.md'), 'SYNTHETIC_PRIVATE');
    await assert.rejects(runQaAction({
      ...options, env: { ...options.env, INPUT_ARTIFACT_DIR: legacyDir },
    }), /artifact-dir contains existing data/);
    assert.equal(await readFile(path.join(legacyDir, 'summary.json'), 'utf8'), legacySummary);

  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('runQaAction supports a11y-only passing mode and writes a11y outputs & artifacts', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qa-action-a11y-pass-'));
  try {
    const binDir = path.join(tmpDir, 'bins');
    await mkdir(binDir, { recursive: true });
    const { a11yBin } = await writeMockBins(binDir, { a11yShouldFail: false });

    const artifactDir = path.join(tmpDir, 'out-a11y-pass');
    const githubOutputPath = path.join(tmpDir, 'github-output.txt');

    const result = await runQaAction({
      cwd: REPO_ROOT,
      logger: { log: () => {} },
      env: {
        ...process.env,
        INPUT_SERVE_DIR: 'fixtures/demo-site',
        INPUT_A11Y_ROUTES: '/',
        INPUT_A11Y_THEMES: 'light,dark',
        INPUT_A11Y_VIEWPORTS: 'desktop,mobile',
        INPUT_A11Y_FAIL_ON: 'moderate',
        INPUT_ARTIFACT_DIR: artifactDir,
        INPUT_INCLUDE_RAW_ARTIFACTS: 'true',
        QA_ACTION_A11Y_BIN: a11yBin,
        GITHUB_OUTPUT: githubOutputPath,
      },
    });

    assert.equal(result.passed, true);
    assert.equal(result.flow.status, 'skipped');
    assert.equal(result.perf.status, 'skipped');
    assert.equal(result.a11y.status, 'passed');
    assert.equal(result.a11y.newViolations, 0);
    assert.equal(result.a11y.totalViolations, 0);
    assert.ok(existsSync(path.join(artifactDir, 'a11y-report.json')));
    assert.ok(existsSync(path.join(artifactDir, 'a11y-report.md')));

    const summaryMd = await readFile(path.join(artifactDir, 'summary.md'), 'utf8');
    assert.match(summaryMd, /\*\*A11y Gate\*\*/);
    assert.match(summaryMd, /\*\*A11y Gate\*\* \| ✅ Passed/);

    const ghOutputs = await readFile(githubOutputPath, 'utf8');
    assert.match(ghOutputs, /passed<<ghadelimiter_[0-9a-f]+\ntrue\nghadelimiter_/);
    assert.match(ghOutputs, /a11y-status<<ghadelimiter_[0-9a-f]+\npassed\nghadelimiter_/);
    assert.match(ghOutputs, /a11y-new-violations<<ghadelimiter_[0-9a-f]+\n0\nghadelimiter_/);
    assert.match(ghOutputs, /a11y-report-path<<ghadelimiter_[0-9a-f]+\n.*a11y-report\.json\nghadelimiter_/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('run-qa.mjs CLI fails overall gate on a11y baseline regression after writing artifacts and outputs', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qa-action-a11y-fail-'));
  try {
    const binDir = path.join(tmpDir, 'bins');
    await mkdir(binDir, { recursive: true });
    const { a11yBin } = await writeMockBins(binDir, { a11yShouldFail: true, a11yWithWaivers: true });

    const baselinePath = path.join(tmpDir, 'a11y-baseline.json');
    await writeFile(
      baselinePath,
      JSON.stringify({ schemaVersion: 'a11y-gate/baseline-1', generatedAt: new Date().toISOString(), entries: [] }),
      'utf8',
    );

    const artifactDir = path.join(tmpDir, 'out-a11y-fail');
    const githubOutputPath = path.join(tmpDir, 'github-output.txt');

    const proc = spawnSync(process.execPath, [RUN_QA_SCRIPT], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        INPUT_SERVE_DIR: 'fixtures/demo-site',
        INPUT_A11Y_ROUTES: '/',
        INPUT_A11Y_BASELINE: baselinePath,
        INPUT_A11Y_FAIL_ON: 'serious',
        INPUT_ARTIFACT_DIR: artifactDir,
        INPUT_INCLUDE_RAW_ARTIFACTS: 'true',
        QA_ACTION_A11Y_BIN: a11yBin,
        GITHUB_OUTPUT: githubOutputPath,
      },
    });

    assert.equal(proc.status, 1, `Expected exit 1, got ${proc.status}\nstderr: ${proc.stderr}`);
    assert.ok(existsSync(path.join(artifactDir, 'a11y-report.json')));
    assert.ok(existsSync(path.join(artifactDir, 'a11y-report.md')));
    assert.ok(existsSync(path.join(artifactDir, 'a11y-compare.json')));

    const summary = JSON.parse(await readFile(path.join(artifactDir, 'summary.json'), 'utf8'));
    assert.equal(summary.passed, false);
    assert.equal(summary.a11y.status, 'failed');
    assert.equal(summary.a11y.totalViolations, 3);
    assert.equal(summary.a11y.newViolations, 2);
    assert.equal(summary.a11y.waivedViolations, 1);
    assert.equal(summary.a11y.expiredWaivers, 1);
    assert.equal(summary.a11y.topFailingRules, undefined);
    const details = JSON.parse(await readFile(path.join(artifactDir, 'summary-details.json'), 'utf8'));
    assert.deepEqual(details.a11y.topFailingRules.map((r) => r.ruleId), ['label', 'color-contrast']);

    const summaryMd = await readFile(path.join(artifactDir, 'summary.md'), 'utf8');
    assert.doesNotMatch(summaryMd, /Top failing rules|color-contrast/);
    assert.match(summaryMd, /2 new · 3 total · 1 waived/);

    const ghOutputs = await readFile(githubOutputPath, 'utf8');
    assert.match(ghOutputs, /passed<<ghadelimiter_[0-9a-f]+\nfalse\nghadelimiter_/);
    assert.match(ghOutputs, /a11y-status<<ghadelimiter_[0-9a-f]+\nfailed\nghadelimiter_/);
    assert.match(ghOutputs, /a11y-new-violations<<ghadelimiter_[0-9a-f]+\n2\nghadelimiter_/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('demo fixture suite JSON matches flow-qa/suite-1 structure and serves cleanly', async () => {
  const suitePath = path.join(REPO_ROOT, 'fixtures', 'demo-suite.json');
  const suite = JSON.parse(await readFile(suitePath, 'utf8'));
  assert.equal(suite.schemaVersion, 'flow-qa/suite-1');
  assert.equal(suite.platform, 'web');
  assert.ok(Array.isArray(suite.cases) && suite.cases.length >= 1);
  assert.ok(suite.cases[0].steps.some((step) => step.type.startsWith('assert')));

  const server = await startStaticServer(path.join(REPO_ROOT, 'fixtures', 'demo-site'));
  try {
    const res = await fetch(server.url);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<h1>QA Action Demo<\/h1>/);
  } finally {
    await server.close();
  }
});
