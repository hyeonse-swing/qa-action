import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMENT_MARKER, formatCommentBody } from './summarize.mjs';

const DEFAULT_API_URL = 'https://api.github.com';
const MAX_COMMENT_PAGES = 10;

function parsePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

/**
 * Extract repository owner, repo name, and PR number from GitHub Actions environment and event payload.
 */
export async function extractPullRequestContext({ env = process.env, eventPayload } = {}) {
  const repository = (env.GITHUB_REPOSITORY ?? '').trim();
  const slashIndex = repository.indexOf('/');
  const owner = slashIndex > 0 ? repository.slice(0, slashIndex) : null;
  const repo = slashIndex > 0 ? repository.slice(slashIndex + 1) : null;

  let payload = eventPayload;
  if (payload === undefined && env.GITHUB_EVENT_PATH) {
    try {
      const raw = await readFile(env.GITHUB_EVENT_PATH, 'utf8');
      payload = JSON.parse(raw);
    } catch {
      payload = null;
    }
  }

  let prNumber = parsePositiveInt(env.GITHUB_PR_NUMBER);
  if (!prNumber && payload && typeof payload === 'object') {
    prNumber =
      parsePositiveInt(payload.pull_request?.number) ??
      parsePositiveInt(payload.number && payload.pull_request ? payload.number : null) ??
      parsePositiveInt(payload.issue?.pull_request ? payload.issue.number : null);
  }

  return {
    owner,
    repo,
    prNumber,
    isPullRequest: Boolean(owner && repo && prNumber),
  };
}

function parseNextLink(linkHeader) {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = /<([^>]+)>;\s*rel="next"/.exec(part.trim());
    if (match) return match[1];
  }
  return null;
}

function buildHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'hyeonse-swing-qa-action',
  };
}

/**
 * Idempotently create or update the single PR comment marked with <!-- ihyeon-qa-action -->.
 * Gracefully skips without throwing when permissions are denied (HTTP 403, e.g., fork PRs).
 */
export async function upsertPullRequestComment({
  apiUrl = DEFAULT_API_URL,
  token,
  owner,
  repo,
  prNumber,
  body,
  fetchImpl = globalThis.fetch,
}) {
  const baseUrl = apiUrl.replace(/\/+$/, '');
  const headers = buildHeaders(token);
  const commentsUrl = `${baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${prNumber}/comments?per_page=100`;

  let existingComment = null;
  let nextUrl = commentsUrl;

  for (let page = 0; page < MAX_COMMENT_PAGES && nextUrl; page += 1) {
    const listRes = await fetchImpl(nextUrl, { method: 'GET', headers });
    if (listRes.status === 403 || listRes.status === 404) {
      return {
        status: 'skipped',
        reason: 'forbidden',
        statusCode: listRes.status,
      };
    }
    if (!listRes.ok) {
      const text = await listRes.text().catch(() => '');
      throw new Error(`Failed to list PR comments (HTTP ${listRes.status}): ${text}`);
    }

    const comments = await listRes.json();
    if (Array.isArray(comments)) {
      const match = comments.find(
        (comment) => typeof comment?.body === 'string' && comment.body.includes(COMMENT_MARKER),
      );
      if (match) {
        existingComment = match;
        break;
      }
    }
    nextUrl = parseNextLink(listRes.headers?.get?.('link'));
  }

  if (existingComment?.id) {
    const patchUrl = `${baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/comments/${existingComment.id}`;
    const patchRes = await fetchImpl(patchUrl, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ body }),
    });
    if (patchRes.status === 403 || patchRes.status === 404) {
      return {
        status: 'skipped',
        reason: 'forbidden',
        statusCode: patchRes.status,
      };
    }
    if (!patchRes.ok) {
      const text = await patchRes.text().catch(() => '');
      throw new Error(`Failed to update PR comment (HTTP ${patchRes.status}): ${text}`);
    }
    const updated = await patchRes.json().catch(() => ({}));
    return {
      status: 'updated',
      commentId: updated.id ?? existingComment.id,
      url: updated.html_url ?? null,
    };
  }

  const createUrl = `${baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${prNumber}/comments`;
  const createRes = await fetchImpl(createUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ body }),
  });
  if (createRes.status === 403 || createRes.status === 404) {
    return {
      status: 'skipped',
      reason: 'forbidden',
      statusCode: createRes.status,
    };
  }
  if (!createRes.ok) {
    const text = await createRes.text().catch(() => '');
    throw new Error(`Failed to create PR comment (HTTP ${createRes.status}): ${text}`);
  }
  const created = await createRes.json().catch(() => ({}));
  return {
    status: 'created',
    commentId: created.id ?? null,
    url: created.html_url ?? null,
  };
}

