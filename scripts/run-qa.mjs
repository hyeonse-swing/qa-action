import { isDeepStrictEqual } from 'node:util';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { appendFile, copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildShareableSummary, buildSummaryMarkdown } from './summarize.mjs';

const DEFAULT_TOOL_VERSIONS = Object.freeze({
  flowQa: '0.16.5',
  demoVideo: '0.5.3',
  perfMedian: '0.1.7',
  a11yGate: '0.1.5',
});
class ActionConfigError extends Error {}

const EXACT_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

const VALID_RECORD_VIDEO = new Set(['on-failure', 'always', 'never']);
const VALID_VIDEO_FORMAT = new Set(['auto', 'mp4', 'webm']);
const VALID_PERF_PRESET = new Set(['desktop', 'mobile']);
const VALID_A11Y_FAIL_ON = new Set(['critical', 'serious', 'moderate', 'minor']);
const A11Y_IMPACT_RANK = {
  unknown: 0,
  minor: 1,
  moderate: 2,
  serious: 3,
  critical: 4,
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
};

function cleanInput(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

/**
 * Parse and validate all action inputs from environment variables.
 */
export function parseAndValidateConfig(env = process.env, cwd = process.cwd()) {
  const workingDirectory = path.resolve(cwd, cleanInput(env.INPUT_WORKING_DIRECTORY, '.'));
  const suite = cleanInput(env.INPUT_SUITE);
  const publicUrl = cleanInput(env.INPUT_TARGET_URL);
  const secretUrl = cleanInput(env.QA_ACTION_TARGET_URL);
  if (publicUrl && secretUrl) {
    throw new ActionConfigError('Choose either a public target-url or the caller env QA_ACTION_TARGET_URL.');
  }
  const targetUrl = secretUrl || publicUrl;
  const serveDir = cleanInput(env.INPUT_SERVE_DIR);
  const rawServePath = cleanInput(env.INPUT_SERVE_PATH, '/');
  const servePath = rawServePath.startsWith('/') ? rawServePath : `/${rawServePath}`;

  const recordVideo = cleanInput(env.INPUT_RECORD_VIDEO, 'never');
  if (!VALID_RECORD_VIDEO.has(recordVideo)) {
    throw new Error(`Invalid record-video. Expected one of: on-failure, always, never.`);
  }

  const videoFormat = cleanInput(env.INPUT_VIDEO_FORMAT, 'auto');
  if (!VALID_VIDEO_FORMAT.has(videoFormat)) {
    throw new Error(`Invalid video-format. Expected one of: auto, mp4, webm.`);
  }

  const perfPreset = cleanInput(env.INPUT_PERF_PRESET, 'desktop');
  if (!VALID_PERF_PRESET.has(perfPreset)) {
    throw new Error(`Invalid perf-preset. Expected one of: desktop, mobile.`);
  }

  const perfRunsRaw = cleanInput(env.INPUT_PERF_RUNS, '0');
  const perfRuns = Number(perfRunsRaw);
  if (!Number.isInteger(perfRuns) || perfRuns < 0) {
    throw new Error(`Invalid perf-runs. Expected a non-negative integer.`);
  }

  const a11yRoutes = cleanInput(env.INPUT_A11Y_ROUTES);
  const a11yThemes = cleanInput(env.INPUT_A11Y_THEMES, 'light,dark');
  const a11yViewports = cleanInput(env.INPUT_A11Y_VIEWPORTS, 'desktop,mobile');
  const a11yBaseline = cleanInput(env.INPUT_A11Y_BASELINE);
  const a11yFailOn = cleanInput(env.INPUT_A11Y_FAIL_ON, 'moderate');
  if (!VALID_A11Y_FAIL_ON.has(a11yFailOn)) {
    throw new Error(`Invalid a11y-fail-on. Expected one of: critical, serious, moderate, minor.`);
  }

  if (!suite && perfRuns === 0 && !a11yRoutes) {
    throw new Error(
      'At least one gate must be enabled: provide "suite", set "perf-runs" > 0, or provide "a11y-routes".',
    );
  }

  if (!targetUrl && !serveDir) {
    throw new ActionConfigError('Set target-url, the caller env QA_ACTION_TARGET_URL, or serve-dir.');
  }

  if (targetUrl) {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      throw new ActionConfigError('Invalid target-url. Expected a valid HTTP(S) URL.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ActionConfigError('Invalid target-url protocol. Expected http: or https:.');
    }
    if (parsed.username || parsed.password) {
      throw new ActionConfigError('Do not embed credentials in a QA target URL.');
    }
    if (publicUrl && /[?#]/.test(publicUrl)) {
      throw new ActionConfigError('Public target-url must omit queries and fragments. Set QA_ACTION_TARGET_URL from a GitHub secret if needed.');
    }
    if (secretUrl && parsed.protocol !== 'https:') {
      throw new ActionConfigError('QA_ACTION_TARGET_URL requires HTTPS.');
    }
  }

  const perfBaseline = cleanInput(env.INPUT_PERF_BASELINE);
  const perfBudget = cleanInput(env.INPUT_PERF_BUDGET);
  const artifactDir = cleanInput(env.INPUT_ARTIFACT_DIR, '.ihyeon-qa-action');
  const includeRawArtifacts = cleanInput(env.INPUT_INCLUDE_RAW_ARTIFACTS, 'false');
  if (includeRawArtifacts !== 'true' && includeRawArtifacts !== 'false') {
    throw new Error('include-raw-artifacts must be true or false.');
  }

  const versions = {
    flowQa: cleanInput(env.INPUT_FLOW_QA_VERSION, DEFAULT_TOOL_VERSIONS.flowQa),
    demoVideo: cleanInput(env.INPUT_DEMO_VIDEO_VERSION, DEFAULT_TOOL_VERSIONS.demoVideo),
    perfMedian: cleanInput(env.INPUT_PERF_MEDIAN_VERSION, DEFAULT_TOOL_VERSIONS.perfMedian),
    a11yGate: cleanInput(env.INPUT_A11Y_GATE_VERSION, DEFAULT_TOOL_VERSIONS.a11yGate),
  };
  if (Object.values(versions).some((value) => !EXACT_VERSION.test(value))) {
    throw new Error('QA tool versions must be exact stable npm versions such as 0.1.0.');
  }

  return {
    workingDirectory,
    suite: suite ? path.resolve(workingDirectory, suite) : null,
    suiteInput: suite || null,
    targetUrl: targetUrl || null,
    serveDir: serveDir ? path.resolve(workingDirectory, serveDir) : null,
    serveDirInput: serveDir || null,
    servePath,
    recordVideo,
    videoFormat,
    perfRuns,
    perfPreset,
    perfBaseline: perfBaseline ? path.resolve(workingDirectory, perfBaseline) : null,
    perfBudget: perfBudget ? path.resolve(workingDirectory, perfBudget) : null,
    a11yRoutes: a11yRoutes || null,
    a11yThemes,
    a11yViewports,
    a11yBaseline: a11yBaseline ? path.resolve(workingDirectory, a11yBaseline) : null,
    a11yFailOn,
    artifactDir: path.resolve(workingDirectory, artifactDir),
    artifactDirInput: artifactDir,
    includeRawArtifacts: includeRawArtifacts === 'true',
    versions,
    bins: {
      flow: cleanInput(env.QA_ACTION_FLOW_BIN) || null,
      video: cleanInput(env.QA_ACTION_VIDEO_BIN) || null,
      perf: cleanInput(env.QA_ACTION_PERF_BIN) || null,
      a11y: cleanInput(env.QA_ACTION_A11Y_BIN) || null,
    },
    hasFfmpegOverride: cleanInput(env.QA_ACTION_HAS_FFMPEG) || null,
  };
}

function isContainedPath(rootReal, candidateReal) {
  return candidateReal === rootReal || candidateReal.startsWith(`${rootReal}${path.sep}`);
}

/**
 * Start an ephemeral loopback-only static HTTP server with strict path-traversal and symlink protection.
 */
export async function startStaticServer(serveDir) {
  const rootReal = await realpath(serveDir);
  const rootStat = await stat(rootReal);
  if (!rootStat.isDirectory()) {
    throw new Error(`serve-dir is not a directory: ${serveDir}`);
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      const rawUrl = req.url ?? '/';
      const rawPath = rawUrl.split('?')[0].split('#')[0];
      if (rawPath.includes('\0') || rawPath.includes('\\')) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      let decodedPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }

      if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      const segments = decodedPath.split('/').filter(Boolean);
      if (segments.some((seg) => seg === '..')) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      let candidate = path.resolve(rootReal, ...segments);
      if (!isContainedPath(rootReal, candidate)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      let candidateReal;
      try {
        candidateReal = await realpath(candidate);
      } catch (error) {
        if (error?.code === 'ENOENT') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }
        throw error;
      }

      if (!isContainedPath(rootReal, candidateReal)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      let info = await stat(candidateReal);
      if (info.isDirectory()) {
        const indexPath = path.join(candidateReal, 'index.html');
        try {
          candidateReal = await realpath(indexPath);
        } catch (error) {
          if (error?.code === 'ENOENT') {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
            return;
          }
          throw error;
        }
        if (!isContainedPath(rootReal, candidateReal)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        info = await stat(candidateReal);
      }

      if (!info.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const ext = path.extname(candidateReal).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const body = await readFile(candidateReal);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': body.byteLength,
        'Cache-Control': 'no-cache',
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(body);
      }
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    }
  });

  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectPromise);
      resolvePromise();
    });
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const url = `http://127.0.0.1:${port}`;

  return {
    url,
    port,
    close: () =>
      new Promise((resolvePromise) => {
        server.close(() => resolvePromise());
      }),
  };
}

