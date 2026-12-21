import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runCommentPr } from '../scripts/comment-pr.mjs';
import { COMMENT_MARKER } from '../scripts/summarize.mjs';

async function startMockGitHubApi({ forceStatus = null } = {}) {
  const comments = [];
  const requests = [];
  let nextId = 100;

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const jsonBody = rawBody ? JSON.parse(rawBody) : null;
    requests.push({ method: req.method, url: req.url, body: jsonBody, auth: req.headers.authorization });

    if (forceStatus) {
      res.writeHead(forceStatus, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Resource not accessible by integration' }));
      return;
    }

    const urlPath = (req.url ?? '').split('?')[0];

    if (req.method === 'GET' && urlPath === '/repos/hyeonse-swing/demo/issues/42/comments') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(comments));
      return;
    }

    if (req.method === 'POST' && urlPath === '/repos/hyeonse-swing/demo/issues/42/comments') {
      const created = {
        id: ++nextId,
        body: jsonBody.body,
        html_url: `https://github.com/hyeonse-swing/demo/pull/42#issuecomment-${nextId}`,
      };
      comments.push(created);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(created));
      return;
    }

    const patchMatch = /^\/repos\/hyeonse-swing\/demo\/issues\/comments\/(\d+)$/.exec(urlPath);
    if (req.method === 'PATCH' && patchMatch) {
      const id = Number(patchMatch[1]);
      const target = comments.find((c) => c.id === id);
      if (!target) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Not Found' }));
        return;
      }
      target.body = jsonBody.body;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(target));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Unexpected route', method: req.method, url: req.url }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    apiUrl: `http://127.0.0.1:${port}`,
    comments,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('runCommentPr creates (POST) then idempotently updates (PATCH) a single PR comment', async () => {
  const api = await startMockGitHubApi();
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qa-action-comment-'));
  try {
    const eventPath = path.join(tmpDir, 'event.json');
    const summaryJsonPath = path.join(tmpDir, 'summary.json');
    const summaryMdPath = path.join(tmpDir, 'summary.md');

    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 42 } }), 'utf8');
    await writeFile(
      summaryJsonPath,
      JSON.stringify({
        passed: false,
        flow: { status: 'failed', counts: { total: 1, passed: 0, failed: 1 }, cases: [] },
        video: { status: 'skipped' },
        perf: { status: 'skipped' },
      }),
      'utf8',
    );
    await writeFile(summaryMdPath, '# fallback\n', 'utf8');

    const baseEnv = {
      GITHUB_API_URL: api.apiUrl,
      GITHUB_TOKEN: 'test-token-123',
      GITHUB_REPOSITORY: 'hyeonse-swing/demo',
      GITHUB_EVENT_PATH: eventPath,
      QA_ACTION_SUMMARY_PATH: summaryMdPath,
    };

    const silentLogger = { log: () => {} };

    // First run -> POST
    const first = await runCommentPr({ env: baseEnv, cwd: tmpDir, logger: silentLogger });
    assert.equal(first.status, 'created');
    assert.equal(api.comments.length, 1);
    assert.ok(api.comments[0].body.includes(COMMENT_MARKER));
    assert.match(api.comments[0].body, /Failed/);
    assert.equal(api.requests[0].method, 'GET');
    assert.equal(api.requests[1].method, 'POST');
    assert.equal(api.requests[1].auth, 'Bearer test-token-123');

    // Update summary to passing and re-run -> PATCH (still 1 comment!)
    await writeFile(
      summaryJsonPath,
      JSON.stringify({
        passed: true,
        flow: { status: 'passed', counts: { total: 1, passed: 1, failed: 0 }, cases: [] },
        video: { status: 'skipped' },
        perf: { status: 'skipped' },
      }),
      'utf8',
    );

    const second = await runCommentPr({ env: baseEnv, cwd: tmpDir, logger: silentLogger });
    assert.equal(second.status, 'updated');
    assert.equal(second.commentId, first.commentId);
    assert.equal(api.comments.length, 1);
    assert.match(api.comments[0].body, /Passed/);
    assert.equal(api.requests[2].method, 'GET');
    assert.equal(api.requests[3].method, 'PATCH');
  } finally {
    await api.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('runCommentPr skips gracefully on non-PR events and missing tokens', async () => {
  const api = await startMockGitHubApi();
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qa-action-comment-skip-'));
  try {
    const pushEventPath = path.join(tmpDir, 'push-event.json');
    await writeFile(pushEventPath, JSON.stringify({ ref: 'refs/heads/main' }), 'utf8');
    const silentLogger = { log: () => {} };

    const nonPr = await runCommentPr({
      env: {
        GITHUB_API_URL: api.apiUrl,
        GITHUB_TOKEN: 'test-token',
        GITHUB_REPOSITORY: 'hyeonse-swing/demo',
        GITHUB_EVENT_PATH: pushEventPath,
      },
      cwd: tmpDir,
      logger: silentLogger,
    });
    assert.deepEqual(nonPr, { status: 'skipped', reason: 'not-pr' });
    assert.equal(api.requests.length, 0);

    const noToken = await runCommentPr({
      env: {
        GITHUB_API_URL: api.apiUrl,
        GITHUB_REPOSITORY: 'hyeonse-swing/demo',
        GITHUB_EVENT_PATH: pushEventPath,
      },
      cwd: tmpDir,
      logger: silentLogger,
    });
    assert.deepEqual(noToken, { status: 'skipped', reason: 'missing-token' });
    assert.equal(api.requests.length, 0);
  } finally {
    await api.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('runCommentPr skips gracefully when fork PR returns HTTP 403', async () => {
  const api = await startMockGitHubApi({ forceStatus: 403 });
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qa-action-comment-403-'));
  try {
    const eventPath = path.join(tmpDir, 'pr-event.json');
    const summaryJsonPath = path.join(tmpDir, 'summary.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 42 } }), 'utf8');
    await writeFile(
      summaryJsonPath,
      JSON.stringify({ passed: true, flow: { status: 'passed' }, video: { status: 'skipped' }, perf: { status: 'skipped' } }),
      'utf8',
    );

    const outcome = await runCommentPr({
      env: {
        GITHUB_API_URL: api.apiUrl,
        GITHUB_TOKEN: 'fork-read-only-token',
        GITHUB_REPOSITORY: 'hyeonse-swing/demo',
        GITHUB_EVENT_PATH: eventPath,
        QA_ACTION_SUMMARY_PATH: summaryJsonPath,
      },
      cwd: tmpDir,
      logger: { log: () => {} },
    });

    assert.deepEqual(outcome, { status: 'skipped', reason: 'forbidden', statusCode: 403 });
    assert.equal(api.requests.length, 1);
  } finally {
    await api.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