async function loadCommentBody(env, cwd) {
  const workingDir = path.resolve(cwd, (env.INPUT_WORKING_DIRECTORY || '.').trim());
  const artifactDir = path.resolve(workingDir, (env.INPUT_ARTIFACT_DIR || '.ihyeon-qa-action').trim());
  const explicitPath = (env.QA_ACTION_SUMMARY_PATH || '').trim();

  const candidates = [];
  if (explicitPath) {
    const absExplicit = path.resolve(workingDir, explicitPath);
    if (absExplicit.endsWith('.json')) {
      candidates.push({ type: 'json', file: absExplicit });
    } else {
      candidates.push({ type: 'json', file: path.join(path.dirname(absExplicit), 'summary.json') });
      candidates.push({ type: 'markdown', file: absExplicit });
    }
  }
  candidates.push({ type: 'json', file: path.join(artifactDir, 'summary.json') });
  candidates.push({ type: 'markdown', file: path.join(artifactDir, 'summary.md') });

  for (const candidate of candidates) {
    try {
      const raw = await readFile(candidate.file, 'utf8');
      if (candidate.type === 'json') {
        return formatCommentBody(JSON.parse(raw));
      }
      return raw.includes(COMMENT_MARKER) ? raw : `${COMMENT_MARKER}\n${raw}`;
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
  }
  return null;
}

/**
 * Main PR comment workflow used by action.yml.
 */
export async function runCommentPr({
  env = process.env,
  cwd = process.cwd(),
  fetchImpl = globalThis.fetch,
  logger = console,
} = {}) {
  const token = (env.GITHUB_TOKEN || env.INPUT_GITHUB_TOKEN || '').trim();
  if (!token) {
    logger.log('[qa-action] Skipping PR comment: GITHUB_TOKEN is not set.');
    return { status: 'skipped', reason: 'missing-token' };
  }

  const ctx = await extractPullRequestContext({ env });
  if (!ctx.isPullRequest) {
    logger.log('[qa-action] Skipping PR comment: not a pull request event.');
    return { status: 'skipped', reason: 'not-pr' };
  }

  const body = await loadCommentBody(env, cwd);
  if (!body) {
    logger.log('[qa-action] Skipping PR comment: QA summary artifact not found.');
    return { status: 'skipped', reason: 'missing-summary' };
  }

  const apiUrl = (env.GITHUB_API_URL || DEFAULT_API_URL).trim();
  const outcome = await upsertPullRequestComment({
    apiUrl,
    token,
    owner: ctx.owner,
    repo: ctx.repo,
    prNumber: ctx.prNumber,
    body,
    fetchImpl,
  });

  if (outcome.status === 'skipped' && outcome.reason === 'forbidden') {
    logger.log(
      `[qa-action] Skipping PR comment: GitHub API returned HTTP ${outcome.statusCode} (likely a fork PR or missing pull-requests: write permission).`,
    );
  } else {
    logger.log(`[qa-action] PR #${ctx.prNumber} comment ${outcome.status}${outcome.commentId ? ` (#${outcome.commentId})` : ''}.`);
  }
  return outcome;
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
  runCommentPr().catch((error) => {
    console.error(`[qa-action] PR comment failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