/**
 * Cross-platform resolution for npm CLI without relying on shell: true.
 */
export function resolveNpmInvocation(env = process.env, platform = process.platform, execPath = process.execPath) {
  const npmExecPath = cleanInput(env.npm_execpath);
  if (npmExecPath && /\.(?:c|m)?js$/i.test(npmExecPath) && existsSync(npmExecPath)) {
    return { command: execPath, prefixArgs: [npmExecPath] };
  }

  const execDir = path.dirname(execPath);
  const candidates =
    platform === 'win32'
      ? [
          path.join(execDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
          path.resolve(execDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        ]
      : [
          path.resolve(execDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
          path.join(execDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return { command: execPath, prefixArgs: [candidate] };
    }
  }

  if (platform === 'win32') {
    return { command: 'cmd.exe', prefixArgs: ['/d', '/s', '/c', 'npm.cmd'] };
  }
  return { command: 'npm', prefixArgs: [] };
}

function runProcess(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => {
      const text = chunk.toString();
      stdout += text;
      if (options.streamOutput) process.stdout.write(text);
    });
    child.stderr?.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      if (options.streamOutput) process.stderr.write(text);
    });

    child.once('error', rejectPromise);
    child.once('close', (code, signal) => {
      resolvePromise({ code: code ?? (signal ? 1 : 0), signal, stdout, stderr });
    });
  });
}

function buildToolCommand(binPath, args, platform = process.platform) {
  if (/\.(?:c|m)?js$/i.test(binPath)) {
    return { command: process.execPath, args: [binPath, ...args] };
  }
  if (platform === 'win32' && /\.(?:cmd|bat)$/i.test(binPath)) {
    return { command: 'cmd.exe', args: ['/d', '/s', '/c', binPath, ...args] };
  }
  return { command: binPath, args };
}

async function resolveInstalledPackageBin(toolDir, pkgName, binName) {
  const pkgRoot = path.join(toolDir, 'node_modules', ...pkgName.split('/'));
  const pkgJsonPath = path.join(pkgRoot, 'package.json');
  const pkg = JSON.parse(await readFile(pkgJsonPath, 'utf8'));
  const relBin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[binName];
  if (!relBin) {
    throw new Error(`Could not find binary "${binName}" in ${pkgName}.`);
  }
  return path.resolve(pkgRoot, relBin);
}

async function resolvePlaywrightBinForPackage(toolDir, ownerPkgName) {
  const candidates = [
    path.join(toolDir, 'node_modules', ...ownerPkgName.split('/'), 'node_modules', 'playwright'),
    path.join(toolDir, 'node_modules', 'playwright'),
  ];
  for (const pkgRoot of candidates) {
    const pkgJsonPath = path.join(pkgRoot, 'package.json');
    if (!existsSync(pkgJsonPath)) continue;
    const pkg = JSON.parse(await readFile(pkgJsonPath, 'utf8'));
    const relBin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.playwright;
    if (relBin) {
      return path.resolve(pkgRoot, relBin);
    }
  }
  return null;
}

function dedupeA11yViolations(violations) {
  const seen = new Set();
  const deduped = [];
  for (const item of Array.isArray(violations) ? violations : []) {
    if (!item || typeof item !== 'object') continue;
    const key =
      typeof item.fingerprint === 'string' && item.fingerprint.length > 0
        ? item.fingerprint
        : `${item.route ?? ''}\0${item.theme ?? ''}\0${item.viewport ?? ''}\0${item.ruleId ?? ''}\0${Array.isArray(item.target) ? item.target.join('>>') : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped;
}

function summarizeTopFailingRules(violations, failOn, limit = 5) {
  const threshold = A11Y_IMPACT_RANK[failOn] ?? A11Y_IMPACT_RANK.moderate;
  const byRule = new Map();
  for (const item of Array.isArray(violations) ? violations : []) {
    if (!item || typeof item !== 'object' || !item.ruleId) continue;
    const impact = typeof item.impact === 'string' && item.impact in A11Y_IMPACT_RANK ? item.impact : 'unknown';
    if (A11Y_IMPACT_RANK[impact] < threshold) continue;
    const prev = byRule.get(item.ruleId);
    if (prev) {
      prev.count += 1;
      if (A11Y_IMPACT_RANK[impact] > A11Y_IMPACT_RANK[prev.impact]) {
        prev.impact = impact;
      }
    } else {
      byRule.set(item.ruleId, { ruleId: item.ruleId, impact, count: 1 });
    }
  }
  return [...byRule.values()]
    .sort(
      (a, b) =>
        A11Y_IMPACT_RANK[b.impact] - A11Y_IMPACT_RANK[a.impact] ||
        b.count - a.count ||
        a.ruleId.localeCompare(b.ruleId),
    )
    .slice(0, limit);
}

async function ensurePackagesInstalled(toolDir, packageSpecs, env) {
  if (packageSpecs.length === 0) return;
  const manifestPath = path.join(toolDir, 'package.json');
  if (!existsSync(manifestPath)) {
    await writeFile(
      manifestPath,
      `${JSON.stringify({ name: 'ihyeon-qa-action-tools', private: true, type: 'module' }, null, 2)}\n`,
      'utf8',
    );
  }
  const npm = resolveNpmInvocation(env);
  const res = await runProcess(
    npm.command,
    [...npm.prefixArgs, 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error', ...packageSpecs],
    { cwd: toolDir, env },
  );
  if (res.code !== 0) {
    throw new Error(`Failed to install QA tool packages (exit ${res.code}).`);
  }
}

/**
 * Detect whether FFmpeg (with libx264) and FFprobe are available for MP4 recording.
 */
export function detectFfmpegAvailable(env = process.env, override = null) {
  if (override === 'true') return true;
  if (override === 'false') return false;

  const ffmpegBin = cleanInput(env.DEMO_VIDEO_FFMPEG) || cleanInput(env.FFMPEG_PATH) || 'ffmpeg';
  const ffprobeBin = cleanInput(env.DEMO_VIDEO_FFPROBE) || cleanInput(env.FFPROBE_PATH) || 'ffprobe';

  try {
    const ffmpegRes = spawnSync(ffmpegBin, ['-hide_banner', '-encoders'], {
      encoding: 'utf8',
      timeout: 5000,
      shell: false,
    });
    if (ffmpegRes.error || ffmpegRes.status !== 0) return false;
    if (!String(ffmpegRes.stdout ?? '').includes('libx264')) return false;

    const ffprobeRes = spawnSync(ffprobeBin, ['-version'], {
      encoding: 'utf8',
      timeout: 5000,
      shell: false,
    });
    return !ffprobeRes.error && ffprobeRes.status === 0;
  } catch {
    return false;
  }
}

function summarizeFlowCases(cases) {
  const counts = {
    total: 0,
    passed: 0,
    failed: 0,
    flaky: 0,
    blocked: 0,
    error: 0,
    skipped: 0,
  };
  const simplified = [];
  for (const item of Array.isArray(cases) ? cases : []) {
    counts.total += 1;
    if (item.status in counts) {
      counts[item.status] += 1;
    }
    const attempts = Array.isArray(item.attempts) ? item.attempts : [];
    const lastAttempt = attempts[attempts.length - 1];
    const errorMsg = lastAttempt?.error?.message ?? null;
    simplified.push({
      id: item.id,
      title: item.title,
      status: item.status,
      reason: item.reason ?? null,
      error: errorMsg,
    });
  }
  return { counts, cases: simplified };
}

function pickReplayCaseId(report) {
  const cases = Array.isArray(report?.cases) ? report.cases : [];
  if (cases.length === 0) return null;

  const hasExecutedAttempt = (item) =>
    Array.isArray(item.attempts) &&
    item.attempts.some((attempt) => attempt?.status === 'passed' || attempt?.status === 'failed');

  if (report.status !== 'passed') {
    const failedExecutable = cases.find((item) => item.status === 'failed' && hasExecutedAttempt(item));
    if (failedExecutable) return failedExecutable.id;
    const flakyExecutable = cases.find((item) => item.status === 'flaky' && hasExecutedAttempt(item));
    if (flakyExecutable) return flakyExecutable.id;
  }

  const anyExecutable = cases.find(
    (item) => ['passed', 'failed', 'flaky'].includes(item.status) && hasExecutedAttempt(item),
  );
  return anyExecutable?.id ?? cases[0].id ?? null;
}

async function locateFlowRunDir(workspaceDir, stdout) {
  const match = /^Raw result:\s*(.+)$/m.exec(stdout);
  if (match) {
    const reportFile = match[1].trim();
    if (existsSync(reportFile)) {
      return path.dirname(reportFile);
    }
  }

  const runsRoot = path.join(workspaceDir, '.flowqa', 'runs');
  if (!existsSync(runsRoot)) return null;

  const entries = await readdir(runsRoot);
  let latest = null;
  let latestMtime = -1;
  for (const entry of entries) {
    const dir = path.join(runsRoot, entry);
    const reportPath = path.join(dir, 'qa-report.json');
    if (!existsSync(reportPath)) continue;
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) continue;
    if (info.mtimeMs >= latestMtime) {
      latestMtime = info.mtimeMs;
      latest = dir;
    }
  }
  return latest;
}

function toDisplayPath(workingDirectory, absPath) {
  if (!absPath) return null;
  const rel = path.relative(workingDirectory, absPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return absPath;
  return rel.split(path.sep).join('/');
}

/**
 * Append outputs to GITHUB_OUTPUT using randomized multiline delimiters.
 */
export async function writeGitHubOutputs(outputFile, outputs) {
  if (!outputFile) return;
  const lines = [];
  for (const [key, rawValue] of Object.entries(outputs)) {
    const value = rawValue === null || rawValue === undefined ? '' : String(rawValue);
    const delimiter = `ghadelimiter_${randomBytes(12).toString('hex')}`;
    lines.push(`${key}<<${delimiter}\n${value}\n${delimiter}\n`);
  }
  await appendFile(outputFile, lines.join(''), 'utf8');
}

function buildErrorTail(res) {
  const combined = `${res.stderr || ''}\n${res.stdout || ''}`.trim();
  if (!combined) return `Command exited with code ${res.code}`;
  const lines = combined.split(/\r?\n/).slice(-8);
  return lines.join(' | ');
}

async function prepareArtifactDirectory(directory) {
  await mkdir(directory, { recursive: true });
  if (!(await lstat(directory)).isDirectory()) {
    throw new ActionConfigError('artifact-dir must be a directory and cannot be a symlink.');
  }

  const entries = await readdir(directory, { withFileTypes: true });
  if (entries.length === 0) return;

  // Only a complete pair of safe summaries from a previous run can be overwritten.
  // Raw files or legacy summaries may belong to an earlier opt-in run.
  const expected = ['summary.json', 'summary.md'];
  const reuseError = 'artifact-dir contains existing data. Choose a new directory or archive those files before running again.';
  if (entries.length !== expected.length ||
      !entries.every(entry => entry.isFile() && expected.includes(entry.name))) {
    throw new ActionConfigError(reuseError);
  }

  try {
    const files = expected.map(name => path.join(directory, name));
    if ((await Promise.all(files.map(file => stat(file)))).some(file => file.size > 1024 * 1024)) {
      throw new Error();
    }
    const [json, markdown] = await Promise.all(files.map(file => readFile(file, 'utf8')));
    const summary = JSON.parse(json);
    if (!isDeepStrictEqual(buildShareableSummary(summary), summary) ||
        buildSummaryMarkdown(summary) !== markdown) {
      throw new Error();
    }
  } catch {
    throw new ActionConfigError(reuseError);
  }
}

function maskPrivateTarget(env, logger) {
  const secret = cleanInput(env.QA_ACTION_TARGET_URL);
  if (!secret || env.GITHUB_ACTIONS !== 'true') return;
  const target = new URL(secret);
  const masks = new Set([secret, ...[...target.searchParams.values()].filter(value => value.length >= 8)]);
  for (const value of masks) {
    const escaped = value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
    logger.log(`::add-mask::${escaped}`);
  }
}

/**
 * Execute the full @ihyeon QA pipeline (Flow QA + Demo Video + Perf Median + summary/outputs).
 */
export async function runQaAction({ env = process.env, cwd = process.cwd(), logger = console } = {}) {
  const config = parseAndValidateConfig(env, cwd);
  maskPrivateTarget(env, logger);
  await prepareArtifactDirectory(config.artifactDir);

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'ihyeon-qa-action-'));
  const toolDir = path.join(tempRoot, 'tools');
  const flowWorkspaceDir = path.join(tempRoot, 'flow-workspace');
  const reportDir = config.includeRawArtifacts ? config.artifactDir : tempRoot;
  await mkdir(toolDir, { recursive: true });

  let staticServer = null;
  let flowRunDir = null;
  let flowReport = null;

  const result = {
    schemaVersion: 'qa-action/summary-1',
    generatedAt: new Date().toISOString(),
    passed: false,
    target: {
      url: config.targetUrl,
      serveDir: config.serveDirInput,
      servePath: config.servePath,
    },
    flow: {
      status: 'skipped',
      suitePath: config.suiteInput,
      suiteId: null,
      runId: null,
      reportPath: null,
      markdownPath: null,
      counts: { total: 0, passed: 0, failed: 0, flaky: 0, blocked: 0, error: 0, skipped: 0 },
      cases: [],
      errors: [],
    },
    video: {
      status: 'skipped',
      policy: config.recordVideo,
      requestedFormat: config.videoFormat,
      format: null,
      caseId: null,
      path: null,
      fallbackNote: null,
      reason: null,
      error: null,
    },
    perf: {
      status: 'skipped',
      runs: config.perfRuns,
      preset: config.perfPreset,
      score: null,
      reportPath: null,
      comparisonPath: null,
      scores: null,
      vitals: null,
      transferTotalBytes: null,
      hasBaseline: Boolean(config.perfBaseline),
      hasBudget: Boolean(config.perfBudget),
      deltas: null,
      budgetViolations: [],
      environmentWarnings: [],
      error: null,
    },
    a11y: {
      status: 'skipped',
      routes: config.a11yRoutes
        ? config.a11yRoutes
            .split(',')
            .map((route) => route.trim())
            .filter(Boolean)
        : [],
      themes: config.a11yThemes
        .split(',')
        .map((theme) => theme.trim())
        .filter(Boolean),
      viewports: config.a11yViewports
        .split(',')
        .map((viewport) => viewport.trim())
        .filter(Boolean),
      failOn: config.a11yFailOn,
      hasBaseline: Boolean(config.a11yBaseline),
      reportPath: null,
      markdownPath: null,
      comparisonPath: null,
      totalViolations: 0,
      newViolations: null,
      failingNewViolations: 0,
      waivedViolations: 0,
      expiredWaivers: 0,
      resolvedViolations: 0,
      persistedViolations: 0,
      topFailingRules: [],
      error: null,
    },
    artifacts: {
      dir: toDisplayPath(config.workingDirectory, config.artifactDir),
      summaryPath: toDisplayPath(config.workingDirectory, path.join(config.artifactDir, 'summary.md')),
      summaryJsonPath: toDisplayPath(config.workingDirectory, path.join(config.artifactDir, 'summary.json')),
    },
  };

  try {
    if (!config.targetUrl && config.serveDir) {
      staticServer = await startStaticServer(config.serveDir);
      result.target.url = staticServer.url;
      logger.log('[qa-action] Serving the static build on the loopback interface.');
    }

    const baseTargetUrl = config.targetUrl ?? staticServer.url;
    const perfTargetUrl = config.targetUrl
      ? config.targetUrl
      : new URL(config.servePath, staticServer.url).href;

    // Install only upfront required packages into isolated temp toolDir.
    const initialPackages = [];
    if (config.suite && !config.bins.flow) {
      initialPackages.push(`@ihyeon/flow-qa@${config.versions.flowQa}`);
    }
    if (config.suite && config.recordVideo === 'always' && !config.bins.video) {
      initialPackages.push(`@ihyeon/demo-video@${config.versions.demoVideo}`);
    }
    if (config.perfRuns > 0 && !config.bins.perf) {
      initialPackages.push(`@ihyeon/perf-median@${config.versions.perfMedian}`);
    }
    if (config.a11yRoutes && !config.bins.a11y) {
      initialPackages.push(`@ihyeon/a11y-gate@${config.versions.a11yGate}`);
    }
    if (initialPackages.length > 0) {
      logger.log(`[qa-action] Installing tools in isolated temp dir: ${initialPackages.join(', ')}`);
      await ensurePackagesInstalled(toolDir, initialPackages, env);
    }

    // 1. Flow QA gate
    if (config.suite) {
      const flowBin = config.bins.flow ?? (await resolveInstalledPackageBin(toolDir, '@ihyeon/flow-qa', 'flow-qa'));
      const invokeFlow = (args) => {
        const cmd = buildToolCommand(flowBin, args);
        return runProcess(cmd.command, cmd.args, { cwd: config.workingDirectory, env });
      };

      const initRes = await invokeFlow(['init', flowWorkspaceDir]);
      if (initRes.code !== 0) {
        result.flow.status = 'error';
        result.flow.errors.push(`flow-qa init failed: ${buildErrorTail(initRes)}`);
      } else {
        const connectRes = await invokeFlow([
          'connect',
          'target',
          '--url',
          baseTargetUrl,
          '--workspace',
          flowWorkspaceDir,
        ]);
        if (connectRes.code !== 0) {
          result.flow.status = 'error';
          result.flow.errors.push(`flow-qa connect failed: ${buildErrorTail(connectRes)}`);
        } else {
          if (!config.bins.flow) {
            const doctorRes = await invokeFlow(['doctor', '--workspace', flowWorkspaceDir]);
            if (doctorRes.stdout.includes('Chromium: missing')) {
              logger.log('[qa-action] Installing Playwright Chromium for Flow QA...');
              const installRes = await invokeFlow(['browser', 'install']);
              if (installRes.code !== 0) {
                logger.log(`[qa-action] Warning: flow-qa browser install exited ${installRes.code}`);
              }
            }
          }

          logger.log('[qa-action] Running Flow QA suite.');
          const runRes = await invokeFlow([
            'run',
            config.suite,
            '--target',
            'target',
            '--workspace',
            flowWorkspaceDir,
          ]);

          flowRunDir = await locateFlowRunDir(flowWorkspaceDir, runRes.stdout);
          if (flowRunDir && existsSync(path.join(flowRunDir, 'qa-report.json'))) {
            const reportPath = path.join(flowRunDir, 'qa-report.json');
            flowReport = JSON.parse(await readFile(reportPath, 'utf8'));
            if (config.includeRawArtifacts) {
              const savedFlowDir = path.join(reportDir, 'flow-qa');
              await mkdir(savedFlowDir, { recursive: true });
              for (const name of ['qa-report.json', 'qa-report.md', 'suite.json']) {
                const file = path.join(flowRunDir, name);
                if (existsSync(file)) await copyFile(file, path.join(savedFlowDir, name));
              }
              result.flow.reportPath = toDisplayPath(config.workingDirectory, path.join(savedFlowDir, 'qa-report.json'));
              const markdownPath = path.join(savedFlowDir, 'qa-report.md');
              result.flow.markdownPath = existsSync(markdownPath) ? toDisplayPath(config.workingDirectory, markdownPath) : null;
            }

            const { counts, cases } = summarizeFlowCases(flowReport.cases);
            result.flow.status = flowReport.status ?? (runRes.code === 0 ? 'passed' : 'failed');
            result.flow.suiteId = flowReport.suiteId ?? null;
            result.flow.runId = flowReport.runId ?? null;
            result.flow.counts = counts;
            result.flow.cases = cases;
            result.flow.errors = Array.isArray(flowReport.errors) ? flowReport.errors : [];
          } else {
            result.flow.status = 'error';
            result.flow.errors.push(`flow-qa run did not produce qa-report.json: ${buildErrorTail(runRes)}`);
          }
        }
      }
    }

    // 2. Demo Video replay
    const shouldRecord =
      Boolean(config.suite) &&
      config.recordVideo !== 'never' &&
      (config.recordVideo === 'always' || (config.recordVideo === 'on-failure' && result.flow.status !== 'passed'));

    if (!config.suite) {
      result.video.reason = 'No Flow QA suite configured';
    } else if (config.recordVideo === 'never') {
      result.video.reason = 'Disabled (`record-video: never`)';
    } else if (!shouldRecord) {
      result.video.reason = 'Skipped (Flow QA passed; policy `on-failure`)';
    } else if (!flowRunDir || !flowReport) {
      result.video.status = 'error';
      result.video.error = 'Cannot record replay because Flow QA did not produce a saved run directory.';
    } else {
      const caseId = pickReplayCaseId(flowReport);
      if (!caseId) {
        result.video.status = 'skipped';
        result.video.reason = 'No replayable case found in Flow QA report';
      } else {
        result.video.caseId = caseId;
        let resolvedFormat = config.videoFormat;
        if (resolvedFormat === 'auto') {
          const hasFfmpeg = detectFfmpegAvailable(env, config.hasFfmpegOverride);
          if (hasFfmpeg) {
            resolvedFormat = 'mp4';
          } else {
            resolvedFormat = 'webm';
            result.video.fallbackNote = 'FFmpeg/FFprobe unavailable; fell back to WebM';
          }
        }
        result.video.format = resolvedFormat;

        if (!config.bins.video && config.recordVideo === 'on-failure') {
          logger.log(`[qa-action] Installing @ihyeon/demo-video@${config.versions.demoVideo} for failure replay...`);
          await ensurePackagesInstalled(toolDir, [`@ihyeon/demo-video@${config.versions.demoVideo}`], env);
        }

        const videoBin =
          config.bins.video ?? (await resolveInstalledPackageBin(toolDir, '@ihyeon/demo-video', 'demo-video'));
        const invokeVideo = (args) => {
          const cmd = buildToolCommand(videoBin, args);
          return runProcess(cmd.command, cmd.args, { cwd: config.workingDirectory, env });
        };

        if (!config.bins.video) {
          const doctorRes = await invokeVideo(['doctor']);
          if (doctorRes.stderr.includes('ERROR  Chromium')) {
            logger.log('[qa-action] Installing Playwright Chromium headless shell for Demo Video...');
            await invokeVideo(['install-browser']);
          }
        }

        const videoDir = path.join(config.artifactDir, 'video');
        await mkdir(videoDir, { recursive: true });
        const outVideoPath = path.join(videoDir, `replay.${resolvedFormat}`);

        logger.log(`[qa-action] Recording Demo Video replay (${resolvedFormat}).`);
        const replayRes = await invokeVideo([
          'replay',
          flowRunDir,
          '--case',
          caseId,
          '--out',
          outVideoPath,
          '--format',
          resolvedFormat,
        ]);

        // demo-video exits 0 on passing replay and 2 when replayed assertions fail while still producing the video.
        if ((replayRes.code === 0 || replayRes.code === 2) && existsSync(outVideoPath)) {
          const fileStat = await stat(outVideoPath);
          if (fileStat.size > 0) {
            result.video.status = 'recorded';
            result.video.path = toDisplayPath(config.workingDirectory, outVideoPath);
          } else {
            result.video.status = 'error';
            result.video.error = 'Demo Video created an empty video file.';
          }
        } else {
          result.video.status = 'error';
          result.video.error = `demo-video replay failed (exit ${replayRes.code}): ${buildErrorTail(replayRes)}`;
        }
      }
    }

    // 3. Perf Median gate
    if (config.perfRuns > 0) {
      const perfBin =
        config.bins.perf ?? (await resolveInstalledPackageBin(toolDir, '@ihyeon/perf-median', 'perf-median'));
      const invokePerf = (args) => {
        const cmd = buildToolCommand(perfBin, args);
        return runProcess(cmd.command, cmd.args, { cwd: config.workingDirectory, env });
      };

      const perfDir = path.join(reportDir, 'perf-median');
      await mkdir(perfDir, { recursive: true });
      const perfReportPath = path.join(perfDir, 'perf-report.json');

      logger.log(`[qa-action] Running Perf Median (${config.perfRuns} run(s), preset: ${config.perfPreset}).`);
      const measureRes = await invokePerf([
        'measure',
        '--url',
        perfTargetUrl,
        '--runs',
        String(config.perfRuns),
        '--preset',
        config.perfPreset,
        '--out',
        perfReportPath,
      ]);

      if (measureRes.code !== 0 || !existsSync(perfReportPath)) {
        result.perf.status = 'error';
        result.perf.error = `perf-median measure failed (exit ${measureRes.code}): ${buildErrorTail(measureRes)}`;
      } else {
        const perfReport = JSON.parse(await readFile(perfReportPath, 'utf8'));
        const summary = perfReport.summary ?? {};
        if (config.includeRawArtifacts) result.perf.reportPath = toDisplayPath(config.workingDirectory, perfReportPath);
        result.perf.score = summary.scores?.performance?.median ?? null;
        result.perf.scores = {
          performance: summary.scores?.performance?.median ?? null,
          accessibility: summary.scores?.accessibility?.median ?? null,
          bestPractices: summary.scores?.bestPractices?.median ?? null,
          seo: summary.scores?.seo?.median ?? null,
        };
        result.perf.vitals = summary.vitals
          ? {
              fcpMs: summary.vitals.fcpMs?.median ?? null,
              lcpMs: summary.vitals.lcpMs?.median ?? null,
              tbtMs: summary.vitals.tbtMs?.median ?? null,
              cls: summary.vitals.cls?.median ?? null,
              speedIndexMs: summary.vitals.speedIndexMs?.median ?? null,
            }
          : null;
        result.perf.transferTotalBytes = summary.transferBytes?.total?.median ?? null;

        if (config.perfBaseline || config.perfBudget) {
          const baselineArg = config.perfBaseline ?? perfReportPath;
          const compareJsonPath = path.join(perfDir, 'perf-compare.json');
          const compareArgs = ['compare', baselineArg, perfReportPath, '--format', 'json', '--out', compareJsonPath];
          if (config.perfBudget) {
            compareArgs.push('--budget', config.perfBudget);
          }

          const compareRes = await invokePerf(compareArgs);
          if (existsSync(compareJsonPath)) {
            const comparison = JSON.parse(await readFile(compareJsonPath, 'utf8'));
            if (config.includeRawArtifacts) result.perf.comparisonPath = toDisplayPath(config.workingDirectory, compareJsonPath);
            result.perf.budgetViolations = Array.isArray(comparison.budgetViolations)
              ? comparison.budgetViolations
              : [];
            result.perf.environmentWarnings = Array.isArray(comparison.environmentWarnings)
              ? comparison.environmentWarnings
              : [];

            if (config.perfBaseline) {
              const findDelta = (list, metric) =>
                Array.isArray(list) ? list.find((item) => item.metric === metric)?.delta ?? null : null;
              result.perf.deltas = {
                performance: findDelta(comparison.scores, 'performance'),
                lcpMs: findDelta(comparison.vitals, 'lcpMs'),
                cls: findDelta(comparison.vitals, 'cls'),
                totalTransferBytes: findDelta(comparison.transfer, 'total'),
              };
            }

            result.perf.status = comparison.passed && compareRes.code === 0 ? 'passed' : 'failed';
          } else {
            result.perf.status = 'error';
            result.perf.error = `perf-median compare failed (exit ${compareRes.code}): ${buildErrorTail(compareRes)}`;
          }
        } else {
          result.perf.status = 'passed';
        }
      }
    }

    // 4. A11y Gate
    if (config.a11yRoutes) {
      const a11yBin =
        config.bins.a11y ?? (await resolveInstalledPackageBin(toolDir, '@ihyeon/a11y-gate', 'a11y-gate'));
      const invokeA11y = (args) => {
        const cmd = buildToolCommand(a11yBin, args);
        return runProcess(cmd.command, cmd.args, { cwd: config.workingDirectory, env });
      };

      if (!config.bins.a11y) {
        const doctorRes = await invokeA11y(['doctor', '--json']);
        let chromiumReady = false;
        try {
          const doctor = JSON.parse(doctorRes.stdout);
          chromiumReady = Boolean(doctor?.chromium?.ok && doctor?.chromium?.exists);
        } catch {
          chromiumReady = doctorRes.code === 0;
        }
        if (!chromiumReady) {
          const playwrightBin = await resolvePlaywrightBinForPackage(toolDir, '@ihyeon/a11y-gate');
          if (playwrightBin) {
            logger.log('[qa-action] Installing Playwright Chromium for A11y Gate...');
            const pwCmd = buildToolCommand(playwrightBin, ['install', 'chromium']);
            const installRes = await runProcess(pwCmd.command, pwCmd.args, { cwd: toolDir, env });
            if (installRes.code !== 0) {
              logger.log(`[qa-action] Warning: playwright install chromium exited ${installRes.code}`);
            }
          }
        }
      }

      const a11yReportPath = path.join(reportDir, 'a11y-report.json');
      const a11yMarkdownPath = path.join(reportDir, 'a11y-report.md');
      const a11yComparePath = path.join(reportDir, 'a11y-compare.json');
      await Promise.all([
        rm(a11yReportPath, { force: true }),
        rm(a11yMarkdownPath, { force: true }),
        rm(a11yComparePath, { force: true }),
      ]);

      const scanArgs = [
        'scan',
        '--url',
        baseTargetUrl,
        '--routes',
        config.a11yRoutes,
        '--themes',
        config.a11yThemes,
        '--viewports',
        config.a11yViewports,
        '--fail-on',
        config.a11yFailOn,
      ];
      if (config.a11yBaseline) {
        scanArgs.push('--baseline', config.a11yBaseline);
      }
      scanArgs.push('--out', a11yReportPath, '--format', 'md', '--report-out', a11yMarkdownPath);

      logger.log('[qa-action] Running A11y Gate.');
      const scanRes = await invokeA11y(scanArgs);

      if (scanRes.code === 2 || !existsSync(a11yReportPath)) {
        result.a11y.status = 'error';
        result.a11y.error = `a11y-gate scan failed (exit ${scanRes.code}): ${buildErrorTail(scanRes)}`;
      } else {
        const a11yReport = JSON.parse(await readFile(a11yReportPath, 'utf8'));
        if (config.includeRawArtifacts) result.a11y.reportPath = toDisplayPath(config.workingDirectory, a11yReportPath);
        result.a11y.markdownPath = config.includeRawArtifacts && existsSync(a11yMarkdownPath)
          ? toDisplayPath(config.workingDirectory, a11yMarkdownPath)
          : null;
        if (Array.isArray(a11yReport.routes)) {
          result.a11y.routes = a11yReport.routes;
        }
        if (Array.isArray(a11yReport.themes)) {
          result.a11y.themes = a11yReport.themes;
        }
        if (Array.isArray(a11yReport.viewports)) {
          result.a11y.viewports = a11yReport.viewports
            .map((vp) => (typeof vp === 'string' ? vp : vp?.name))
            .filter(Boolean);
        }

        let comparison = null;
        if (config.a11yBaseline) {
          const compareRes = await invokeA11y([
            'compare',
            config.a11yBaseline,
            a11yReportPath,
            '--fail-on',
            config.a11yFailOn,
            '--format',
            'json',
            '--out',
            a11yComparePath,
          ]);
          if (existsSync(a11yComparePath)) {
            comparison = JSON.parse(await readFile(a11yComparePath, 'utf8'));
            if (config.includeRawArtifacts) result.a11y.comparisonPath = toDisplayPath(config.workingDirectory, a11yComparePath);
          } else if (compareRes.code === 2) {
            result.a11y.status = 'error';
            result.a11y.error = `a11y-gate compare failed (exit ${compareRes.code}): ${buildErrorTail(compareRes)}`;
          }
        }

        if (result.a11y.status !== 'error') {
          if (comparison && comparison.summary) {
            result.a11y.totalViolations = comparison.summary.totalCurrent ?? 0;
            result.a11y.newViolations = comparison.summary.newCount ?? 0;
            result.a11y.failingNewViolations = comparison.summary.failingNewCount ?? 0;
            result.a11y.waivedViolations = comparison.summary.waivedCount ?? 0;
            result.a11y.expiredWaivers = comparison.summary.expiredWaiverCount ?? 0;
            result.a11y.resolvedViolations = comparison.summary.resolvedCount ?? 0;
            result.a11y.persistedViolations = comparison.summary.persistedCount ?? 0;
            result.a11y.topFailingRules = summarizeTopFailingRules(
              Array.isArray(comparison.newViolations) ? comparison.newViolations : [],
              config.a11yFailOn,
            );
            result.a11y.status = comparison.passed && scanRes.code === 0 ? 'passed' : 'failed';
          } else {
            const deduped = dedupeA11yViolations(Array.isArray(a11yReport.violations) ? a11yReport.violations : []);
            const total =
              deduped.length > 0 || !a11yReport.summary
                ? deduped.length
                : (a11yReport.summary.totalViolations ?? 0);
            const failingNew = deduped.filter(
              (v) => (A11Y_IMPACT_RANK[v.impact] ?? 0) >= (A11Y_IMPACT_RANK[config.a11yFailOn] ?? 2),
            );
            result.a11y.totalViolations = total;
            result.a11y.newViolations = total;
            result.a11y.failingNewViolations = failingNew.length;
            result.a11y.waivedViolations = 0;
            result.a11y.expiredWaivers = 0;
            result.a11y.resolvedViolations = 0;
            result.a11y.persistedViolations = 0;
            result.a11y.topFailingRules = summarizeTopFailingRules(deduped, config.a11yFailOn);
            result.a11y.status = scanRes.code === 0 ? 'passed' : 'failed';
          }
        }
      }
    }

    const flowOk = !config.suite || result.flow.status === 'passed';
    const perfOk = config.perfRuns === 0 || result.perf.status === 'passed';
    const a11yOk = !config.a11yRoutes || result.a11y.status === 'passed';
    result.passed = flowOk && perfOk && a11yOk;

    // Persist summary artifacts, GitHub Step Summary, and GitHub Outputs BEFORE exiting.
    const summaryJsonAbs = path.join(config.artifactDir, 'summary.json');
    const summaryMdAbs = path.join(config.artifactDir, 'summary.md');
    const summary = buildShareableSummary(result);
    const summaryMarkdown = buildSummaryMarkdown(summary);

    await writeFile(summaryJsonAbs, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    if (config.includeRawArtifacts) {
      const detailsPath = path.join(config.artifactDir, 'summary-details.json');
      await writeFile(detailsPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    }
    await writeFile(summaryMdAbs, summaryMarkdown, 'utf8');

    if (env.GITHUB_STEP_SUMMARY) {
      await appendFile(env.GITHUB_STEP_SUMMARY, `${summaryMarkdown}\n`, 'utf8');
    }

    if (env.GITHUB_OUTPUT) {
      await writeGitHubOutputs(env.GITHUB_OUTPUT, {
        passed: result.passed ? 'true' : 'false',
        'flow-status': summary.flow.status,
        'flow-report-path': result.flow.reportPath ?? '',
        'video-path': result.video.path ?? '',
        'perf-status': summary.perf.status,
        'perf-score': result.perf.score === null ? '' : String(result.perf.score),
        'perf-report-path': result.perf.reportPath ?? '',
        'a11y-status': summary.a11y.status,
        'a11y-new-violations': result.a11y.newViolations === null ? '' : String(result.a11y.newViolations),
        'a11y-report-path': result.a11y.reportPath ?? '',
        'summary-path': result.artifacts.summaryPath,
        'summary-json-path': result.artifacts.summaryJsonPath,
      });
    }

    logger.log(
      `[qa-action] Done — passed=${result.passed}, flow=${summary.flow.status}, video=${summary.video.status}, perf=${summary.perf.status}, a11y=${summary.a11y.status}`,
    );
    return result;
  } finally {
    if (staticServer) {
      await staticServer.close();
    }
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}

function isEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
  }
}

if (isEntrypoint()) {
  runQaAction()
    .then((result) => {
      if (!result.passed) {
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      const message = error instanceof ActionConfigError ? error.message
        : 'Execution stopped before a summary could be written. Check the workflow inputs and QA tool setup.';
      console.error(`[qa-action] ${message}`);
      process.exitCode = 1;
    });
}
